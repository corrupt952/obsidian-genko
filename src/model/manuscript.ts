import type { HeadingLevel } from "../aozora/heading";
import { paperLength, paperLines, type PaperLength } from "./manuscript-paper";
import type { AppliedOperation, ModelPosition, ModelSelection, Operation } from "./operations";
import { makeParagraph, setSource, type Paragraph } from "./paragraph";
import { ParagraphTree } from "./paragraph-tree";

export type Origin = "input" | "ime" | "paste" | "cut" | "command" | "undo" | "redo" | "external";

export interface TransactionSpecification {
  readonly operations: readonly Operation[];
  readonly selectionBefore?: ModelSelection;
  readonly selectionAfter?: ModelSelection;
  readonly origin: Origin;
  readonly time?: number;
  readonly shouldAddToHistory?: boolean;
}

export interface Change {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

export interface AppliedTransaction {
  readonly specification: TransactionSpecification;
  readonly applied: readonly AppliedOperation[];
  readonly inverse: readonly Operation[];
  readonly changes: readonly Change[];
}

export interface ModelHeading {
  readonly id: number;
  readonly index: number;
  readonly level: HeadingLevel;
  readonly text: string;
  readonly viewOffset: number;
}

export class ModelError extends Error {}

export class Manuscript {
  readonly paragraphs: Paragraph[];
  private nextId: number;
  private readonly byId = new Map<number, Paragraph>();
  private tree: ParagraphTree;
  private readonly unmeasured = new Set<Paragraph>();

  private constructor(paragraphs: Paragraph[]) {
    this.paragraphs = paragraphs;
    this.nextId = paragraphs.length;
    for (let i = 0; i < paragraphs.length; i++) this.byId.set(paragraphs[i].id, paragraphs[i]);
    this.tree = new ParagraphTree(paragraphs);
  }

  static load(text: string): Manuscript {
    const lines = text.split("\n");
    const paragraphs: Paragraph[] = [];
    for (let i = 0; i < lines.length; i++) paragraphs.push(makeParagraph(i, lines[i]));
    return new Manuscript(paragraphs);
  }

  get length(): number {
    return this.paragraphs.length;
  }

  allocateId(): number {
    return this.nextId++;
  }

  serialize(): string {
    return this.paragraphs.map((paragraph) => paragraph.source).join("\n");
  }

  indexOf(id: number): number {
    const paragraph = this.byId.get(id);
    return paragraph === undefined ? -1 : this.tree.indexOf(paragraph);
  }

  paragraphById(id: number): Paragraph | undefined {
    return this.byId.get(id);
  }

  sliceSource(from: number, to: number): string {
    const end = this.sourceLength;
    from = Math.max(0, Math.min(from, end));
    to = Math.max(from, Math.min(to, end));
    if (from === to) return "";
    const i = this.paragraphAtSource(from);
    const j = this.paragraphAtSource(to);
    const base = this.sourceStartOf(i);
    let text = this.paragraphs[i].source;
    for (let k = i + 1; k <= j; k++) text += "\n" + this.paragraphs[k].source;
    return text.slice(from - base, to - base);
  }

  sourceStartOf(index: number): number {
    if (index <= 0) return 0;
    if (index >= this.paragraphs.length) return this.tree.totalSource;
    return this.tree.sourceStartOf(this.paragraphs[index]);
  }

  viewStartOf(index: number): number {
    if (index <= 0) return 0;
    if (index >= this.paragraphs.length) return this.tree.totalView;
    return this.tree.viewStartOf(this.paragraphs[index]);
  }

  widthStartOf(index: number): number {
    if (index <= 0) return 0;
    if (index >= this.paragraphs.length) return this.tree.totalWidth;
    return this.tree.widthStartOf(this.paragraphs[index]);
  }

  totalViewLength(): number {
    return this.tree.totalView;
  }

  // A last line without text is the end of the file, not a line on the paper.
  paperLength(): PaperLength {
    if (this.tree.totalView === 0) return paperLength(0);
    const last = this.paragraphs[this.paragraphs.length - 1];
    return paperLength(this.tree.totalLines - (last.viewLength === 0 ? 1 : 0));
  }

  totalWidth(): number {
    return this.tree.totalWidth;
  }

  get sourceLength(): number {
    return this.tree.totalSource - 1;
  }

  paragraphAtSource(offset: number): number {
    const n = this.paragraphs.length;
    if (n <= 1 || offset < 0) return 0;
    if (offset >= this.sourceLength) return n - 1;
    return this.tree.indexAtSource(offset);
  }

  paragraphAtView(offset: number, includesEnd = false): number {
    const n = this.paragraphs.length;
    if (n <= 1 || offset < 0 || (includesEnd && offset === 0)) return 0;
    const total = this.tree.totalView;
    if (includesEnd ? offset > total : offset >= total) return n - 1;
    return this.tree.indexAtView(offset, includesEnd);
  }

