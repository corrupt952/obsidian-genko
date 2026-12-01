import type { HeadingLevel } from "../aozora/heading";
import type { AppliedOperation, ModelPosition, ModelSelection, Operation } from "./operations";
import { makeParagraph, setSource, type Paragraph } from "./paragraph";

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

function addToTree(tree: Int32Array, treeIndex: number, delta: number): void {
  const n = tree.length - 1;
  for (let i = treeIndex; i <= n; i += i & -i) tree[i] += delta;
}

function sumOfTree(tree: Int32Array, count: number): number {
  let sum = 0;
  for (let i = count; i > 0; i -= i & -i) sum += tree[i];
  return sum;
}

export class Manuscript {
  readonly paragraphs: Paragraph[];
  private nextId: number;

  // id to index in O(1); entries from indexDirtyFrom on are repaired by the next lookup.
  private readonly idToIndex = new Map<number, number>();
  private indexDirtyFrom: number;

  private totalSource = 0;
  private totalView = 0;

  // Fenwick trees of source.length + 1 and viewLength: prefix sums, offset lookups and text edits
  // are O(log N). Structural operations invalidate them, and the next use rebuilds them in O(N).
  private sourceTree = new Int32Array(0);
  private viewTree = new Int32Array(0);
  private treeHighestPower = 0;
  private isTreeValid = false;

  version = 0;
  structureVersion = 0;
  lastEditedIndex = -1;
  lastEditedAtVersion = -1;

  private constructor(paragraphs: Paragraph[]) {
    this.paragraphs = paragraphs;
    const n = paragraphs.length;
    this.nextId = n;
    let sourceTotal = 0;
    let viewTotal = 0;
    for (let i = 0; i < n; i++) {
      const paragraph = paragraphs[i];
      this.idToIndex.set(paragraph.id, i);
      sourceTotal += paragraph.source.length + 1;
      viewTotal += paragraph.viewLength;
    }
    this.indexDirtyFrom = n;
    this.totalSource = sourceTotal;
    this.totalView = viewTotal;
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
    const n = this.paragraphs.length;
    if (this.indexDirtyFrom < n) {
      for (let k = this.indexDirtyFrom; k < n; k++) {
        this.idToIndex.set(this.paragraphs[k].id, k);
      }
      this.indexDirtyFrom = n;
    }
    return this.idToIndex.get(id) ?? -1;
  }

