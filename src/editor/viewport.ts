import type { Manuscript } from "../model/manuscript";
import { paperLines } from "../model/manuscript-paper";
import type { Paragraph } from "../model/paragraph";
import { perfSpan } from "../perf";
import type { Span } from "../aozora/line";
import { Paper } from "./paper";
import { fillParagraph, renderParagraph } from "./render";

export const GAP_CLASS = "genko-gap";
export const SHEET_CLASS = "genko-paper-sheet";

const NEED_PX = 300;
const EXTEND_PX = 800;
const SHRINK_PX = 2000;

const MAX_WINDOW = 300;

export interface ViewportMetrics {
  estimate(paragraph: Paragraph, height: number): number;
}

interface Rendered {
  div: HTMLDivElement;
  version: number;
  paragraph: Paragraph;
  reveal: string;
}

function revealKey(reveal: Span | null): string {
  return reveal ? `${reveal.start}:${reveal.end}` : "";
}

export class Viewport {
  private manuscript: Manuscript | null = null;
  private readonly rendered = new Map<number, Rendered>();
  private readonly idOfDiv = new WeakMap<Element, number>();
  private readonly gaps: HTMLDivElement[] = [];
  private pinned = new Set<number>();
  private focusId: number | null = null;
  private low = 0;
  private high = -1;
  private lowId = -1;
  private highId = -1;
  frozen = new Set<number>();
  didRender: (() => void) | null = null;
  revealOf: ((paragraph: Paragraph) => Span | null) | null = null;
  private renderedIndices: number[] = [];
  private anchor: { id: number; offset: number } | null = null;
  private writtenScrollLeft: number | null = null;
  private padLeft = 0;
  private padRight = 0;
  private viewWidth = 0;
  private viewHeight = 0;
  private readonly paragraphObserver: ResizeObserver | null;
  private readonly areaObserver: ResizeObserver | null;

  private needsWidths = true;

  private paperFontSize: number | null = null;
  private paper: Paper | null = null;
  private sheetLayer: HTMLDivElement | null = null;
  private readonly sheets: HTMLDivElement[] = [];
  private shownSheets = "";

  constructor(
    private readonly editorElement: HTMLElement,
    private readonly scrollArea: HTMLElement,
    private readonly metrics: ViewportMetrics,
  ) {
    const ResizeObserverClass = typeof ResizeObserver === "undefined" ? null : ResizeObserver;
    this.paragraphObserver = ResizeObserverClass
      ? new ResizeObserverClass((entries) => this.didResize(entries))
      : null;
    this.areaObserver = ResizeObserverClass
      ? new ResizeObserverClass((entries) => {
          const { width, height } = entries[entries.length - 1].contentRect;
          const previousWidth = this.viewWidth;
          this.viewWidth = width;
          if (height !== this.viewHeight) {
            this.viewHeight = height;
            this.typesettingChanged();
          } else if (width !== previousWidth && width > 0) {
            this.applyAnchor();
          }
        })
      : null;
    this.areaObserver?.observe(scrollArea);
  }

  destroy(): void {
    this.paragraphObserver?.disconnect();
    this.areaObserver?.disconnect();
    this.sheetLayer?.remove();
  }

  setPaper(fontSize: number | null): void {
    if (fontSize === this.paperFontSize) return;
    this.paperFontSize = fontSize;
    for (const rendered of this.rendered.values()) rendered.paragraph.width = NaN;
    if (fontSize === null) {
      this.paper = null;
      this.sheetLayer?.remove();
      this.sheetLayer = null;
      this.sheets.length = 0;
      this.shownSheets = "";
    } else if (!this.sheetLayer) {
      this.sheetLayer = this.scrollArea.createDiv({
        cls: "genko-paper",
        attr: { "aria-hidden": "true" },
      });
      this.scrollArea.insertBefore(this.sheetLayer, this.editorElement);
    }
  }

  private fitPaper(): void {
    if (this.paperFontSize === null) return;
    const paper = new Paper(this.paperFontSize, this.viewHeight);
    const isSame =
      this.paper?.fontSize === paper.fontSize &&
      this.paper.top === paper.top &&
      this.paper.bottom === paper.bottom;
    if (isSame) return;
    this.paper = paper;
    this.shownSheets = "";
    this.scrollArea.setCssProps(paper.properties());
  }

  private readPadding(): void {
    const style = getComputedStyle(this.editorElement);
    this.padLeft = parseFloat(style.paddingLeft) || 0;
    this.padRight = parseFloat(style.paddingRight) || 0;
  }

