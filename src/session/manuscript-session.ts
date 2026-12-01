import type { EditorHost, EditorOptions, GenkoEditor } from "../editor/genko-editor";
import type { ModelHeading } from "../model/manuscript";
import type { PaperLength } from "../model/manuscript-paper";
import { annotate, removeNotation, toggleHeading, type Notation } from "../model/edits";
import type { HeadingLevel } from "../aozora/heading";
import { perfSpan } from "../perf";
import { decode, encode, type LineEnding } from "./manuscript-codec";
import type { PluginState } from "./plugin-state";
import type { ManuscriptReference, ManuscriptSource, PluginDataStore, SaveTarget } from "./ports";
import { SelfWrites } from "./self-writes";

const OUTLINE_REFRESH_DELAY_MS = 500;

export type NotationError = "empty" | "multiple" | "notation" | "none";

export interface SessionPorts {
  source: ManuscriptSource;
  target: SaveTarget;
  store: PluginDataStore;
  state: PluginState;
}

export class ManuscriptSession {
  private file: ManuscriptReference | null = null;
  private lineEnding: LineEnding = "\n";
  private lastWritten = "";
  private isDirty = false;
  private isFlushScheduled = false;
  private writeChain: Promise<void> = Promise.resolve();
  private readonly selfWrites = new SelfWrites();
  private openSequence = 0;
  private checkSequence = 0;
  private outlineTimer: number | null = null;
  private readonly unsubscribe: (() => void)[] = [];
  private readonly listeners = new Set<(event: "file") => void>();

  readonly editor: GenkoEditor;

  constructor(
    makeEditor: (host: EditorHost) => GenkoEditor,
    private readonly ports: SessionPorts,
  ) {
    const { source, state } = ports;
    const editor = makeEditor({ persist: () => this.persist() });
    this.editor = editor;
    this.unsubscribe.push(
      editor.subscribe((event) => {
        if (event === "manuscript") {
          state.countChanged(this);
          this.scheduleOutline();
        } else if (event === "selection") state.countChanged(this);
      }),
      source.onModified((file) => {
        if (file === this.file) void this.takeChange(file);
      }),
      source.onDeleted((file) => {
        if (file === this.file) this.unload();
      }),
    );
  }

  get currentFile(): ManuscriptReference | null {
    return this.file;
  }

  subscribe(listener: (event: "file") => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: "file"): void {
    for (const listener of this.listeners) listener(event);
  }

  counts(): { count: number; selected: number | null; paper: PaperLength } | null {
    if (!this.file) return null;
    const selected = this.editor.selectionCharacterCount();
    return {
      count: this.editor.characterCount(),
      selected: selected > 0 ? selected : null,
      paper: this.editor.manuscript.paperLength(),
    };
  }

  headings(): ModelHeading[] {
    if (!this.file) return [];
    return perfSpan("outline", () => this.editor.manuscript.headings());
  }

  async open(file: ManuscriptReference): Promise<boolean> {
    const sequence = ++this.openSequence;
    this.checkSequence++;
    this.file = file;
    this.isDirty = false;
    this.selfWrites.clear();
    const content = await this.ports.source.read(file);
    if (sequence !== this.openSequence) return false;
    const { text, lineEnding } = decode(content);
    this.lineEnding = lineEnding;
    this.lastWritten = content;
    this.selfWrites.record(lineEnding === "\n" ? [text] : [content, text]);
    this.emit("file");
    this.editor.load(text, this.ports.store.getCaret(file.path) ?? 0);
    this.refreshOutline();
    return true;
  }

  save(): Promise<void> | null {
    const file = this.file;
    if (!file) return null;
    this.editor.flush();
    const diskSave = this.flushDisk();
    const caretSave = this.ports.store.setCaret(file.path, this.editor.caretSourceOffset());
    return Promise.all([diskSave, caretSave]).then(() => {});
  }

  unload(): void {
    this.file = null;
    this.isDirty = false;
    this.lastWritten = "";
    this.selfWrites.clear();
    this.openSequence++;
    this.checkSequence++;
    this.emit("file");
    this.editor.load("");
    this.refreshOutline();
  }