  paragraphAtWidth(distance: number): number {
    if (this.paragraphs.length <= 1 || distance < 0) return 0;
    return this.tree.indexAtWidth(distance);
  }

  setWidth(paragraph: Paragraph, width: number): void {
    if (paragraph.leaf !== null) this.tree.setWidth(paragraph, width);
  }

  // O(M log N) for the M paragraphs edited or added since the last call.
  measureChanged(widthOf: (paragraph: Paragraph) => number): void {
    if (this.unmeasured.size === 0) return;
    for (const paragraph of this.unmeasured) this.tree.setWidth(paragraph, widthOf(paragraph));
    this.unmeasured.clear();
  }

  measureAll(widthOf: (paragraph: Paragraph) => number): void {
    const paragraphs = this.paragraphs;
    for (let i = 0; i < paragraphs.length; i++) paragraphs[i].layoutWidth = widthOf(paragraphs[i]);
    this.tree.didMeasureAll();
    this.unmeasured.clear();
  }

  headings(): ModelHeading[] {
    const list: ModelHeading[] = [];
    let view = 0;
    for (let i = 0; i < this.paragraphs.length; i++) {
      const paragraph = this.paragraphs[i];
      if (paragraph.heading) {
        list.push({
          id: paragraph.id,
          index: i,
          level: paragraph.heading,
          text: paragraph.view,
          viewOffset: view,
        });
      }
      view += paragraph.viewLength;
    }
    return list;
  }

  apply(specification: TransactionSpecification): AppliedTransaction {
    const applied: AppliedOperation[] = [];
    const inverse: Operation[] = [];
    const changes: Change[] = [];
    try {
      for (const operation of specification.operations) {
        const result = this.applyOperation(operation);
        applied.push(result.applied);
        inverse.unshift(result.inverse);
        changes.push(result.change);
      }
    } catch (error) {
      for (const inverseOperation of inverse) this.applyOperation(inverseOperation);
      throw error;
    }
    return { specification, applied, inverse, changes };
  }

  private applyOperation(operation: Operation): {
    applied: AppliedOperation;
    inverse: Operation;
    change: Change;
  } {
    switch (operation.type) {
      case "replaceText": {
        const paragraph = this.requireParagraph(operation.id);
        if (
          !(
            0 <= operation.from &&
            operation.from <= operation.to &&
            operation.to <= paragraph.source.length
          )
        ) {
          throw new ModelError(
            `replaceText: range ${operation.from}-${operation.to} outside paragraph ${operation.id}`,
          );
        }
        requireNoNewline(operation.insert);
        const start = this.tree.sourceStartOf(paragraph);
        const removed = paragraph.source.slice(operation.from, operation.to);
        this.rewrite(
          paragraph,
          paragraph.source.slice(0, operation.from) +
            operation.insert +
            paragraph.source.slice(operation.to),
        );
        return {
          applied: { operation },
          inverse: {
            type: "replaceText",
            id: operation.id,
            from: operation.from,
            to: operation.from + operation.insert.length,
            insert: removed,
          },
          change: {
            from: start + operation.from,
            to: start + operation.to,
            insert: operation.insert,
          },
        };
      }
      case "split": {
        const i = this.requireIndex(operation.id);
        const paragraph = this.paragraphs[i];
        if (!(0 <= operation.at && operation.at <= paragraph.source.length)) {
          throw new ModelError(`split: offset ${operation.at} outside paragraph ${operation.id}`);
        }
        this.requireUnused(operation.newId);
        const start = this.tree.sourceStartOf(paragraph);
        const tail = paragraph.source.slice(operation.at);
        this.rewrite(paragraph, paragraph.source.slice(0, operation.at));
        this.insertAt(i + 1, [makeParagraph(operation.newId, tail)]);
        return {
          applied: { operation },
          inverse: { type: "join", id: operation.id, nextId: operation.newId },
          change: { from: start + operation.at, to: start + operation.at, insert: "\n" },
        };
      }
      case "join": {
        const i = this.requireIndex(operation.id);
        const nextParagraph = this.paragraphs[i + 1];
        if (nextParagraph?.id !== operation.nextId) {
          throw new ModelError(
            `join: paragraph ${operation.nextId} does not follow ${operation.id}`,
          );
        }
        const paragraph = this.paragraphs[i];
        const start = this.tree.sourceStartOf(paragraph);
        const joinedAt = paragraph.source.length;
        this.removeAt(i + 1, 1);
        this.rewrite(paragraph, paragraph.source + nextParagraph.source);
        return {
          applied: { operation, joinedAt },
          inverse: { type: "split", id: operation.id, at: joinedAt, newId: operation.nextId },
          change: { from: start + joinedAt, to: start + joinedAt + 1, insert: "" },
        };
      }
      case "insertParagraphs": {
        if (operation.items.length === 0) throw new ModelError("insertParagraphs: no paragraphs");
        const seen = new Set<number>();
        for (const item of operation.items) {
          requireNoNewline(item.source);
          this.requireUnused(item.id);
          if (seen.has(item.id)) throw new ModelError(`insertParagraphs: id ${item.id} repeated`);
          seen.add(item.id);
        }
        const at = operation.afterId === null ? 0 : this.requireIndex(operation.afterId) + 1;
        const joined = operation.items.map((item) => item.source).join("\n");
        let change: Change;
        if (at === 0) {
          change = { from: 0, to: 0, insert: joined + "\n" };
        } else {
          const end = this.sourceStartOf(at) - 1;
          change = { from: end, to: end, insert: "\n" + joined };
        }
        this.insertAt(
          at,
          operation.items.map((item) => makeParagraph(item.id, item.source)),
        );
        return {
          applied: { operation },
          inverse: { type: "removeParagraphs", ids: operation.items.map((item) => item.id) },
          change,
        };
      }
      case "removeParagraphs": {
        if (operation.ids.length === 0) throw new ModelError("removeParagraphs: no paragraphs");
        const first = this.requireIndex(operation.ids[0]);
        for (let k = 1; k < operation.ids.length; k++) {
          if (this.paragraphs[first + k]?.id !== operation.ids[k]) {
            throw new ModelError("removeParagraphs: paragraphs are not consecutive");
          }
        }
        const last = first + operation.ids.length - 1;
        if (operation.ids.length >= this.paragraphs.length) {
          throw new ModelError("removeParagraphs: the document must keep a paragraph");
        }
        const items: { id: number; source: string }[] = [];
        for (let k = first; k <= last; k++) {
          const paragraph = this.paragraphs[k];
          items.push({ id: paragraph.id, source: paragraph.source });
        }
        const previous = first > 0 ? this.paragraphs[first - 1] : null;
        const next = last + 1 < this.paragraphs.length ? this.paragraphs[last + 1] : null;
        const landing: ModelPosition = next
          ? { id: next.id, sourceOffset: 0, association: 1 }
          : { id: previous!.id, sourceOffset: previous!.source.length, association: 1 };
        const change = next
          ? { from: this.sourceStartOf(first), to: this.sourceStartOf(last + 1), insert: "" }
          : { from: this.sourceStartOf(first) - 1, to: this.sourceLength, insert: "" };
        this.removeAt(first, operation.ids.length);
        return {
          applied: { operation, landing },
          inverse: { type: "insertParagraphs", afterId: previous ? previous.id : null, items },
          change,
        };
      }
    }
  }