  load(manuscript: Manuscript, center: number, half = 50): void {
    this.manuscript = manuscript;
    for (const rendered of this.rendered.values()) this.drop(rendered.div);
    this.rendered.clear();
    this.pinned.clear();
    this.anchor = null;
    this.viewWidth = this.scrollArea.clientWidth;
    this.viewHeight = this.scrollArea.clientHeight;
    this.fitPaper();
    this.readPadding();
    this.needsWidths = true;
    this.setWindow(center - half, center + half);
    this.ensureWidths();
    this.reconcile();
    if (manuscript.length > 0) {
      const index = Math.max(0, Math.min(center, manuscript.length - 1));
      this.anchor = { id: manuscript.paragraphs[index].id, offset: -this.padRight };
      this.applyAnchor();
    }
  }

  typesettingChanged(): void {
    const manuscript = this.manuscript;
    if (!manuscript) return;
    this.fitPaper();
    this.readPadding();
    for (const paragraph of manuscript.paragraphs)
      if (!this.rendered.has(paragraph.id)) paragraph.width = NaN;
    this.needsWidths = true;
    this.ensureWidths();
    this.layoutGaps();
    this.applyAnchor();
    this.measureAgain();
  }

  // On manuscript paper a paragraph can take other lines in an unchanged width, so the observer
  // is asked anew for every paragraph without a measured width.
  private measureAgain(): void {
    if (!this.paper || !this.paragraphObserver) return;
    for (const { div, paragraph } of this.rendered.values()) {
      if (!Number.isNaN(paragraph.width)) continue;
      this.paragraphObserver.unobserve(div);
      this.paragraphObserver.observe(div);
    }
  }

  divOf(id: number): HTMLDivElement | null {
    return this.rendered.get(id)?.div ?? null;
  }

  setPinned(ids: Iterable<number>): void {
    const list = [...ids];
    this.pinned = new Set(list);
    this.focusId = list.length > 0 ? list[list.length - 1] : null;
  }

  acceptDom(id: number): void {
    const rendered = this.rendered.get(id);
    if (rendered) rendered.version = rendered.paragraph.version;
  }

  sync(): void {
    perfSpan("viewport.sync", () => {
      this.ensureWidths();
      this.reconcile();
      this.applyAnchor();
    });
  }

  thaw(): boolean {
    const isStale = [...this.frozen].some((id) => {
      const rendered = this.rendered.get(id);
      return !rendered || rendered.version !== rendered.paragraph.version;
    });
    this.frozen.clear();
    return isStale;
  }

  didScroll(): void {
    perfSpan("viewport.scroll", () => {
      const manuscript = this.manuscript;
      if (!manuscript) return;
      this.ensureWidths();
      const left = this.scrollArea.scrollLeft;
      if (this.writtenScrollLeft === null || Math.abs(left - this.writtenScrollLeft) > 0.5) {
        this.recordAnchor(left);
      }
      this.writtenScrollLeft = null;
      this.layoutSheets(manuscript);
      const [needLow, needHigh] = this.windowFor(manuscript, left, NEED_PX);
      const [maxLow, maxHigh] = this.windowFor(manuscript, left, SHRINK_PX);
      const isCovering = this.low <= needLow && this.high >= needHigh;
      const isTooWide = this.low < maxLow || this.high > maxHigh;
      if (isCovering && !isTooWide) return;
      const [low, high] = this.windowFor(manuscript, left, EXTEND_PX);
      this.setWindow(low, high);
      this.reconcile();
      this.applyAnchor();
    });
  }

  get windowRange(): { low: number; high: number } {
    return { low: this.low, high: this.high };
  }

  ensureRendered(index: number, half = 50): void {
    const manuscript = this.manuscript;
    if (!manuscript) return;
    if (index >= this.low && index <= this.high) return;
    this.ensureWidths();
    this.setWindow(index - half, index + half);
    this.reconcile();
  }

  ensureAround(index: number, margin = 5, half = 50): void {
    const manuscript = this.manuscript;
    if (!manuscript || manuscript.length === 0 || index < 0) return;
    const isNearLow = index - this.low < margin && this.low > 0;
    const isNearHigh = this.high - index < margin && this.high < manuscript.length - 1;
    if (!isNearLow && !isNearHigh) return;
    this.ensureWidths();
    this.setWindow(index - half, index + half);
    this.reconcile();
    this.applyAnchor();
  }