  dispose(): void {
    if (this.outlineTimer !== null) window.clearTimeout(this.outlineTimer);
    for (const unsubscribe of this.unsubscribe) unsubscribe();
    this.file = null;
    this.isDirty = false;
    this.lastWritten = "";
    this.selfWrites.clear();
    this.openSequence++;
    this.checkSequence++;
    this.ports.state.closed(this);
  }

  activated(): void {
    this.ports.state.activate(this);
    this.editor.commit();
    void this.flushDisk();
    if (this.file) void this.takeChange(this.file);
  }

  applySettings(settings: EditorOptions): void {
    this.editor.setOptions(settings);
  }

  addRuby(): NotationError | null {
    const error = this.editor.addRubyForReading();
    if (!error) this.editor.focus();
    return error;
  }

  annotate(kind: Exclude<Notation, "ruby">): NotationError | null {
    const selection = this.editor.selection;
    if (!selection) return null;
    const result = annotate(this.editor.manuscript, selection, kind);
    if ("error" in result) return result.error;
    this.editor.run(result.operations, "command", { anchor: result.end, head: result.end });
    this.editor.focus();
    return null;
  }

  toggleHeading(level: HeadingLevel): void {
    const head = this.editor.selection?.head;
    if (!head) return;
    this.editor.run(toggleHeading(this.editor.manuscript, head.id, level), "command");
    this.editor.focus();
  }

  removeNotation(): NotationError | null {
    const selection = this.editor.selection;
    if (!selection) return null;
    const operations = removeNotation(this.editor.manuscript, selection);
    if (operations.length === 0) return "none";
    this.editor.run(operations, "command");
    this.editor.focus();
    return null;
  }

  jumpTo(id: number): void {
    const index = this.editor.manuscript.indexOf(id);
    if (index < 0) return;
    this.editor.element.focus({ preventScroll: true });
    this.editor.jumpToParagraph(index);
  }

  private persist(): void {
    if (!this.file) return;
    this.isDirty = true;
    if (this.isFlushScheduled) return;
    this.isFlushScheduled = true;
    queueMicrotask(() => {
      this.isFlushScheduled = false;
      void this.flushDisk();
    });
  }

  private flushDisk(): Promise<void> {
    const file = this.file;
    if (!file || !this.isDirty) return this.writeChain;
    this.isDirty = false;
    const text = perfSpan("persist.serialize", () => this.editor.manuscript.serialize());
    const encoded = encode(text, this.lineEnding);
    if (encoded === this.lastWritten) return this.writeChain;
    this.lastWritten = encoded;
    this.selfWrites.record(this.lineEnding === "\n" ? [text] : [encoded, text]);
    const next = this.writeChain.then(() =>
      perfSpan("persist.vault", () => this.ports.target.write(file, encoded)),
    );
    this.writeChain = next.catch((error: unknown) => {
      console.error("genko: failed to save manuscript", error);
    });
    return this.writeChain;
  }

  private async takeChange(file: ManuscriptReference): Promise<void> {
    const sequence = ++this.checkSequence;
    const content = await this.ports.source.read(file);
    if (sequence !== this.checkSequence || this.file !== file) return;
    if (this.selfWrites.match(content)) return;
    const { text, lineEnding } = decode(content);
    this.lineEnding = lineEnding;
    this.lastWritten = content;
    this.isDirty = false;
    this.selfWrites.clear();
    this.selfWrites.record(lineEnding === "\n" ? [text] : [content, text]);
    this.editor.applyExternal(text);
    this.refreshOutline();
  }

  private scheduleOutline(): void {
    if (this.outlineTimer !== null) window.clearTimeout(this.outlineTimer);
    this.outlineTimer = window.setTimeout(() => {
      this.outlineTimer = null;
      this.ports.state.headingsChanged(this);
    }, OUTLINE_REFRESH_DELAY_MS);
  }

  private refreshOutline(): void {
    this.ports.state.countChanged(this);
    this.ports.state.headingsChanged(this);
  }
}
