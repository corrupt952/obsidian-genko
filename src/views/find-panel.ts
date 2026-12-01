import { setIcon } from "obsidian";
import type { GenkoEditor } from "../editor/genko-editor";
import type { ManuscriptSession } from "../session/manuscript-session";
import { viewToDomPoint } from "../editor/dom-position";
import { REVEAL_CLASS } from "../editor/render";
import { paragraphViewToSource } from "../model/position";
import { findMatches, matchAtOrAfter, replaceOperations, type SearchMatch } from "../model/search";

const MATCH_HIGHLIGHT = "genko-find-match";
const CURRENT_HIGHLIGHT = "genko-find-current";

function highlightRegistry(): typeof CSS.highlights | null {
  return typeof CSS !== "undefined" && CSS.highlights ? CSS.highlights : null;
}

function unpaint(): void {
  const registry = highlightRegistry();
  registry?.delete(MATCH_HIGHLIGHT);
  registry?.delete(CURRENT_HIGHLIGHT);
}

const REFRESH_DELAY_MS = 150;

export class FindPanel {
  private readonly element: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly replaceInput: HTMLInputElement;
  private readonly replaceRow: HTMLElement;
  private readonly count: HTMLElement;
  private matches: SearchMatch[] = [];
  private current = -1;
  private openedAt = 0;
  private restoreAt: number | null = null;
  private refreshTimer: number | null = null;
  private isComposing = false;
  private readonly editor: GenkoEditor;
  private readonly unsubscribe: (() => void)[];