  scrollIntoView(id: number, targetRect?: DOMRect | null): void {
    const div = this.divOf(id);
    if (!div) return;
    this.ensureWidths();
    const area = this.scrollArea.getBoundingClientRect();
    if (area.width <= 0) return;
    const rect =
      targetRect && (targetRect.width > 0 || targetRect.height > 0)
        ? targetRect
        : div.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    let left = this.scrollArea.scrollLeft;
    const margin = Math.min(40, area.width * 0.25);
    if (rect.right > area.right) left += rect.right - area.right + margin;
    else if (rect.left < area.left) left -= area.left - rect.left + margin;
    else {
      this.recordAnchor(left);
      return;
    }
    this.writeScrollLeft(left);
    this.recordAnchor(left);
  }

  private ensureWidths(): void {
    const manuscript = this.manuscript;
    if (!manuscript) return;
    if (this.needsWidths) {
      manuscript.measureAll(this.widthOf);
      this.needsWidths = false;
    } else {
      manuscript.measureChanged(this.widthOf);
    }
  }

  private readonly widthOf = (paragraph: Paragraph): number => {
    if (!Number.isNaN(paragraph.width)) return paragraph.width;
    return this.paper
      ? paperLines(paragraph.viewLength, paragraph.heading) * this.paper.line
      : this.metrics.estimate(paragraph, this.viewHeight);
  };

  private editorWidth(manuscript: Manuscript): number {
    return Math.max(this.viewWidth, this.padLeft + this.padRight + this.contentWidth(manuscript));
  }

  private contentWidth(manuscript: Manuscript): number {
    const { paper } = this;
    if (!paper) return manuscript.totalWidth();
    return paper.sheetsWidth(paper.pageOf(manuscript.totalWidth()) + 1);
  }

  private distanceOf(manuscript: Manuscript, index: number): number {
    const distance = manuscript.widthStartOf(index);
    return this.paper ? this.paper.toSheet(distance) : distance;
  }

  private indexAt(manuscript: Manuscript, distance: number): number {
    const clamped = Math.max(0, distance);
    return manuscript.paragraphAtWidth(this.paper ? this.paper.toText(clamped) : clamped);
  }

  private windowFor(manuscript: Manuscript, left: number, margin: number): [number, number] {
    const rightEdge = this.editorWidth(manuscript) - this.padRight;
    const near = rightEdge - (left + this.viewWidth) - margin;
    const far = rightEdge - left + margin;
    const low = this.indexAt(manuscript, near);
    const high = this.indexAt(manuscript, far);
    return [low, Math.max(low, high)];
  }

  private recordAnchor(left: number): void {
    const manuscript = this.manuscript;
    if (!manuscript || manuscript.length === 0) return;
    this.ensureWidths();
    const rightEdge = this.editorWidth(manuscript) - this.padRight;
    const viewRight = left + this.viewWidth;
    const k = this.indexAt(manuscript, rightEdge - viewRight);
    this.anchor = {
      id: manuscript.paragraphs[k].id,
      offset: rightEdge - this.distanceOf(manuscript, k) - viewRight,
    };
  }

  private applyAnchor(): void {
    const manuscript = this.manuscript;
    const anchor = this.anchor;
    if (!manuscript || !anchor) return;
    const k = manuscript.indexOf(anchor.id);
    if (k < 0) {
      this.anchor = null;
      return;
    }
    const rightEdge = this.editorWidth(manuscript) - this.padRight;
    const left = rightEdge - this.distanceOf(manuscript, k) - anchor.offset - this.viewWidth;
    this.writeScrollLeft(left);
  }

  private writeScrollLeft(left: number): void {
    const target = Math.max(0, Math.round(left));
    if (this.writtenScrollLeft === target) return;
    this.writtenScrollLeft = target;
    this.scrollArea.scrollLeft = target;
    if (this.manuscript) this.layoutSheets(this.manuscript);
  }

  private didResize(entries: ResizeObserverEntry[]): void {
    perfSpan("viewport.resize", () => {
      const manuscript = this.manuscript;
      if (!manuscript) return;
      this.ensureWidths();
      let hasChanged = false;
      for (const entry of entries) {
        const id = this.idOfDiv.get(entry.target);
        const paragraph = id === undefined ? undefined : this.rendered.get(id)?.paragraph;
        if (!paragraph) continue;
        const width = this.measuredWidth(entry);
        if (width > 0 && width !== paragraph.width) {
          paragraph.width = width;
          manuscript.setWidth(paragraph, width);
          hasChanged = true;
        }
      }
      if (!hasChanged) return;
      this.layoutGaps();
      this.applyAnchor();
    });
  }

  private measuredWidth(entry: ResizeObserverEntry): number {
    const width = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.width;
    const { paper } = this;
    if (!paper || width <= 0) return width;
    const edge = this.editorElement.getBoundingClientRect().right;
    const rect = entry.target.getBoundingClientRect();
    const text = paper.toText(edge - rect.left) - paper.toText(edge - rect.right);
    return Math.round(text / paper.line) * paper.line;
  }

