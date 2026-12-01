import {
  Manuscript,
  type AppliedTransaction,
  type Change,
  type Origin,
  type TransactionSpecification,
} from "../model/manuscript";
import { History } from "../model/history";
import {
  annotate,
  deleteRange,
  emptyRubyJustClosed,
  insertText,
  joinOperations,
  lineDiffOperations,
  splitOperations,
  textDiff,
} from "../model/edits";
import {
  mapSelection,
  type ModelPosition,
  type ModelSelection,
  type Operation,
} from "../model/operations";
import { lineNodeOf, viewTextOf, type Paragraph } from "../model/paragraph";
import { paragraphSourceToView, paragraphViewToSource, toViewOffset } from "../model/position";
import { perfSpan } from "../perf";
import {
  IDEOGRAPHIC_SPACE,
  deindentAfterComposition,
  indentBeforeComposition,
  indentForNewParagraph,
  typedText,
  type InputRuleSettings,
} from "./input-rules";
import { PARAGRAPH_CLASS, domMatches, fillParagraph, paragraphIdOf, readParagraph } from "./render";
import { boundaryKey, shortcutKey, type Boundary } from "./input";
import { GAP_CLASS, Viewport, type ViewportMetrics } from "./viewport";
import { SelectionBridge, type DomPosition } from "./selection";
import { CommitQueue } from "./commit-queue";
import { RevealController, sameReveal, type Revealed } from "./reveal";
import { typesettingProperties, type HeadingTypesetting, type Typesetting } from "./typesetting";

export interface EditorHost {
  persist(change: Change): void;
}

export type EditorEvent = "manuscript" | "selection" | "rendered";

export interface EditorOptions {
  typesetting: Typesetting;
  headings: HeadingTypesetting;
  reveal: Record<"ruby" | "tcy" | "bouten", boolean>;
  inputRules: InputRuleSettings;
}

export class GenkoEditor {
  readonly element: HTMLDivElement;
  readonly viewport: Viewport;
  manuscript: Manuscript = Manuscript.load("");
  readonly history = new History();
  selection: ModelSelection | null = null;

  private readonly observer: MutationObserver;
  private readonly bridge: SelectionBridge;
  private readonly listeners = new Set<(event: EditorEvent) => void>();
  private userRecords: MutationRecord[] = [];
  private isComposing = false;
  private rules: InputRuleSettings = {
    fullWidthSpace: false,
    indentOnType: false,
    carryIndent: false,
    unindentBracket: false,
  };
  private selectionBefore: ModelSelection | null = null;
  private readonly commits: CommitQueue;
  private imeAnnotation: { element: HTMLElement; text: string } | null = null;
  private imeAutoIndentedId: number | null = null;
  private didImeDeleteSelection = false;
  private readonly reveals = new RevealController(() => this.manuscript, this.history);
  private isPointerDown = false;

  constructor(
    private readonly scrollArea: HTMLElement,
    host: EditorHost,
    metrics: ViewportMetrics,
    private readonly isMac = false,
  ) {
    this.element = scrollArea.createDiv({ cls: "genko-sheet", attr: { contenteditable: "true" } });
    this.element.spellcheck = false;
    this.viewport = new Viewport(this.element, scrollArea, metrics);
    this.bridge = new SelectionBridge(this.element, this.viewport, () => this.manuscript);
    this.commits = new CommitQueue(
      (change) => host.persist(change),
      () => this.manuscript,
    );
    this.observer = new MutationObserver((mutations) => {
      this.userRecords.push(...mutations);
      if (!this.isComposing) this.flushDom("input");
    });
    this.observer.observe(this.element, { childList: true, subtree: true, characterData: true });

    this.element.addEventListener("beforeinput", this.willInput);
    this.element.addEventListener("input", this.didInput);
    this.element.addEventListener("compositionstart", this.didStartComposition);
    this.element.addEventListener("compositionend", this.didEndComposition);
    this.element.addEventListener("keydown", this.didPressKey);
    this.element.addEventListener("copy", this.didCopy);
    this.element.addEventListener("cut", this.didCut);
    this.element.addEventListener("blur", this.didBlur);
    this.element.addEventListener("click", this.didClick);
    this.element.ownerDocument.addEventListener("selectionchange", this.didChangeSelection);
    this.element.addEventListener("pointerdown", this.didPressPointer);
    this.element.ownerDocument.addEventListener("pointerup", this.didReleasePointer);
    this.element.ownerDocument.addEventListener("pointercancel", this.didReleasePointer);
    this.element.addEventListener("dragstart", this.didReleasePointer);
    scrollArea.addEventListener("scroll", this.didScroll, { passive: true });
    scrollArea.addEventListener("wheel", this.didTurnWheel, { passive: false });
    this.viewport.didRender = () => this.emit("rendered");
    this.viewport.revealOf = (paragraph) => this.reveals.of(paragraph);
  }

  destroy(): void {
    this.commit();
    this.observer.disconnect();
    this.viewport.destroy();
    this.element.ownerDocument.removeEventListener("selectionchange", this.didChangeSelection);
    this.element.ownerDocument.removeEventListener("pointerup", this.didReleasePointer);
    this.element.ownerDocument.removeEventListener("pointercancel", this.didReleasePointer);
    this.scrollArea.removeEventListener("scroll", this.didScroll);
    this.scrollArea.removeEventListener("wheel", this.didTurnWheel);
    this.commits.dispose();
    this.element.remove();
  }

  load(text: string, sourceOffset = 0): void {
    perfSpan("editor.load", () => {
      this.commits.discard();
      this.history.clear();
      this.imeAutoIndentedId = null;
      this.didImeDeleteSelection = false;
      this.manuscript = Manuscript.load(text);
      const position = this.positionAtSource(sourceOffset);
      this.withoutObserver(() =>
        this.viewport.load(this.manuscript, this.manuscript.indexOf(position.id)),
      );
      this.selection = collapsed(position);
      this.emit("manuscript");
    });
  }