  private rewrite(paragraph: Paragraph, source: string): void {
    const oldSourceLength = paragraph.source.length;
    const oldViewLength = paragraph.viewLength;
    const oldLines = paperLines(oldViewLength, paragraph.heading);
    setSource(paragraph, source);
    this.unmeasured.add(paragraph);
    const sourceDelta = source.length - oldSourceLength;
    const viewDelta = paragraph.viewLength - oldViewLength;
    const linesDelta = paperLines(paragraph.viewLength, paragraph.heading) - oldLines;
    if (sourceDelta !== 0 || viewDelta !== 0 || linesDelta !== 0)
      this.tree.didResize(paragraph, sourceDelta, viewDelta, linesDelta);
  }

  private insertAt(index: number, added: Paragraph[]): void {
    const isMostlyNew = added.length > this.paragraphs.length;
    let previous = index > 0 ? this.paragraphs[index - 1] : null;
    this.paragraphs.splice(index, 0, ...added);
    for (let k = 0; k < added.length; k++) {
      const paragraph = added[k];
      this.byId.set(paragraph.id, paragraph);
      this.unmeasured.add(paragraph);
      if (!isMostlyNew) this.tree.insertAfter(previous, paragraph);
      previous = paragraph;
    }
    if (isMostlyNew) this.tree = new ParagraphTree(this.paragraphs);
  }

  private removeAt(index: number, count: number): void {
    const removed = this.paragraphs.splice(index, count);
    const isMostlyRemoved = count > this.paragraphs.length;
    for (let k = 0; k < count; k++) {
      const paragraph = removed[k];
      this.byId.delete(paragraph.id);
      this.unmeasured.delete(paragraph);
      if (isMostlyRemoved) paragraph.leaf = null;
      else this.tree.remove(paragraph);
    }
    if (isMostlyRemoved) this.tree = new ParagraphTree(this.paragraphs);
  }

  private requireParagraph(id: number): Paragraph {
    const paragraph = this.byId.get(id);
    if (paragraph === undefined) throw new ModelError(`no paragraph ${id}`);
    return paragraph;
  }

  private requireIndex(id: number): number {
    return this.tree.indexOf(this.requireParagraph(id));
  }

  private requireUnused(id: number): void {
    if (this.byId.has(id)) throw new ModelError(`id ${id} is in use`);
    if (id >= this.nextId) this.nextId = id + 1;
  }
}

function requireNoNewline(text: string): void {
  if (text.includes("\n")) throw new ModelError("paragraph text cannot contain a newline");
}