  private wantedIndices(): number[] {
    const manuscript = this.manuscript!;
    const low = Math.max(0, this.low);
    const high = Math.min(this.high, manuscript.length - 1);
    const out: number[] = [];
    for (let i = low; i <= high; i++) out.push(i);
    if (this.pinned.size === 0 && this.frozen.size === 0) return out;

    const extra: number[] = [];
    for (const id of this.pinned) {
      const i = manuscript.indexOf(id);
      if (i >= 0 && (i < low || i > high)) extra.push(i);
    }
    for (const id of this.frozen) {
      const i = manuscript.indexOf(id);
      if (i >= 0 && (i < low || i > high) && !extra.includes(i)) extra.push(i);
    }
    if (extra.length === 0) return out;
    out.push(...extra);
    out.sort((x, y) => x - y);
    return out;
  }

  private add(paragraph: Paragraph, reveal: Span | null): HTMLDivElement {
    const div = renderParagraph(paragraph, this.editorElement, reveal);
    this.idOfDiv.set(div, paragraph.id);
    this.paragraphObserver?.observe(div);
    return div;
  }

  private drop(div: HTMLDivElement): void {
    this.paragraphObserver?.unobserve(div);
    div.remove();
  }

  private reconcile(): void {
    const manuscript = this.manuscript;
    if (!manuscript) return;
    this.resolveWindow();
    if (this.high - this.low > MAX_WINDOW && this.focusId !== null) {
      const i = manuscript.indexOf(this.focusId);
      if (i >= 0) this.setWindow(i - 50, i + 50);
    }
    const indices = this.wantedIndices();
    this.renderedIndices = indices;
    const wantedIds = new Set<number>();
    for (let k = 0; k < indices.length; k++) wantedIds.add(manuscript.paragraphs[indices[k]].id);

    for (const [id, rendered] of this.rendered) {
      if (!wantedIds.has(id) && !this.frozen.has(id)) {
        this.drop(rendered.div);
        this.rendered.delete(id);
      }
    }
    for (let k = 0; k < indices.length; k++) {
      const paragraph = manuscript.paragraphs[indices[k]];
      const rendered = this.rendered.get(paragraph.id);
      const reveal = this.revealOf?.(paragraph) ?? null;
      const key = revealKey(reveal);
      if (!rendered) {
        const div = this.add(paragraph, reveal);
        this.rendered.set(paragraph.id, {
          div,
          version: paragraph.version,
          paragraph,
          reveal: key,
        });
        continue;
      }
      rendered.paragraph = paragraph;
      if (
        (rendered.version !== paragraph.version || rendered.reveal !== key) &&
        !this.frozen.has(paragraph.id)
      ) {
        fillParagraph(rendered.div, paragraph, reveal);
        rendered.version = paragraph.version;
        rendered.reveal = key;
      }
    }

    const nodes: HTMLElement[] = [];
    let gapCount = 0;
    const nextGap = (): HTMLDivElement => {
      let gap = this.gaps[gapCount];
      if (!gap) {
        gap = this.editorElement.createDiv({ cls: GAP_CLASS, attr: { contenteditable: "false" } });
        gap.remove();
        this.gaps.push(gap);
      }
      gapCount++;
      return gap;
    };
    let previous = -1;
    for (let k = 0; k < indices.length; k++) {
      const i = indices[k];
      if (i > previous + 1) nodes.push(this.withRange(nextGap(), previous + 1, i));
      nodes.push(this.rendered.get(manuscript.paragraphs[i].id)!.div);
      previous = i;
    }
    if (previous < manuscript.length - 1)
      nodes.push(this.withRange(nextGap(), previous + 1, manuscript.length));
    for (let k = gapCount; k < this.gaps.length; k++) this.gaps[k].remove();

    const childNodes = this.editorElement.childNodes;
    let isSameOrder = childNodes.length === nodes.length;
    if (isSameOrder) {
      for (let k = 0; k < nodes.length; k++) {
        if (childNodes[k] !== nodes[k]) {
          isSameOrder = false;
          break;
        }
      }
    }
    if (!isSameOrder) {
      const keep = new Set<Node>(nodes);
      for (const child of Array.from(childNodes)) {
        if (!keep.has(child)) child.remove();
      }
      for (let k = 0; k < nodes.length; k++) {
        const at = childNodes[k] ?? null;
        if (at !== nodes[k]) this.editorElement.insertBefore(nodes[k], at);
      }
    }
    this.layoutGaps();
    this.measureAgain();
    this.didRender?.();
  }

