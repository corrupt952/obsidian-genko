import type { Manuscript } from "../model/manuscript";
import type { ModelPosition, ModelSelection } from "../model/operations";
import { lineNodeOf } from "../model/paragraph";
import { paragraphSourceToView, paragraphViewToSource } from "../model/position";
import { domPointToView, viewToDomPoint } from "./dom-position";
import {
  HEADING_ATTRIBUTE,
  PARAGRAPH_CLASS,
  REVEAL_CLASS,
  domPointToSource,
  paragraphIdOf,
  sourceToDomPoint,
} from "./render";
import { GAP_CLASS, type Viewport } from "./viewport";

export interface DomPosition {
  id: number;
  view: number;
  sourceOffset: number | null;
  isHeading: boolean;
}

export type DomSelection = { anchor: DomPosition; head: DomPosition };

export class SelectionBridge {
  private isWritingSelection = false;

  constructor(
    private readonly element: HTMLElement,
    private readonly viewport: Viewport,
    private readonly manuscript: () => Manuscript,
  ) {}

  get isWriting(): boolean {
    return this.isWritingSelection;
  }

  read(): ModelSelection | null {
    const dom = this.readDom();
    return dom ? this.resolve(dom) : null;
  }

  readDom(): DomSelection | null {
    const domSelection = this.element.ownerDocument.getSelection();
    if (
      !domSelection ||
      domSelection.rangeCount === 0 ||
      !domSelection.anchorNode ||
      !domSelection.focusNode
    )
      return null;
    if (
      !this.element.contains(domSelection.anchorNode) ||
      !this.element.contains(domSelection.focusNode)
    )
      return null;
    const anchor = this.domPosition(domSelection.anchorNode, domSelection.anchorOffset);
    const head = this.domPosition(domSelection.focusNode, domSelection.focusOffset);
    return anchor && head ? { anchor, head } : null;
  }

  resolve(dom: DomSelection): ModelSelection | null {
    const manuscript = this.manuscript();
    const toModel = (position: DomPosition): ModelPosition | null => {
      const paragraph = manuscript.paragraphById(position.id);
      if (!paragraph) return null;
      let sourceOffset: number;
      if (position.sourceOffset === null || position.isHeading !== !!paragraph.heading)
        sourceOffset = paragraphViewToSource(paragraph, position.view);
      else if (paragraph.heading) {
        const body = lineNodeOf(paragraph).body;
        sourceOffset = body.start + Math.min(position.sourceOffset, body.end - body.start);
      } else sourceOffset = Math.min(position.sourceOffset, paragraph.source.length);
      return { id: paragraph.id, sourceOffset, association: 1 };
    };
    const anchor = toModel(dom.anchor);
    const head = toModel(dom.head);
    return anchor && head ? { anchor, head } : null;
  }

  domPosition(node: Node, offset: number): DomPosition | null {
    let div: HTMLElement | null =
      (node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement)?.closest(
        `.${PARAGRAPH_CLASS}`,
      ) ?? null;
    if (!div && node === this.element) {
      const child = this.element.childNodes[offset] ?? this.element.lastChild;
      if (child?.instanceOf(HTMLElement) && child.classList.contains(PARAGRAPH_CLASS)) div = child;
      else if (child?.instanceOf(HTMLElement) && child.classList.contains(GAP_CLASS)) {
        const manuscript = this.manuscript();
        const i = Math.min(Number(child.dataset.from), manuscript.length - 1);
        return { id: manuscript.paragraphs[i].id, view: 0, sourceOffset: null, isHeading: false };
      }
    }
    if (!div) return null;
    const id = paragraphIdOf(div);
    if (id === null) return null;
    const isHeading = div.hasAttribute(HEADING_ATTRIBUTE);
    if (node === this.element) return { id, view: 0, sourceOffset: null, isHeading };
    return {
      id,
      view: domPointToView(div, node, offset),
      sourceOffset: domPointToSource(div, node, offset),
      isHeading,
    };
  }

  write(selection: ModelSelection): void {
    const anchorPoint = this.modelToDom(selection.anchor);
    const headPoint = this.modelToDom(selection.head);
    if (!anchorPoint || !headPoint) return;
    const domSelection = this.element.ownerDocument.getSelection();
    if (!domSelection) return;
    this.isWritingSelection = true;
    try {
      domSelection.setBaseAndExtent(
        anchorPoint.node,
        anchorPoint.offset,
        headPoint.node,
        headPoint.offset,
      );
    } finally {
      this.isWritingSelection = false;
    }
  }

  modelToDom(position: ModelPosition): { node: Node; offset: number } | null {
    const div = this.viewport.divOf(position.id);
    const paragraph = this.manuscript().paragraphById(position.id);
    if (!div || !paragraph) return null;
    if (div.querySelector(`.${REVEAL_CLASS}`)) {
      const body = lineNodeOf(paragraph).body;
      const sourceOffset = paragraph.heading
        ? position.sourceOffset - body.start
        : position.sourceOffset;
      const point = sourceToDomPoint(div, Math.max(0, sourceOffset));
      if (point) return point;
    }
    return viewToDomPoint(div, paragraphSourceToView(paragraph, position.sourceOffset));
  }
}
