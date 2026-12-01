import type { AppliedTransaction, Manuscript, Origin } from "./manuscript";
import type { ModelSelection, Operation, ReplaceText } from "./operations";

export interface HistoryEntry {
  forward: Operation[];
  inverse: Operation[];
  selectionBefore?: ModelSelection;
  selectionAfter?: ModelSelection;
  origin: Origin;
  startTime: number;
  endTime: number;
}

export interface HistoryStep {
  readonly applied: AppliedTransaction;
  readonly selection?: ModelSelection;
}

export class History {
  private readonly done: HistoryEntry[] = [];
  private readonly undone: HistoryEntry[] = [];
  private readonly groupDelayMs: number;
  private readonly maxEntries: number;

  constructor(options: { groupDelayMs?: number; maxEntries?: number } = {}) {
    this.groupDelayMs = options.groupDelayMs ?? 500;
    this.maxEntries = options.maxEntries ?? 1000;
  }

  get canUndo(): boolean {
    return this.done.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }

  record(applied: AppliedTransaction): void {
    const { specification } = applied;
    if (specification.origin === "external") {
      this.clear();
      return;
    }
    if (
      specification.origin === "undo" ||
      specification.origin === "redo" ||
      specification.shouldAddToHistory === false
    )
      return;
    if (specification.operations.length === 0) return;
    const time = specification.time ?? Date.now();
    this.undone.length = 0;
    const last = this.done[this.done.length - 1];
    if (last && this.joins(last, applied, time)) {
      last.forward.push(...specification.operations);
      last.inverse = [...applied.inverse, ...last.inverse];
      last.selectionAfter = specification.selectionAfter;
      last.endTime = time;
      return;
    }
    this.done.push({
      forward: [...specification.operations],
      inverse: [...applied.inverse],
      selectionBefore: specification.selectionBefore,
      selectionAfter: specification.selectionAfter,
      origin: specification.origin,
      startTime: time,
      endTime: time,
    });
    if (this.done.length > this.maxEntries) this.done.shift();
  }

  private joins(last: HistoryEntry, applied: AppliedTransaction, time: number): boolean {
    const { specification } = applied;
    if (specification.origin !== "input" || last.origin !== "input") return false;
    if (time - last.endTime >= this.groupDelayMs) return false;
    if (specification.operations.length !== 1 || specification.operations[0].type !== "replaceText")
      return false;
    if (last.forward.some((operation) => operation.type !== "replaceText")) return false;
    const previous = last.forward[last.forward.length - 1];
    if (previous?.type !== "replaceText") return false;
    const operation: ReplaceText = specification.operations[0];
    if (operation.id !== previous.id) return false;
    const previousEnd = previous.from + previous.insert.length;
    return operation.from === previousEnd || operation.to === previous.from;
  }

  undo(manuscript: Manuscript): HistoryStep | null {
    const entry = this.done.pop();
    if (!entry) return null;
    const applied = manuscript.apply({
      operations: entry.inverse,
      origin: "undo",
      shouldAddToHistory: false,
    });
    this.undone.push(entry);
    return { applied, selection: entry.selectionBefore };
  }

  redo(manuscript: Manuscript): HistoryStep | null {
    const entry = this.undone.pop();
    if (!entry) return null;
    const applied = manuscript.apply({
      operations: entry.forward,
      origin: "redo",
      shouldAddToHistory: false,
    });
    this.done.push(entry);
    return { applied, selection: entry.selectionAfter };
  }

  get last(): HistoryEntry | undefined {
    return this.done[this.done.length - 1];
  }

  mergeLastTwo(): void {
    if (this.done.length < 2) return;
    const newest = this.done.pop()!;
    const previous = this.done[this.done.length - 1];
    previous.forward.push(...newest.forward);
    previous.inverse = [...newest.inverse, ...previous.inverse];
    previous.selectionAfter = newest.selectionAfter;
    previous.endTime = newest.endTime;
  }

  retract(manuscript: Manuscript): AppliedTransaction | null {
    if (this.undone.length > 0) return null;
    const entry = this.done.pop();
    if (!entry) return null;
    return manuscript.apply({
      operations: entry.inverse,
      origin: "undo",
      shouldAddToHistory: false,
    });
  }

  clear(): void {
    this.done.length = 0;
    this.undone.length = 0;
  }
}