  constructor(container: HTMLElement, session: ManuscriptSession) {
    const editor = session.editor;
    this.editor = editor;
    this.element = container.createDiv({ cls: "genko-find" });
    this.element.hide();
    const row = this.element.createDiv({ cls: "genko-find-row" });
    this.input = row.createEl("input", {
      cls: "genko-find-field",
      attr: { type: "text", placeholder: "Find" },
    });
    this.count = row.createSpan({ cls: "genko-find-count" });
    this.button(row, "chevron-up", "Previous", () => this.move(-1));
    this.button(row, "chevron-down", "Next", () => this.move(1));
    this.button(row, "x", "Close", () => this.close());
    this.replaceRow = this.element.createDiv({ cls: "genko-find-row genko-find-replace" });
    this.replaceInput = this.replaceRow.createEl("input", {
      cls: "genko-find-field",
      attr: { type: "text", placeholder: "Replace" },
    });
    this.textButton(this.replaceRow, "Replace", () => this.replaceCurrent());
    this.textButton(this.replaceRow, "Replace all", () => this.replaceAll());

    this.input.addEventListener("input", (event) => {
      if (event.isComposing || this.isComposing) return;
      this.search(true);
    });
    this.input.addEventListener("compositionstart", () => (this.isComposing = true));
    this.input.addEventListener("compositionend", () => {
      this.isComposing = false;
      this.search(true);
    });
    const didPressKey = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key === "Enter") {
        event.preventDefault();
        if (event.currentTarget === this.replaceInput && !event.shiftKey) this.replaceCurrent();
        else this.move(event.shiftKey ? -1 : 1);
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        this.close();
      }
    };
    this.input.addEventListener("keydown", didPressKey);
    this.replaceInput.addEventListener("keydown", didPressKey);
    this.unsubscribe = [
      editor.subscribe((event) => {
        if (event === "manuscript") this.didChangeManuscript();
        else if (event === "selection") this.didChangeSelection();
        else this.drawHighlights();
      }),
      session.subscribe(() => this.close()),
    ];
  }

  get isOpen(): boolean {
    return this.element.isShown();
  }

  open(shouldShowReplace: boolean): void {
    if (!this.isOpen) {
      this.openedAt = this.editor.selectionStartViewOffset();
      this.restoreAt = null;
      this.current = -1;
      this.element.show();
    }
    this.replaceRow.toggleClass("genko-find-replacing", shouldShowReplace);
    const selected = this.editor.selectedViewText();
    if (selected && !selected.includes("\n")) this.input.value = selected;
    this.input.focus();
    this.input.select();
    this.search(true);
  }

  close(): void {
    if (!this.isOpen) return;
    this.element.hide();
    this.clearTimer();
    this.matches = [];
    this.current = -1;
    unpaint();
    const at = this.restoreAt;
    this.editor.focus();
    if (at !== null) this.editor.setCaretSourceOffset(this.sourceOffsetOf(at));
  }

  private didChangeSelection(): void {
    if (this.isOpen) this.restoreAt = null;
  }

  private didChangeManuscript(): void {
    if (!this.isOpen || !this.input.value) return;
    this.clearTimer();
    this.refreshTimer = window.setTimeout(() => {
      this.refreshTimer = null;
      this.search(false);
    }, REFRESH_DELAY_MS);
  }

  destroy(): void {
    this.clearTimer();
    unpaint();
    for (const unsubscribe of this.unsubscribe) unsubscribe();
    this.element.remove();
  }

  private search(shouldReveal: boolean): void {
    const previous = this.current >= 0 ? this.matches[this.current] : null;
    const manuscript = this.editor.manuscript;
    this.matches = findMatches(manuscript, this.input.value);
    if (this.matches.length === 0) this.current = -1;
    else if (shouldReveal || !previous) {
      this.current = matchAtOrAfter(this.matches, this.restoreAt ?? this.openedAt);
    } else {
      this.current = Math.min(matchAtOrAfter(this.matches, previous.from), this.matches.length - 1);
    }
    this.showMatches();
    if (shouldReveal && this.current >= 0) this.reveal();
  }

  private move(step: number): void {
    if (this.matches.length === 0) return;
    this.current = (this.current + step + this.matches.length) % this.matches.length;
    this.showMatches();
    this.reveal();
  }

  private reveal(): void {
    const match = this.matches[this.current];
    const manuscript = this.editor.manuscript;
    const index = manuscript.paragraphAtView(match.from, false);
    const start = manuscript.viewStartOf(index);
    const from = match.from - start;
    const to = Math.min(match.to - start, manuscript.paragraphs[index].viewLength);
    if (to <= from) return;
    this.restoreAt = match.from;
    this.editor.revealRange(index, from, to, this.element.getBoundingClientRect());
  }

  private showMatches(): void {
    const n = this.matches.length;
    this.count.setText(n === 0 ? (this.input.value ? "0 / 0" : "") : `${this.current + 1} / ${n}`);
    this.element.toggleClass("genko-find-none", n === 0 && this.input.value !== "");
    this.drawHighlights();
  }

  private replaceCurrent(): void {
    if (this.current < 0) return;
    const match = this.matches[this.current];
    const previousTotal = this.editor.manuscript.totalViewLength();
    this.editor.runFromOutside(
      replaceOperations(this.editor.manuscript, [match], this.replaceInput.value),
    );
    this.clearTimer();
    const newTotal = this.editor.manuscript.totalViewLength();
    const afterReplaced =
      match.from + Math.max(0, match.to - match.from + (newTotal - previousTotal));
    this.matches = findMatches(this.editor.manuscript, this.input.value);
    this.current = this.matches.length === 0 ? -1 : matchAtOrAfter(this.matches, afterReplaced);
    this.showMatches();
    if (this.current >= 0) this.reveal();
  }

  private replaceAll(): void {
    if (this.matches.length === 0) return;
    this.editor.runFromOutside(
      replaceOperations(this.editor.manuscript, this.matches, this.replaceInput.value),
    );
    this.clearTimer();
    this.search(false);
  }

  private drawHighlights(): void {
    const registry = highlightRegistry();
    if (!registry) return;
    if (!this.isOpen || this.matches.length === 0) {
      unpaint();
      return;
    }
    const hits: Range[] = [];
    const focus: Range[] = [];
    const ownerDocument = this.element.ownerDocument;
    const manuscript = this.editor.manuscript;
    let previousIndex = -2;
    let previousEnd = 0;
    for (const { index, div } of this.editor.viewport.renderedParagraphs()) {
      const paragraph = manuscript.paragraphs[index];
      if (!paragraph) continue;
      const start = index === previousIndex + 1 ? previousEnd : manuscript.viewStartOf(index);
      const end = start + paragraph.viewLength;
      previousIndex = index;
      previousEnd = end;
      if (end === start) continue;
      const isRevealed = div.querySelector(`.${REVEAL_CLASS}`) !== null;
      let k = firstEndingAfter(this.matches, start);
      for (; k < this.matches.length && this.matches[k].from < end; k++) {
        const match = this.matches[k];
        const from = Math.max(match.from, start) - start;
        const to = Math.min(match.to, end) - start;
        let range: Range | null;
        if (isRevealed) range = this.editor.domRangeAtView(index, from, to);
        else {
          const startPoint = viewToDomPoint(div, from);
          const endPoint = viewToDomPoint(div, to);
          range = ownerDocument.createRange();
          range.setStart(startPoint.node, startPoint.offset);
          range.setEnd(endPoint.node, endPoint.offset);
        }
        if (range) (k === this.current ? focus : hits).push(range);
      }
    }
    registry.set(MATCH_HIGHLIGHT, new Highlight(...hits));
    registry.set(CURRENT_HIGHLIGHT, new Highlight(...focus));
  }

  private sourceOffsetOf(view: number): number {
    const manuscript = this.editor.manuscript;
    const i = manuscript.paragraphAtView(view, false);
    const local = view - manuscript.viewStartOf(i);
    return manuscript.sourceStartOf(i) + paragraphViewToSource(manuscript.paragraphs[i], local);
  }

  private clearTimer(): void {
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    this.refreshTimer = null;
  }

  private button(parent: HTMLElement, icon: string, label: string, run: () => void): void {
    const button = parent.createEl("button", {
      cls: "genko-find-mark clickable-icon",
      attr: { "aria-label": label },
    });
    setIcon(button, icon);
    button.addEventListener("click", run);
  }

  private textButton(parent: HTMLElement, text: string, run: () => void): void {
    parent.createEl("button", { cls: "genko-find-word", text }).addEventListener("click", run);
  }
}

function firstEndingAfter(matches: readonly SearchMatch[], offset: number): number {
  let low = 0;
  let high = matches.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (matches[middle].to <= offset) low = middle + 1;
    else high = middle;
  }
  return low;
}
