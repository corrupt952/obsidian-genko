import type { Span } from "../aozora/line";
import type { AppliedTransaction, Manuscript } from "../model/manuscript";
import type { History, HistoryEntry } from "../model/history";
import type { ModelPosition, ModelSelection } from "../model/operations";
import { lineNodeOf, type Paragraph } from "../model/paragraph";

export interface Revealed {
  id: number;
  start: number;
  end: number;
}

export type RevealKinds = Record<"ruby" | "tcy" | "bouten", boolean>;

export function sameReveal(a: Revealed | null, b: Revealed | null): boolean {
  if (!a || !b) return a === b;
  return a.id === b.id && a.start === b.start && a.end === b.end;
}

export class RevealController {
  revealed: Revealed | null = null;
  private kinds: RevealKinds = { ruby: true, tcy: true, bouten: true };
  private pendingReading: { id: number; start: number; entry: HistoryEntry | null } | null = null;

  constructor(
    private readonly manuscript: () => Manuscript,
    private readonly history: History,
  ) {}

  setKinds(kinds: RevealKinds): void {
    this.kinds = { ...kinds };
  }

  of(paragraph: Paragraph): Span | null {
    const revealed = this.revealed;
    return revealed && revealed.id === paragraph.id
      ? { start: revealed.start, end: revealed.end }
      : null;
  }

  wanted(selection: ModelSelection | null): Revealed | null {
    if (!selection) return null;
    const manuscript = this.manuscript();
    if (
      selection.anchor.id !== selection.head.id ||
      selection.anchor.sourceOffset !== selection.head.sourceOffset
    ) {
      const revealed = this.revealed;
      const within = (position: ModelPosition) =>
        position.id === revealed?.id &&
        revealed.start <= position.sourceOffset &&
        position.sourceOffset <= revealed.end;
      return revealed &&
        manuscript.paragraphById(revealed.id) &&
        within(selection.anchor) &&
        within(selection.head)
        ? revealed
        : null;
    }
    const paragraph = manuscript.paragraphById(selection.head.id);
    if (!paragraph) return null;
    const at = selection.head.sourceOffset;
    for (const inlineNode of lineNodeOf(paragraph).children) {
      if (inlineNode.type === "text") continue;
      const pendingReading = this.pendingReading;
      const isPending =
        pendingReading !== null &&
        pendingReading.id === paragraph.id &&
        pendingReading.start === inlineNode.span.start;
      if (!this.kinds[inlineNode.type] && !isPending) continue;
      if (inlineNode.span.start < at && at < inlineNode.span.end) {
        return { id: paragraph.id, start: inlineNode.span.start, end: inlineNode.span.end };
      }
    }
    return null;
  }

  inside(position: ModelPosition): boolean {
    const revealed = this.revealed;
    return (
      !!revealed &&
      revealed.id === position.id &&
      revealed.start < position.sourceOffset &&
      position.sourceOffset < revealed.end
    );
  }

  afterRubyReading(position: ModelPosition): ModelPosition | null {
    const revealed = this.revealed;
    const paragraph =
      revealed && revealed.id === position.id
        ? this.manuscript().paragraphById(revealed.id)
        : undefined;
    if (!revealed || !paragraph) return null;
    const ruby = lineNodeOf(paragraph).children.find(
      (inlineNode) => inlineNode.span.start === revealed.start,
    );
    if (ruby?.type !== "ruby") return null;
    const isInReading =
      ruby.reading.start <= position.sourceOffset && position.sourceOffset < revealed.end;
    return isInReading ? { ...position, sourceOffset: revealed.end } : null;
  }

  readingStarts(id: number, start: number): void {
    this.pendingReading = { id, start, entry: null };
  }

  readingRecorded(entry: HistoryEntry | null): void {
    if (this.pendingReading) this.pendingReading.entry = entry;
  }

  settle(want: Revealed | null): AppliedTransaction | null {
    const pendingReading = this.pendingReading;
    if (
      !pendingReading ||
      (want && want.id === pendingReading.id && want.start === pendingReading.start)
    )
      return null;
    this.pendingReading = null;
    const manuscript = this.manuscript();
    const paragraph = manuscript.paragraphById(pendingReading.id);
    const ruby =
      paragraph &&
      lineNodeOf(paragraph).children.find(
        (inlineNode) => inlineNode.span.start === pendingReading.start,
      );
    if (
      !ruby ||
      ruby.type !== "ruby" ||
      ruby.readingText !== "" ||
      this.history.last !== pendingReading.entry
    ) {
      return null;
    }
    return this.history.retract(manuscript) ?? null;
  }
}
