import type {
  ManuscriptReference,
  ManuscriptSource,
  PluginDataStore,
  SaveTarget,
} from "../session/ports";
import { DEFAULT_SETTINGS, type GenkoSettings } from "../session/preferences";

type Listener = (file: ManuscriptReference) => void;

export function fileReference(path: string): ManuscriptReference {
  return { path };
}

export class FakeSource implements ManuscriptSource {
  readonly disk = new Map<string, string>();
  readonly reads: string[] = [];
  shouldFailNext = false;
  private readonly modified = new Set<Listener>();
  private readonly deleted = new Set<Listener>();

  read(file: ManuscriptReference): Promise<string> {
    this.reads.push(file.path);
    if (this.shouldFailNext) {
      this.shouldFailNext = false;
      return Promise.reject(new Error("read failed"));
    }
    return Promise.resolve(this.disk.get(file.path) ?? "");
  }

  onModified(listener: Listener): () => void {
    this.modified.add(listener);
    return () => this.modified.delete(listener);
  }

  onDeleted(listener: Listener): () => void {
    this.deleted.add(listener);
    return () => this.deleted.delete(listener);
  }

  write(file: ManuscriptReference, content: string): void {
    this.disk.set(file.path, content);
    for (const listener of Array.from(this.modified)) listener(file);
  }

  delete(file: ManuscriptReference): void {
    this.disk.delete(file.path);
    for (const listener of Array.from(this.deleted)) listener(file);
  }
}

export class FakeSaveTarget implements SaveTarget {
  readonly writes: { path: string; content: string }[] = [];
  shouldHoldWrites = false;
  private readonly pending: (() => void)[] = [];

  constructor(private readonly source: FakeSource) {}

  write(file: ManuscriptReference, content: string): Promise<void> {
    this.writes.push({ path: file.path, content });
    if (!this.shouldHoldWrites) {
      this.source.write(file, content);
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.pending.push(() => {
        this.source.write(file, content);
        resolve();
      });
    });
  }

  releaseWrites(): void {
    for (const run of this.pending.splice(0)) run();
  }
}

export class FakeDataStore implements PluginDataStore {
  settings: GenkoSettings = { ...DEFAULT_SETTINGS };
  readonly carets = new Map<string, number>();
  readonly caretWrites: { path: string; offset: number }[] = [];
  readonly savedSettings: GenkoSettings[] = [];

  saveSettings(settings: GenkoSettings): Promise<void> {
    this.settings = settings;
    this.savedSettings.push(settings);
    return Promise.resolve();
  }

  getCaret(path: string): number | undefined {
    return this.carets.get(path);
  }

  setCaret(path: string, offset: number): Promise<void> {
    this.carets.set(path, offset);
    this.caretWrites.push({ path, offset });
    return Promise.resolve();
  }

  deleteCaret(path: string): Promise<void> {
    this.carets.delete(path);
    return Promise.resolve();
  }

  renameCaret(oldPath: string, newPath: string): Promise<void> {
    const offset = this.carets.get(oldPath);
    this.carets.delete(oldPath);
    if (offset !== undefined) this.carets.set(newPath, offset);
    return Promise.resolve();
  }
}