  paragraphById(id: number): Paragraph | undefined {
    const i = this.indexOf(id);
    return i >= 0 ? this.paragraphs[i] : undefined;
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

  private ensureTrees(): void {
    if (this.isTreeValid) return;
    const n = this.paragraphs.length;
    if (this.sourceTree.length !== n + 1) {
      this.sourceTree = new Int32Array(n + 1);
      this.viewTree = new Int32Array(n + 1);
    } else {
      this.sourceTree.fill(0);
      this.viewTree.fill(0);
    }
    const sourceTree = this.sourceTree;
    const viewTree = this.viewTree;
    for (let i = 1; i <= n; i++) {
      const paragraph = this.paragraphs[i - 1];
      sourceTree[i] += paragraph.source.length + 1;
      viewTree[i] += paragraph.viewLength;
      const parent = i + (i & -i);
      if (parent <= n) {
        sourceTree[parent] += sourceTree[i];
        viewTree[parent] += viewTree[i];
      }
    }
    let power = 1;
    while (power * 2 <= n) power *= 2;
    this.treeHighestPower = n > 0 ? power : 0;
    this.isTreeValid = true;
  }

  sourceStartOf(index: number): number {
    if (index <= 0) return 0;
    if (index >= this.paragraphs.length) return this.totalSource;
    this.ensureTrees();
    return sumOfTree(this.sourceTree, index);
  }

  viewStartOf(index: number): number {
    if (index <= 0) return 0;
    if (index >= this.paragraphs.length) return this.totalView;
    this.ensureTrees();
    return sumOfTree(this.viewTree, index);
  }

  totalViewLength(): number {
    return this.totalView;
  }

  get sourceLength(): number {
    return this.totalSource - 1;
  }

  paragraphAtSource(offset: number): number {
    const n = this.paragraphs.length;
    if (n <= 1 || offset < 0) return 0;
    if (offset >= this.totalSource - 1) return n - 1;
    this.ensureTrees();
    const sourceTree = this.sourceTree;
    let index = 0;
    let accumulated = 0;
    for (let step = this.treeHighestPower; step > 0; step >>= 1) {
      const next = index + step;
      if (next <= n && accumulated + sourceTree[next] <= offset) {
        index = next;
        accumulated += sourceTree[next];
      }
    }
    return index < n ? index : n - 1;
  }

  paragraphAtView(offset: number, includesEnd = false): number {
    const n = this.paragraphs.length;
    if (n <= 1 || offset < 0 || (includesEnd && offset === 0)) return 0;
    if (includesEnd ? offset > this.totalView : offset >= this.totalView) return n - 1;
    this.ensureTrees();
    const viewTree = this.viewTree;
    let index = 0;
    let accumulated = 0;
    if (includesEnd) {
      for (let step = this.treeHighestPower; step > 0; step >>= 1) {
        const next = index + step;
        if (next <= n && accumulated + viewTree[next] < offset) {
          index = next;
          accumulated += viewTree[next];
        }
      }
    } else {
      for (let step = this.treeHighestPower; step > 0; step >>= 1) {
        const next = index + step;
        if (next <= n && accumulated + viewTree[next] <= offset) {
          index = next;
          accumulated += viewTree[next];
        }
      }
    }
    return index < n ? index : n - 1;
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
        const i = this.requireIndex(operation.id);
        const paragraph = this.paragraphs[i];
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
        const oldSourceLength = paragraph.source.length;
        const oldViewLength = paragraph.viewLength;
        const start = this.sourceStartOf(i);
        const removed = paragraph.source.slice(operation.from, operation.to);
        setSource(
          paragraph,
          paragraph.source.slice(0, operation.from) +
            operation.insert +
            paragraph.source.slice(operation.to),
        );
        const sourceDelta = paragraph.source.length - oldSourceLength;
        const viewDelta = paragraph.viewLength - oldViewLength;
        this.totalSource += sourceDelta;
        this.totalView += viewDelta;
        if (this.isTreeValid) {
          if (sourceDelta !== 0) addToTree(this.sourceTree, i + 1, sourceDelta);
          if (viewDelta !== 0) addToTree(this.viewTree, i + 1, viewDelta);
        }
        this.version++;
        this.lastEditedIndex = i;
        this.lastEditedAtVersion = this.version;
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
        const oldSourcePlus = paragraph.source.length + 1;
        const oldView = paragraph.viewLength;
        const start = this.sourceStartOf(i);
        const tail = paragraph.source.slice(operation.at);
        setSource(paragraph, paragraph.source.slice(0, operation.at));
        const nextParagraph = makeParagraph(operation.newId, tail);
        this.paragraphs.splice(i + 1, 0, nextParagraph);
        this.indexDirtyFrom = Math.min(this.indexDirtyFrom, i + 1);
        this.totalSource +=
          paragraph.source.length + 1 + (nextParagraph.source.length + 1) - oldSourcePlus;
        this.totalView += paragraph.viewLength + nextParagraph.viewLength - oldView;
        this.isTreeValid = false;
        this.version++;
        this.structureVersion++;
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
        const oldSourcePair = paragraph.source.length + 1 + (nextParagraph.source.length + 1);
        const oldViewPair = paragraph.viewLength + nextParagraph.viewLength;
        const start = this.sourceStartOf(i);
        const joinedAt = paragraph.source.length;
        setSource(paragraph, paragraph.source + nextParagraph.source);
        this.paragraphs.splice(i + 1, 1);
        this.idToIndex.delete(operation.nextId);
        this.indexDirtyFrom = Math.min(this.indexDirtyFrom, i + 1);
        this.totalSource += paragraph.source.length + 1 - oldSourcePair;
        this.totalView += paragraph.viewLength - oldViewPair;
        this.isTreeValid = false;
        this.version++;
        this.structureVersion++;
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
        const newParagraphs: Paragraph[] = [];
        let addedSource = 0;
        let addedView = 0;
        for (let k = 0; k < operation.items.length; k++) {
          const paragraph = makeParagraph(operation.items[k].id, operation.items[k].source);
          newParagraphs.push(paragraph);
          addedSource += paragraph.source.length + 1;
          addedView += paragraph.viewLength;
        }
        this.paragraphs.splice(at, 0, ...newParagraphs);
        this.indexDirtyFrom = Math.min(this.indexDirtyFrom, at);
        this.totalSource += addedSource;
        this.totalView += addedView;
        this.isTreeValid = false;
        this.version++;
        this.structureVersion++;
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
        let removedSource = 0;
        let removedView = 0;
        for (let k = first; k <= last; k++) {
          const paragraph = this.paragraphs[k];
          items.push({ id: paragraph.id, source: paragraph.source });
          removedSource += paragraph.source.length + 1;
          removedView += paragraph.viewLength;
          this.idToIndex.delete(paragraph.id);
        }
        const previous = first > 0 ? this.paragraphs[first - 1] : null;
        const next = last + 1 < this.paragraphs.length ? this.paragraphs[last + 1] : null;
        const landing: ModelPosition = next
          ? { id: next.id, sourceOffset: 0, association: 1 }
          : { id: previous!.id, sourceOffset: previous!.source.length, association: 1 };
        const change = next
          ? { from: this.sourceStartOf(first), to: this.sourceStartOf(last + 1), insert: "" }
          : { from: this.sourceStartOf(first) - 1, to: this.sourceLength, insert: "" };
        this.paragraphs.splice(first, operation.ids.length);
        this.indexDirtyFrom = Math.min(this.indexDirtyFrom, first);
        this.totalSource -= removedSource;
        this.totalView -= removedView;
        this.isTreeValid = false;
        this.version++;
        this.structureVersion++;
        return {
          applied: { operation, landing },
          inverse: { type: "insertParagraphs", afterId: previous ? previous.id : null, items },
          change,
        };
      }
    }
  }

  private requireIndex(id: number): number {
    const i = this.indexOf(id);
    if (i < 0) throw new ModelError(`no paragraph ${id}`);
    return i;
  }

  private requireUnused(id: number): void {
    if (this.indexOf(id) >= 0) throw new ModelError(`id ${id} is in use`);
    if (id >= this.nextId) this.nextId = id + 1;
  }
}

function requireNoNewline(text: string): void {
  if (text.includes("\n")) throw new ModelError("paragraph text cannot contain a newline");
}
