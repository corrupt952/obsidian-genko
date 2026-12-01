import type { Change, Manuscript } from "../model/manuscript";
import { perfSpan } from "../perf";

const COMMIT_DELAY_MS = 500;

interface Pending {
  from: number;
  to: number;
  delta: number;
}

export class CommitQueue {
  private pending: Pending | null = null;
  private timer: number | null = null;

  constructor(
    private readonly persist: (change: Change) => void,
    private readonly manuscript: () => Manuscript,
  ) {}

  queue(changes: readonly Change[]): void {
    for (const change of changes) {
      const lengthDelta = change.insert.length - (change.to - change.from);
      const pending = this.pending;
      if (!pending) {
        this.pending = { from: change.from, to: change.to, delta: lengthDelta };
        continue;
      }
      const from = Math.min(pending.from, change.from);
      const to = Math.max(pending.to, change.to - pending.delta);
      this.pending = { from, to, delta: pending.delta + lengthDelta };
    }
  }

  commit(): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    const pending = this.pending;
    if (!pending) return;
    this.pending = null;
    perfSpan("editor.commit", () => {
      const text = this.manuscript().sliceSource(pending.from, pending.to + pending.delta);
      this.persist({ from: pending.from, to: pending.to, insert: text });
    });
  }

  schedule(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = null;
      this.commit();
    }, COMMIT_DELAY_MS);
  }

  discard(): void {
    this.pending = null;
  }

  dispose(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
  }
}