  getValue(): string {
    this.flushDom("input");
    return this.manuscript.serialize();
  }

  applyExternal(text: string): void {
    this.flushDom("input");
    this.commit();
    const operations = lineDiffOperations(this.manuscript, text.split("\n"));
    if (operations.length === 0) return;
    const before = this.selection;
    const applied = this.manuscript.apply({ operations, origin: "external" });
    this.history.record(applied);
    const keep = (position: ModelPosition): ModelPosition | null => {
      const paragraph = this.manuscript.paragraphById(position.id);
      return paragraph
        ? { ...position, sourceOffset: Math.min(position.sourceOffset, paragraph.source.length) }
        : null;
    };
    let selection: ModelSelection | undefined;
    if (before) {
      const mapped = mapSelection(before, applied.applied);
      selection = {
        anchor: keep(before.anchor) ?? mapped.anchor,
        head: keep(before.head) ?? mapped.head,
      };
    }
    if (this.element.ownerDocument.activeElement === this.element) this.render(false, selection);
    else {
      if (selection) {
        this.selection = selection;
        this.viewport.setPinned([selection.anchor.id, selection.head.id]);
      }
      this.render(false);
    }
    this.emit("manuscript");
  }

  flush(): void {
    this.imeAutoIndentedId = null;
    this.didImeDeleteSelection = false;
    if (this.isComposing) {
      this.isComposing = false;
      const isStale = this.viewport.thaw();
      this.flushDom("ime");
      if (isStale) this.render(false, this.selection ?? undefined);
    } else this.flushDom("input");
    if (this.settleReading(null)) this.render(false);
    this.commit();
  }

  collapseToHead(): void {
    this.flushDom("input");
    const selection = this.bridge.read() ?? this.selection;
    if (!selection) return;
    this.setSelection(collapsed(selection.head));
  }

  commit(): void {
    this.commits.commit();
  }

  characterCount(): number {
    return this.manuscript.totalViewLength();
  }

  selectionCharacterCount(): number {
    if (!this.selection) return 0;
    return Math.abs(
      toViewOffset(this.manuscript, this.selection.head) -
        toViewOffset(this.manuscript, this.selection.anchor),
    );
  }

  caretViewOffset(): number {
    return this.selection ? toViewOffset(this.manuscript, this.selection.head) : 0;
  }

  selectionStartViewOffset(): number {
    if (!this.selection) return 0;
    return Math.min(
      toViewOffset(this.manuscript, this.selection.anchor),
      toViewOffset(this.manuscript, this.selection.head),
    );
  }