  renderedParagraphs(): { index: number; div: HTMLDivElement }[] {
    const manuscript = this.manuscript;
    if (!manuscript) return [];
    const out: { index: number; div: HTMLDivElement }[] = [];
    for (const index of this.renderedIndices) {
      const div = this.rendered.get(manuscript.paragraphs[index]?.id)?.div;
      if (div) out.push({ index, div });
    }
    return out;
  }

  centerRect(rect: DOMRect, cover?: DOMRect): void {
    const area = this.scrollArea.getBoundingClientRect();
    let center = area.left + area.width / 2;
    if (cover && rect.top < cover.bottom && rect.bottom > cover.top && cover.left > area.left) {
      center = area.left + (cover.left - area.left) / 2;
    }
    const left = this.scrollArea.scrollLeft + (rect.left + rect.width / 2) - center;
    this.writeScrollLeft(left);
    this.recordAnchor(Math.max(0, Math.round(left)));
  }

  private setWindow(low: number, high: number): void {
    const manuscript = this.manuscript!;
    this.low = Math.max(0, Math.min(low, manuscript.length - 1));
    this.high = Math.max(this.low, Math.min(high, manuscript.length - 1));
    this.lowId = manuscript.paragraphs[this.low].id;
    this.highId = manuscript.paragraphs[this.high].id;
  }

  private resolveWindow(): void {
    const manuscript = this.manuscript!;
    const low = manuscript.indexOf(this.lowId);
    const high = manuscript.indexOf(this.highId);
    this.setWindow(low >= 0 ? low : this.low, high >= 0 ? high : this.high);
  }

  private withRange(gap: HTMLDivElement, from: number, to: number): HTMLDivElement {
    gap.dataset.from = String(from);
    gap.dataset.to = String(to);
    return gap;
  }

  private layoutGaps(): void {
    const manuscript = this.manuscript;
    if (!manuscript) return;
    for (let k = 0; k < this.gaps.length; k++) {
      const gap = this.gaps[k];
      if (!gap.isConnected) continue;
      const from = Number(gap.dataset.from);
      const to = Math.min(Number(gap.dataset.to), manuscript.length);
      gap.style.setProperty(
        "--genko-gap-width",
        `${Math.max(0, this.distanceOf(manuscript, to) - this.distanceOf(manuscript, from))}px`,
      );
    }
    this.layoutBands(manuscript);
    this.layoutSheets(manuscript);
  }

  private layoutBands(manuscript: Manuscript): void {
    const { paper } = this;
    if (!paper || this.renderedIndices.length === 0) return;
    const pages = new Set<number>();
    for (const index of this.renderedIndices) {
      const from = paper.pageOf(manuscript.widthStartOf(index));
      const to = paper.pageOf(manuscript.widthStartOf(index + 1)) + 1;
      for (let page = from; page <= to; page++) pages.add(page);
    }
    const sorted = [...pages].sort((a, b) => a - b);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    this.editorElement.setCssProps({
      "--genko-sheets-width": `${this.contentWidth(manuscript)}px`,
      "--genko-bands-start": `${first * paper.period}px`,
      "--genko-bands-size": `${(last - first + 1) * paper.period}px`,
      "--genko-bands-shape": paper.bandsShape(sorted),
    });
  }

  private layoutSheets(manuscript: Manuscript): void {
    const { paper, sheetLayer } = this;
    if (!paper || !sheetLayer) return;
    const width = this.editorWidth(manuscript);
    const pages = paper.pageOf(manuscript.totalWidth()) + 1;
    const right = width - this.scrollArea.scrollLeft - this.viewWidth;
    const first = Math.max(0, Math.floor((right - EXTEND_PX) / paper.period));
    const last = Math.min(
      pages - 1,
      Math.floor((right + this.viewWidth + EXTEND_PX) / paper.period),
    );
    const shown = `${first}-${last}/${width}`;
    if (shown === this.shownSheets) return;
    this.shownSheets = shown;
    sheetLayer.setCssProps({ "--genko-sheets-width": `${width}px` });
    const count = Math.max(0, last - first + 1);
    while (this.sheets.length < count) this.sheets.push(sheetLayer.createDiv({ cls: SHEET_CLASS }));
    for (const sheet of this.sheets.splice(count)) sheet.remove();
    for (let k = 0; k < count; k++) {
      const page = first + k;
      const sheet = this.sheets[k];
      sheet.dataset.page = String(page + 1);
      sheet.setCssProps({ "--genko-sheet-right": `${page * paper.period}px` });
    }
  }
}