  subscribe(listener: (event: EditorEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: EditorEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  setOptions(options: EditorOptions): void {
    this.element.setCssProps(typesettingProperties(options.typesetting, options.headings));
    this.element.dataset.paper = options.typesetting.paper;
    const { paper, fontSize } = options.typesetting;
    this.withoutObserver(() => this.viewport.setPaper(paper === "manuscript" ? fontSize : null));
    this.viewport.typesettingChanged();
    this.setRevealKinds(options.reveal);
    this.setInputRules(options.inputRules);
  }

  setRevealKinds(kinds: Record<"ruby" | "tcy" | "bouten", boolean>): void {
    this.reveals.setKinds(kinds);
    this.updateReveal();
  }

  setInputRules(rules: InputRuleSettings): void {
    this.rules = { ...rules };
  }

  focus(): void {
    this.element.focus();
    if (this.selection) this.bridge.write(this.selection);
  }

  caretSourceOffset(): number {
    const head = this.selection?.head;
    if (!head) return 0;
    const i = this.manuscript.indexOf(head.id);
    return i < 0 ? 0 : this.manuscript.sourceStartOf(i) + head.sourceOffset;
  }

  setCaretSourceOffset(offset: number): void {
    const position = this.positionAtSource(offset);
    this.withoutObserver(() => this.viewport.ensureRendered(this.manuscript.indexOf(position.id)));
    this.setSelection(collapsed(position));
  }

  jumpToParagraph(index: number): void {
    const i = Math.max(0, Math.min(index, this.manuscript.length - 1));
    this.setCaretSourceOffset(this.manuscript.sourceStartOf(i));
  }

  private positionAtSource(offset: number): ModelPosition {
    const i = this.manuscript.paragraphAtSource(Math.max(0, offset));
    const paragraph = this.manuscript.paragraphs[i];
    const sourceOffset = Math.max(
      0,
      Math.min(offset - this.manuscript.sourceStartOf(i), paragraph.source.length),
    );
    return { id: paragraph.id, sourceOffset, association: 1 };
  }

  undo(): void {
    this.flushDom("input");
    const step = this.history.undo(this.manuscript);
    if (step) this.afterHistory(step.applied, step.selection);
  }

  redo(): void {
    this.flushDom("input");
    const step = this.history.redo(this.manuscript);
    if (step) this.afterHistory(step.applied, step.selection);
  }

  selectAll(): void {
    const first = this.manuscript.paragraphs[0];
    const last = this.manuscript.paragraphs[this.manuscript.length - 1];
    this.render(false, {
      anchor: { id: first.id, sourceOffset: 0, association: 1 },
      head: { id: last.id, sourceOffset: last.source.length, association: 1 },
    });
    this.emit("selection");
  }

  selectedSource(): string {
    if (!this.selection) return "";
    const [start, end] = this.ordered(this.selection);
    return this.manuscript.sliceSource(this.sourceOffset(start), this.sourceOffset(end));
  }

  selectedViewText(): string {
    if (!this.selection || isCollapsed(this.selection)) return "";
    const [start, end] = this.ordered(this.selection);
    const startIndex = this.manuscript.indexOf(start.id);
    const endIndex = this.manuscript.indexOf(end.id);
    if (startIndex < 0 || endIndex < 0) return "";
    if (startIndex === endIndex) {
      const paragraph = this.manuscript.paragraphs[startIndex];
      return paragraph.view.slice(
        paragraphSourceToView(paragraph, start.sourceOffset),
        paragraphSourceToView(paragraph, end.sourceOffset),
      );
    }
    const parts: string[] = [];
    const first = this.manuscript.paragraphs[startIndex];
    parts.push(first.view.slice(paragraphSourceToView(first, start.sourceOffset)));
    for (let i = startIndex + 1; i < endIndex; i++) parts.push(this.manuscript.paragraphs[i].view);
    const last = this.manuscript.paragraphs[endIndex];
    parts.push(last.view.slice(0, paragraphSourceToView(last, end.sourceOffset)));
    return parts.join("\n");
  }

  addRubyForReading(): "empty" | "multiple" | "notation" | null {
    this.flushDom("input");
    const selection = this.selection;
    if (!selection) return "empty";
    const result = annotate(this.manuscript, selection, "ruby");
    if ("error" in result) return result.error;
    const caret = collapsed({ ...result.end, sourceOffset: result.end.sourceOffset - 1 });
    const operation = result.operations[0];
    if (operation.type !== "replaceText") return null;
    this.reveals.readingStarts(operation.id, operation.from);
    this.run(result.operations, "command", caret);
    this.reveals.readingRecorded(this.history.last ?? null);
    return null;
  }

  private settleReading(want: Revealed | null): boolean {
    const applied = this.reveals.settle(want);
    if (!applied) return false;
    this.commits.queue(applied.changes);
    if (this.selection) this.selection = mapSelection(this.selection, applied.applied);
    this.emit("manuscript");
    return true;
  }

  run(operations: Operation[], origin: Origin, selectionAfter?: ModelSelection): void {
    this.flushDom("input");
    if (operations.length === 0) return;
    const applied = this.applyTransaction(operations, origin, selectionAfter);
    this.render(
      true,
      selectionAfter ??
        (this.selection ? mapSelection(this.selection, applied.applied) : undefined),
    );
    this.commit();
  }

  runFromOutside(operations: Operation[]): void {
    this.flushDom("input");
    if (operations.length === 0) return;
    const applied = this.applyTransaction(operations, "command");
    if (this.selection) {
      this.selection = mapSelection(this.selection, applied.applied);
      this.viewport.setPinned([this.selection.anchor.id, this.selection.head.id]);
    }
    this.render(false);
    this.commit();
  }

  revealRange(index: number, from: number, to: number, cover?: DOMRect): void {
    const paragraph = this.manuscript.paragraphs[index];
    if (!paragraph) return;
    this.withoutObserver(() => this.viewport.ensureRendered(index));
    const range = this.domRangeAtView(index, from, to);
    if (range) this.viewport.centerRect(range.getBoundingClientRect(), cover);
  }

  domRangeAtView(index: number, from: number, to: number): Range | null {
    const paragraph = this.manuscript.paragraphs[index];
    if (!paragraph || !this.viewport.divOf(paragraph.id)) return null;
    const point = (view: number) =>
      this.bridge.modelToDom({
        id: paragraph.id,
        sourceOffset: paragraphViewToSource(paragraph, view),
        association: 1,
      });
    const startPoint = point(from);
    const endPoint = point(to);
    if (!startPoint || !endPoint) return null;
    const range = this.element.ownerDocument.createRange();
    range.setStart(startPoint.node, startPoint.offset);
    range.setEnd(endPoint.node, endPoint.offset);
    return range;
  }

  private readonly willInput = (event: InputEvent): void => {
    if (!this.isComposing) this.selectionBefore = this.bridge.read();
    this.applyInput(event);
    if (event.defaultPrevented) this.selectionBefore = null;
  };

  private applyInput(event: InputEvent): void {
    switch (event.inputType) {
      case "insertParagraph":
      case "insertLineBreak":
        event.preventDefault();
        this.enter();
        return;
      case "insertFromPaste":
      case "insertFromDrop":
      case "insertFromYank": {
        event.preventDefault();
        const data = event.dataTransfer?.getData("text/plain") ?? event.data ?? "";
        this.insert(normalizeNewlines(data), "paste");
        return;
      }
      case "historyUndo":
        event.preventDefault();
        this.undo();
        return;
      case "historyRedo":
        event.preventDefault();
        this.redo();
        return;
      case "deleteByCut":
      case "deleteByDrag":
        event.preventDefault();
        return;
      case "insertText":
      case "insertReplacementText":
        if (this.crossesParagraphs()) {
          event.preventDefault();
          this.insert(event.data ?? "", "input");
        } else if (event.inputType === "insertText" && event.data && !event.isComposing) {
          this.applyTypingRule(event, event.data);
        }
        return;
      default:
        if (event.inputType.startsWith("format")) {
          event.preventDefault();
          return;
        }
        if (event.inputType.startsWith("delete")) this.deleteContent(event);
    }
  }

  private deleteContent(event: InputEvent): void {
    const selection = this.bridge.read();
    if (!selection) return;
    if (this.crossesParagraphs()) {
      event.preventDefault();
      this.flushDom("input");
      this.run(
        deleteRange(this.manuscript, selection),
        "input",
        collapsed(this.ordered(selection)[0]),
      );
      return;
    }
    if (!isCollapsed(selection)) return;
    const i = this.manuscript.indexOf(selection.head.id);
    const paragraph = this.manuscript.paragraphs[i];
    const isBackward = event.inputType.includes("Backward");
    let isAtStart: boolean;
    let isAtEnd: boolean;
    if (this.reveals.revealed?.id === paragraph.id) {
      const body = lineNodeOf(paragraph).body;
      isAtStart = selection.head.sourceOffset <= body.start;
      isAtEnd = selection.head.sourceOffset >= body.end;
    } else {
      const view = paragraphSourceToView(paragraph, selection.head.sourceOffset);
      isAtStart = view === 0;
      isAtEnd = view === paragraph.viewLength;
    }
    if (isBackward && isAtStart) {
      event.preventDefault();
      if (i > 0) this.join(this.manuscript.paragraphs[i - 1], paragraph);
    } else if (!isBackward && isAtEnd) {
      event.preventDefault();
      if (i < this.manuscript.length - 1) this.join(paragraph, this.manuscript.paragraphs[i + 1]);
    }
  }

  private readonly didInput = (event: Event): void => {
    if ((event as InputEvent).isComposing || this.isComposing) return;
    this.flushDom("input");
    this.selectionBefore = null;
  };

  private readonly didStartComposition = (): void => {
    this.flushDom("input");
    this.selectionBefore = null;
    this.imeAutoIndentedId = null;
    this.didImeDeleteSelection = false;
    let selection = this.bridge.read();
    if (selection && selection.anchor.id !== selection.head.id) {
      const start = collapsed(this.ordered(selection)[0]);
      this.selectionBefore = selection;
      this.applyTransaction(deleteRange(this.manuscript, selection), "input", start);
      this.didImeDeleteSelection = true;
      this.render(false, start);
      selection = start;
    }
    this.isComposing = true;
    const annotation = this.annotationEndingAtCaret();
    this.imeAnnotation = annotation && {
      element: annotation.element,
      text: annotation.element.textContent ?? "",
    };
    if (!selection) return;
    this.viewport.frozen.add(selection.head.id);
    const paragraph = this.manuscript.paragraphById(selection.head.id);
    if (
      paragraph &&
      isCollapsed(selection) &&
      !this.reveals.inside(selection.head) &&
      indentBeforeComposition(
        this.textBefore(paragraph, selection.head),
        !!paragraph.heading,
        this.rules,
      )
    ) {
      insertAtDomCaret(this.element.ownerDocument, IDEOGRAPHIC_SPACE);
      this.imeAutoIndentedId = selection.head.id;
    }
  };

  private readonly didEndComposition = (event: CompositionEvent): void => {
    if (!this.isComposing) return;
    this.isComposing = false;
    const isStale = this.viewport.thaw();
    const autoId = this.imeAutoIndentedId;
    this.imeAutoIndentedId = null;
    const didDeleteSelection = this.didImeDeleteSelection;
    this.didImeDeleteSelection = false;
    if (autoId !== null && !(event.data ?? "")) {
      const div = this.viewport.divOf(autoId);
      const paragraph = this.manuscript.paragraphById(autoId);
      if (div && paragraph && paragraph.source === "" && readParagraph(div) === IDEOGRAPHIC_SPACE) {
        this.withoutObserver(() => {
          fillParagraph(div, paragraph);
          this.element.ownerDocument.getSelection()?.collapse(div, 0);
        });
        this.userRecords = [];
        if (isStale) this.render(false, this.selection ?? undefined);
        return;
      }
    }
    this.moveCompositionOutOfAnnotation();
    const previousLast = this.history.last;
    this.flushDom("ime");
    const didFlushNewEntry = this.history.last !== previousLast;
    if (didDeleteSelection && didFlushNewEntry) this.history.mergeLastTwo();
    if (isStale) this.render(false, this.selection ?? undefined);
    this.deindentAfterComposition(event.data ?? "", didFlushNewEntry || didDeleteSelection);
    this.commits.schedule();
  };

  private moveCompositionOutOfAnnotation(): void {
    const annotation = this.imeAnnotation;
    this.imeAnnotation = null;
    if (!annotation || !annotation.element.isConnected) return;
    const now = annotation.element.textContent ?? "";
    if (now === annotation.text || !now.startsWith(annotation.text)) return;
    const typed = this.element.ownerDocument.createTextNode(now.slice(annotation.text.length));
    annotation.element.textContent = annotation.text;
    annotation.element.after(typed);
    this.element.ownerDocument.getSelection()?.collapse(typed, typed.length);
  }

  private annotationEndingAtCaret(): { element: HTMLElement; after: DomPosition } | null {
    const domSelection = this.element.ownerDocument.getSelection();
    const node = domSelection?.focusNode;
    if (!domSelection || !node || !domSelection.isCollapsed || !this.element.contains(node))
      return null;
    const div = (
      node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement
    )?.closest<HTMLElement>(`.${PARAGRAPH_CLASS}`);
    if (!div) return null;
    if (node === div) {
      const previous = div.childNodes[domSelection.focusOffset - 1];
      if (!previous?.instanceOf(HTMLElement) || !isNotationElement(previous)) return null;
      const after = this.bridge.domPosition(div, domSelection.focusOffset);
      return after ? { element: previous, after } : null;
    }
    let element: Node = node;
    while (element.parentNode && element.parentNode !== div) element = element.parentNode;
    if (!element.instanceOf(HTMLElement) || !isNotationElement(element)) return null;
    const rest = this.element.ownerDocument.createRange();
    rest.setStart(node, domSelection.focusOffset);
    rest.setEnd(element, element.childNodes.length);
    if (rest.toString().split(String.fromCharCode(0x200b)).join("") !== "") return null;
    const after = this.bridge.domPosition(
      div,
      Array.prototype.indexOf.call(div.childNodes, element) + 1,
    );
    return after ? { element, after } : null;
  }

  private deindentAfterComposition(data: string, shouldMergeIntoIme: boolean): void {
    const head = this.selection?.head;
    const paragraph = head ? this.manuscript.paragraphById(head.id) : undefined;
    if (!head || !paragraph || !data || this.reveals.inside(head)) return;
    const before = viewTextOf(paragraph).slice(
      0,
      Math.max(0, paragraphSourceToView(paragraph, head.sourceOffset) - data.length),
    );
    if (
      !deindentAfterComposition(before, data, this.rules) ||
      paragraph.source[0] !== IDEOGRAPHIC_SPACE
    )
      return;
    const caret = collapsed({
      id: paragraph.id,
      sourceOffset: Math.max(0, head.sourceOffset - 1),
      association: 1,
    });
    this.applyTransaction(
      [{ type: "replaceText", id: paragraph.id, from: 0, to: 1, insert: "" }],
      "ime",
      caret,
    );
    if (shouldMergeIntoIme) this.history.mergeLastTwo();
    this.render(false, caret);
  }

  private applyTypingRule(event: InputEvent, data: string): void {
    const after = this.annotationEndingAtCaret()?.after;
    let selection = this.bridge.read();
    if (!selection || !isCollapsed(selection)) return;
    if (after) {
      const position = this.bridge.resolve({ anchor: after, head: after })?.head;
      if (position) selection = collapsed(position);
    }
    const paragraph = this.manuscript.paragraphById(selection.head.id);
    if (!paragraph || this.reveals.inside(selection.head)) return;
    const plan =
      typedText(
        this.textBefore(paragraph, selection.head),
        data,
        !!paragraph.heading,
        this.rules,
      ) ?? (after ? { removeLeading: 0, insert: data } : null);
    if (!plan) return;
    event.preventDefault();
    this.flushDom("input");
    const at = selection.head.sourceOffset - plan.removeLeading;
    const operations: Operation[] = [];
    if (plan.removeLeading > 0) {
      operations.push({
        type: "replaceText",
        id: paragraph.id,
        from: 0,
        to: plan.removeLeading,
        insert: "",
      });
    }
    operations.push({
      type: "replaceText",
      id: paragraph.id,
      from: at,
      to: at,
      insert: plan.insert,
    });
    const caret = collapsed({
      id: paragraph.id,
      sourceOffset: at + plan.insert.length,
      association: 1,
    });
    this.applyTransaction(operations, "input", caret);
    this.render(true, caret);
    this.commits.schedule();
  }

  private textBefore(paragraph: Paragraph, position: ModelPosition): string {
    return viewTextOf(paragraph).slice(0, paragraphSourceToView(paragraph, position.sourceOffset));
  }

  private readonly didPressKey = (event: KeyboardEvent): void => {
    if (event.isComposing) return;
    const boundary = boundaryKey(event, this.isMac);
    if (boundary) {
      event.preventDefault();
      this.moveToBoundary(boundary, event.shiftKey);
      return;
    }
    if (
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      (event.key === "ArrowUp" ||
        event.key === "ArrowDown" ||
        event.key === "ArrowLeft" ||
        event.key === "ArrowRight")
    ) {
      if (this.moveInTcy(event.key, event.shiftKey)) {
        event.preventDefault();
        return;
      }
      if (!event.shiftKey && this.collapseOffWindowSelection(event.key)) {
        event.preventDefault();
        return;
      }
    }
    const action = shortcutKey(event, this.isMac);
    if (action === "undo") {
      event.preventDefault();
      this.undo();
    } else if (action === "redo") {
      event.preventDefault();
      this.redo();
    } else if (action === "selectAll") {
      event.preventDefault();
      this.selectAll();
    }
  };

  private moveInTcy(key: string, isShiftPressed: boolean): boolean {
    const domSelection = this.element.ownerDocument.getSelection();
    if (!domSelection || !domSelection.focusNode || !this.element.contains(domSelection.focusNode))
      return false;
    const tcy = enclosingTcy(domSelection.focusNode, this.element);
    if (!tcy || !tcy.parentNode) return false;
    const anchorNode = domSelection.anchorNode ?? domSelection.focusNode;
    const anchorOffset = domSelection.anchorOffset;
    const parent = tcy.parentNode;
    const index = Array.prototype.indexOf.call(parent.childNodes, tcy);
    if (index < 0) return false;

    const place = (node: Node, offset: number): void => {
      if (isShiftPressed) domSelection.setBaseAndExtent(anchorNode, anchorOffset, node, offset);
      else domSelection.collapse(node, offset);
      this.didChangeSelection();
    };

    if (key === "ArrowLeft") {
      place(parent, index + 1);
      return true;
    }
    if (key === "ArrowRight") {
      place(parent, index);
      return true;
    }

    const textNode = tcy.firstChild?.nodeType === Node.TEXT_NODE ? (tcy.firstChild as Text) : null;
    if (!textNode) return false;
    const length = textNode.data.length;
    const current =
      domSelection.focusNode === textNode
        ? domSelection.focusOffset
        : domSelection.focusOffset === 0
          ? 0
          : length;
    if (key === "ArrowDown") {
      if (current + 1 < length) place(textNode, current + 1);
      else place(parent, index + 1);
      return true;
    }
    if (key === "ArrowUp") {
      if (current > 1) place(textNode, current - 1);
      else place(parent, index);
      return true;
    }
    return false;
  }

  private collapseOffWindowSelection(key: string): boolean {
    const selection = this.selection;
    if (!selection || isCollapsed(selection)) return false;
    const { low, high } = this.viewport.windowRange;
    const anchorIndex = this.manuscript.indexOf(selection.anchor.id);
    const headIndex = this.manuscript.indexOf(selection.head.id);
    if (anchorIndex >= low && anchorIndex <= high && headIndex >= low && headIndex <= high)
      return false;
    this.flushDom("input");
    const isTowardEnd = key === "ArrowLeft" || key === "ArrowDown";
    const target = this.ordered(selection)[isTowardEnd ? 1 : 0];
    const targetIndex = this.manuscript.indexOf(target.id);
    if (targetIndex < 0) return false;
    this.withoutObserver(() => this.viewport.ensureRendered(targetIndex));
    this.setSelection(collapsed(target));
    return true;
  }

  private moveToBoundary(boundary: Boundary, shouldExtend: boolean): void {
    this.flushDom("input");
    const selection = this.bridge.read() ?? this.selection;
    if (!selection) return;
    let paragraph: Paragraph;
    let isToStart: boolean;
    if (boundary === "paragraphStart" || boundary === "paragraphEnd") {
      const found = this.manuscript.paragraphById(selection.head.id);
      if (!found) return;
      paragraph = found;
      isToStart = boundary === "paragraphStart";
    } else {
      isToStart = boundary === "documentStart";
      paragraph = this.manuscript.paragraphs[isToStart ? 0 : this.manuscript.length - 1];
      const index = isToStart ? 0 : this.manuscript.length - 1;
      this.withoutObserver(() => this.viewport.ensureRendered(index));
    }
    const head: ModelPosition = {
      id: paragraph.id,
      sourceOffset: paragraphViewToSource(paragraph, isToStart ? 0 : paragraph.viewLength),
      association: 1,
    };
    this.setSelection(shouldExtend ? { anchor: selection.anchor, head } : collapsed(head));
  }

  private readonly didCopy = (event: ClipboardEvent): void => {
    this.flushDom("input");
    this.selection = this.bridge.read() ?? this.selection;
    if (!this.selection || isCollapsed(this.selection)) return;
    event.preventDefault();
    event.clipboardData?.setData("text/plain", this.selectedSource());
  };

  private readonly didCut = (event: ClipboardEvent): void => {
    this.didCopy(event);
    if (!this.selection || isCollapsed(this.selection)) return;
    const start = collapsed(this.ordered(this.selection)[0]);
    this.run(deleteRange(this.manuscript, this.selection), "cut", start);
  };

  private readonly didClick = (event: MouseEvent): void => {
    if (event.detail < 3) return;
    const selection = this.bridge.read();
    if (!selection) return;
    const [start, end] = this.ordered(selection);
    const i = this.manuscript.indexOf(start.id);
    if (i < 0 || this.manuscript.indexOf(end.id) !== i + 1) return;
    if (paragraphSourceToView(this.manuscript.paragraphs[i + 1], end.sourceOffset) !== 0) return;
    const paragraph = this.manuscript.paragraphs[i];
    const last: ModelPosition = {
      id: paragraph.id,
      sourceOffset: paragraphViewToSource(paragraph, paragraph.viewLength),
      association: 1,
    };
    this.render(
      false,
      selection.anchor === start ? { anchor: start, head: last } : { anchor: last, head: start },
    );
    this.emit("selection");
  };

  private readonly didBlur = (): void => {
    this.flushDom("input");
    const isToAnotherField = this.element.ownerDocument.activeElement !== this.element;
    if (isToAnotherField && this.settleReading(null)) this.render(false);
    this.commit();
  };

  private readonly didChangeSelection = (): void => {
    if (this.bridge.isWriting || this.isComposing) return;
    if (this.element.ownerDocument.activeElement !== this.element) return;
    const selection = this.bridge.read();
    if (!selection) return;
    const previous = this.selection;
    this.selection = selection;
    this.viewport.setPinned([selection.anchor.id, selection.head.id]);
    if (!this.isPointerDown && isCollapsed(selection)) {
      const index = this.manuscript.indexOf(selection.head.id);
      if (index >= 0) this.withoutObserver(() => this.viewport.ensureAround(index));
    }
    this.updateReveal(previous);
    this.emit("selection");
  };

  private readonly didPressPointer = (): void => {
    this.isPointerDown = true;
  };
  private readonly didReleasePointer = (): void => {
    if (!this.isPointerDown) return;
    this.isPointerDown = false;
    if (this.element.ownerDocument.activeElement !== this.element) return;
    this.flushDom("input");
    this.selection = this.bridge.read() ?? this.selection;
    this.updateReveal();
  };

  private scrollFrame: number | null = null;
  private readonly didScroll = (): void => {
    if (this.scrollFrame !== null) return;
    this.scrollFrame = window.requestAnimationFrame(() => {
      this.scrollFrame = null;
      this.withoutObserver(() => this.viewport.didScroll());
    });
  };

  private readonly didTurnWheel = (event: WheelEvent): void => {
    if (event.ctrlKey || event.metaKey) return;
    if (event.deltaY === 0 || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    event.preventDefault();
    const pixels =
      event.deltaMode === 1
        ? event.deltaY * 40
        : event.deltaMode === 2
          ? event.deltaY * 400
          : event.deltaY;
    this.scrollArea.scrollLeft -= pixels;
  };

  private enter(): void {
    this.flushDom("input");
    let selection = this.bridge.read() ?? this.selection;
    if (!selection) return;
    const after = isCollapsed(selection) ? this.reveals.afterRubyReading(selection.head) : null;
    if (after) {
      this.selection = collapsed(after);
      this.updateReveal();
      return;
    }
    const didHaveSelection = !isCollapsed(selection);
    if (didHaveSelection) {
      const start = collapsed(this.ordered(selection)[0]);
      this.selectionBefore = selection;
      this.applyTransaction(deleteRange(this.manuscript, selection), "input", start);
      this.selection = selection = start;
    }
    const newId = this.manuscript.allocateId();
    const paragraph = this.manuscript.paragraphById(selection.head.id)!;
    const indent = indentForNewParagraph(
      this.textBefore(paragraph, selection.head),
      !!paragraph.heading,
      this.rules,
    );
    const operations = splitOperations(this.manuscript, selection.head, newId);
    if (indent) operations.push({ type: "replaceText", id: newId, from: 0, to: 0, insert: indent });
    const caret = collapsed({ id: newId, sourceOffset: indent.length, association: 1 });
    this.applyTransaction(operations, "input", caret);
    if (didHaveSelection) this.history.mergeLastTwo();
    this.render(true, caret);
    this.commit();
  }

  private join(previous: Paragraph, next: Paragraph): void {
    this.flushDom("input");
    const caretView = previous.viewLength;
    const operations = joinOperations(previous, next);
    this.applyTransaction(operations, "input");
    const merged = this.manuscript.paragraphById(previous.id)!;
    const caret = collapsed({
      id: previous.id,
      sourceOffset: paragraphViewToSource(merged, caretView),
      association: 1,
    });
    this.selection = caret;
    this.render(true, caret);
    this.commit();
  }

  private insert(text: string, origin: Origin): void {
    this.flushDom("input");
    let selection = this.bridge.read() ?? this.selection;
    if (!selection) return;
    const didHaveSelection = !isCollapsed(selection);
    if (didHaveSelection) {
      const start = collapsed(this.ordered(selection)[0]);
      this.selectionBefore = selection;
      this.applyTransaction(deleteRange(this.manuscript, selection), origin, start);
      this.selection = selection = start;
    }
    if (!text) {
      this.render(true, selection);
      this.commit();
      return;
    }
    const at = selection.head;
    const operations = insertText(this.manuscript, at, text);
    const lines = text.split("\n");
    const tail = operations.find((operation) => operation.type === "split");
    const caret: ModelPosition =
      lines.length === 1
        ? { id: at.id, sourceOffset: at.sourceOffset + text.length, association: 1 }
        : {
            id: tail && tail.type === "split" ? tail.newId : at.id,
            sourceOffset: lines[lines.length - 1].length,
            association: 1,
          };
    this.applyTransaction(operations, origin, collapsed(caret));
    if (didHaveSelection) this.history.mergeLastTwo();
    this.render(true, collapsed(caret));
    this.commit();
  }

  private afterHistory(applied: AppliedTransaction, selection?: ModelSelection): void {
    this.commits.queue(applied.changes);
    this.render(
      true,
      selection ?? (this.selection ? mapSelection(this.selection, applied.applied) : undefined),
    );
    this.commit();
    this.emit("manuscript");
  }

  private applyTransaction(
    operations: Operation[],
    origin: Origin,
    selectionAfter?: ModelSelection | (() => ModelSelection | undefined),
  ): AppliedTransaction {
    const specification: {
      -readonly [K in keyof TransactionSpecification]: TransactionSpecification[K];
    } = {
      operations,
      origin,
      selectionBefore: this.selectionBefore ?? this.selection ?? undefined,
      selectionAfter: typeof selectionAfter === "function" ? undefined : selectionAfter,
      time: Date.now(),
    };
    const applied = this.manuscript.apply(specification);
    if (typeof selectionAfter === "function") specification.selectionAfter = selectionAfter();
    this.selectionBefore = null;
    this.history.record(applied);
    this.commits.queue(applied.changes);
    this.emit("manuscript");
    return applied;
  }

  private render(shouldScroll: boolean, selection?: ModelSelection): void {
    if (selection) {
      this.selection = selection;
      this.viewport.setPinned([selection.anchor.id, selection.head.id]);
    }
    if (!this.isComposing && !this.isPointerDown)
      this.reveals.revealed = this.reveals.wanted(selection ?? this.selection);
    this.withoutObserver(() => this.viewport.sync());
    if (selection) {
      this.bridge.write(selection);
      if (shouldScroll)
        this.viewport.scrollIntoView(selection.head.id, this.headCaretRect(selection.head));
    }
  }

  private headCaretRect(head: ModelPosition): DOMRect | null {
    const point = this.bridge.modelToDom(head);
    if (!point) return null;
    const range = this.element.ownerDocument.createRange();
    range.setStart(point.node, point.offset);
    range.setEnd(point.node, point.offset);
    return range.getBoundingClientRect();
  }

  private flushDom(origin: Origin): void {
    const mutations = [...this.userRecords, ...this.observer.takeRecords()];
    this.userRecords = [];
    if (mutations.length === 0) return;
    perfSpan("editor.readBack", () => {
      const dirty = new Set<HTMLElement>();
      let isStructural = false;
      for (const record of mutations) {
        const target =
          record.target.nodeType === Node.TEXT_NODE
            ? record.target.parentElement
            : (record.target as HTMLElement);
        if (!target) continue;
        if (target === this.element) {
          if (record.type === "childList") isStructural = true;
          continue;
        }
        const div = target.closest(`.${PARAGRAPH_CLASS}`);
        if (div?.instanceOf(HTMLElement) && this.element.contains(div)) dirty.add(div);
        else isStructural = true;
      }
      const operations: Operation[] = isStructural
        ? this.readStructure()
        : this.readParagraphs(dirty);
      if (operations.length === 0) return;
      const domSelection = this.bridge.readDom();
      this.applyTransaction(
        operations,
        origin,
        () => (domSelection ? this.bridge.resolve(domSelection) : undefined) ?? undefined,
      );
      let selectionAfter = domSelection
        ? (this.bridge.resolve(domSelection) ?? undefined)
        : undefined;
      let shouldRerender = false;
      const reading =
        selectionAfter && emptyRubyJustClosed(this.manuscript, operations, selectionAfter);
      if (reading) {
        selectionAfter = collapsed(reading);
        shouldRerender = true;
      }
      shouldRerender ||= isStructural;
      for (const div of dirty) {
        const id = paragraphIdOf(div);
        const paragraph = id === null ? undefined : this.manuscript.paragraphById(id);
        if (paragraph && domMatches(div, paragraph)) this.viewport.acceptDom(paragraph.id);
        else shouldRerender = true;
      }
      if (shouldRerender) this.render(false, selectionAfter);
      else {
        this.selection = selectionAfter ?? this.selection;
        this.updateReveal();
      }
      this.commits.schedule();
    });
  }

  private readParagraphs(dirty: Set<HTMLElement>): Operation[] {
    const operations: Operation[] = [];
    for (const div of dirty) {
      const id = paragraphIdOf(div);
      const paragraph = id === null ? undefined : this.manuscript.paragraphById(id);
      if (!paragraph) continue;
      const source = readParagraph(div);
      if (source !== paragraph.source)
        operations.push(textDiff(paragraph.id, paragraph.source, source));
    }
    return operations;
  }

  private readStructure(): Operation[] {
    const divs = Array.from(this.element.children).filter(
      (child): child is HTMLElement =>
        child.instanceOf(HTMLElement) && !child.classList.contains(GAP_CLASS),
    );
    const rendered = divs.map((element) => ({
      id: paragraphIdOf(element),
      source: readParagraph(element),
    }));
    const known = rendered.filter(
      (read) => read.id !== null && this.manuscript.indexOf(read.id) >= 0,
    );
    if (known.length === 0) return [];
    const operations: Operation[] = [];
    const present = new Set(known.map((read) => read.id!));
    const first = this.manuscript.indexOf(known[0].id!);
    const last = this.manuscript.indexOf(known[known.length - 1].id!);
    const removed = this.manuscript.paragraphs
      .slice(first, last + 1)
      .filter(
        (paragraph) => !present.has(paragraph.id) && this.viewport.divOf(paragraph.id) !== null,
      )
      .map((paragraph) => paragraph.id);
    for (const id of removed) operations.push({ type: "removeParagraphs", ids: [id] });
    let previousId: number | null = null;
    for (const read of rendered) {
      if (read.id !== null && present.has(read.id)) {
        const paragraph = this.manuscript.paragraphById(read.id)!;
        if (read.source !== paragraph.source)
          operations.push(textDiff(paragraph.id, paragraph.source, read.source));
        previousId = read.id;
      } else {
        const id = this.manuscript.allocateId();
        const after: number | null = previousId ?? this.previousId(known[0].id!);
        operations.push({
          type: "insertParagraphs",
          afterId: after,
          items: [{ id, source: read.source }],
        });
        previousId = id;
      }
    }
    this.withoutObserver(() => {
      for (const element of divs)
        if (paragraphIdOf(element) === null || !present.has(paragraphIdOf(element)!))
          element.remove();
    });
    return operations;
  }

  private previousId(id: number): number | null {
    const i = this.manuscript.indexOf(id);
    return i > 0 ? this.manuscript.paragraphs[i - 1].id : null;
  }

  private setSelection(selection: ModelSelection): void {
    this.render(true, selection);
    this.emit("selection");
  }

  private updateReveal(previous?: ModelSelection | null): void {
    if (this.isComposing || this.isPointerDown) return;
    this.userRecords.push(...this.observer.takeRecords());
    if (this.userRecords.length > 0) this.flushDom("input");
    const want = this.reveals.wanted(this.selection);
    if (this.settleReading(want)) {
      this.render(false, this.selection ?? undefined);
      return;
    }
    if (sameReveal(want, this.reveals.revealed)) return;
    const head = this.selection?.head;
    const paragraph = want ? this.manuscript.paragraphById(want.id) : undefined;
    if (
      want &&
      paragraph &&
      head &&
      previous &&
      isCollapsed(previous) &&
      previous.head.id === want.id
    ) {
      const isOneBack =
        paragraphSourceToView(paragraph, head.sourceOffset) ===
        paragraphSourceToView(paragraph, want.end) - 1;
      if (previous.head.sourceOffset === want.end && isOneBack) {
        this.selection = collapsed({ ...head, sourceOffset: want.end - 1 });
      }
    }
    const isFocused = this.element.ownerDocument.activeElement === this.element;
    this.render(false, isFocused ? (this.selection ?? undefined) : undefined);
  }

  private crossesParagraphs(): boolean {
    const selection = this.bridge.read();
    return !!selection && selection.anchor.id !== selection.head.id;
  }

  private ordered(selection: ModelSelection): [ModelPosition, ModelPosition] {
    const anchorIndex = this.manuscript.indexOf(selection.anchor.id);
    const headIndex = this.manuscript.indexOf(selection.head.id);
    return anchorIndex < headIndex ||
      (anchorIndex === headIndex && selection.anchor.sourceOffset <= selection.head.sourceOffset)
      ? [selection.anchor, selection.head]
      : [selection.head, selection.anchor];
  }

  private sourceOffset(position: ModelPosition): number {
    return (
      this.manuscript.sourceStartOf(this.manuscript.indexOf(position.id)) + position.sourceOffset
    );
  }

  private withoutObserver(run: () => void): void {
    this.userRecords.push(...this.observer.takeRecords());
    run();
    this.observer.takeRecords();
  }
}

function enclosingTcy(node: Node, root: HTMLElement): HTMLElement | null {
  for (let current: Node | null = node; current && current !== root; current = current.parentNode) {
    if (current.instanceOf(HTMLElement) && current.classList.contains("genko-tcy")) return current;
  }
  return null;
}

function isNotationElement(element: HTMLElement): boolean {
  return (
    element.tagName === "RUBY" ||
    element.classList.contains("genko-tcy") ||
    element.classList.contains("genko-bouten")
  );
}

function insertAtDomCaret(ownerDocument: Document, text: string): void {
  const domSelection = ownerDocument.getSelection();
  if (!domSelection || domSelection.rangeCount === 0) return;
  const range = domSelection.getRangeAt(0);
  const node = range.startContainer;
  if (node.nodeType === Node.TEXT_NODE) {
    (node as Text).insertData(range.startOffset, text);
    domSelection.collapse(node, range.startOffset + text.length);
    return;
  }
  const textNode = ownerDocument.createTextNode(text);
  const reference = node.childNodes[range.startOffset] ?? null;
  if (reference?.nodeName === "BR") reference.remove();
  node.insertBefore(textNode, node.childNodes[range.startOffset] ?? null);
  domSelection.collapse(textNode, text.length);
}

function collapsed(position: ModelPosition): ModelSelection {
  return { anchor: position, head: position };
}

function isCollapsed(selection: ModelSelection): boolean {
  return (
    selection.anchor.id === selection.head.id &&
    selection.anchor.sourceOffset === selection.head.sourceOffset
  );
}

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}
