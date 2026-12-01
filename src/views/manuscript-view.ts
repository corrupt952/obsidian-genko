import {
  FileView,
  Menu,
  Platform,
  Scope,
  TFile,
  type ViewStateResult,
  type WorkspaceLeaf,
} from "obsidian";
import { GenkoEditor } from "../editor/genko-editor";
import { estimateWidth } from "../editor/typesetting";
import { MANUSCRIPT_EXTENSION, VIEW_TYPE_VERTICAL, isManuscript } from "../identifiers";
import { NOTATION_MENU, type CommandView } from "../commands";
import { ManuscriptSession, type SessionPorts } from "../session/manuscript-session";
import { FindPanel } from "./find-panel";

export interface ManuscriptViewDependencies {
  ports: SessionPorts;
  runCommand(id: string, view: CommandView): void;
  openOutline(): void;
}

export class ManuscriptView extends FileView implements CommandView {
  private currentSession: ManuscriptSession | null = null;
  private search: FindPanel | null = null;
  private isCaretRevealPending = false;
  private unsubscribeState: (() => void) | null = null;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly dependencies: ManuscriptViewDependencies,
  ) {
    super(leaf);
    this.allowNoFile = true;
    this.scope = new Scope(this.app.scope);
    this.scope.register([], "Escape", (event) => (event.isComposing ? undefined : this.escape()));
  }

  get session(): ManuscriptSession {
    return this.currentSession!;
  }

  getViewType(): string {
    return VIEW_TYPE_VERTICAL;
  }
  getDisplayText(): string {
    return this.file?.basename ?? "Manuscript";
  }
  getIcon(): string {
    return "scroll-text";
  }

  canAcceptExtension(extension: string): boolean {
    return extension === MANUSCRIPT_EXTENSION;
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const viewState = { ...((state ?? {}) as Record<string, unknown>) };
    if (typeof viewState.file !== "string" && !this.file) {
      const fallback = this.findInitialFile();
      if (fallback) viewState.file = fallback.path;
    }
    await super.setState(viewState, result);
  }

  async onLoadFile(file: TFile): Promise<void> {
    const session = this.currentSession;
    if (!session) return;
    this.isCaretRevealPending = false;
    if (!(await session.open(file))) return;
    if (this.isActive()) this.revealCaret();
    else this.isCaretRevealPending = true;
  }

  async onUnloadFile(_file: TFile): Promise<void> {
    const saving = this.currentSession?.save();
    if (saving) await saving;
    this.currentSession?.unload();
  }

  private findInitialFile(): TFile | null {
    const active = this.app.workspace.getActiveFile();
    if (active && isManuscript(active)) return active;
    for (const path of this.app.workspace.getLastOpenFiles()) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (file instanceof TFile && isManuscript(file)) return file;
    }
    return null;
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("genko-view");
    const scrollArea = this.contentEl.createDiv({ cls: "genko-desk" });

    const { state } = this.dependencies.ports;
    const session = new ManuscriptSession(
      (host) =>
        new GenkoEditor(
          scrollArea,
          host,
          {
            estimate: (paragraph, height) => {
              const { typesetting, headings } = state.settings;
              return estimateWidth(paragraph, height, typesetting.fontSize, headings);
            },
          },
          Platform.isMacOS,
        ),
      this.dependencies.ports,
    );
    this.currentSession = session;
    const editor = session.editor;
    this.search = new FindPanel(this.contentEl, session);
    session.applySettings(state.settings);
    this.unsubscribeState = state.subscribe((event) => {
      if (event === "settings") session.applySettings(state.settings);
    });

    this.addAction("list-tree", "Open outline", () => this.dependencies.openOutline());

    this.registerDomEvent(editor.element, "contextmenu", (event) => this.openNotationMenu(event));
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (active) => {
        if (active === this.leaf) this.broughtToFront();
      }),
    );

    if (this.file && session.currentFile !== this.file) await this.onLoadFile(this.file);
  }

  async onClose(): Promise<void> {
    const session = this.currentSession;
    const saving = session?.save();
    if (saving) await saving;
    this.unsubscribeState?.();
    this.unsubscribeState = null;
    session?.dispose();
    this.search?.destroy();
    this.search = null;
    session?.editor.destroy();
    this.currentSession = null;
  }

  saveBeforeQuit(): Promise<void> | null {
    return this.currentSession?.save() ?? null;
  }

  openSearch(shouldShowReplace: boolean): void {
    this.search?.open(shouldShowReplace);
  }

  broughtToFront(): void {
    const session = this.currentSession;
    if (!session) return;
    if (this.isCaretRevealPending) {
      this.isCaretRevealPending = false;
      this.revealCaret();
    }
    session.activated();
  }

  private escape(): false {
    if (this.search?.isOpen) this.search.close();
    else this.currentSession?.editor.collapseToHead();
    return false;
  }

  private isActive(): boolean {
    return this.app.workspace.getActiveViewOfType(ManuscriptView) === this;
  }

  private revealCaret(offset?: number): void {
    const session = this.currentSession;
    if (!session) return;
    const editor = session.editor;
    editor.element.focus({ preventScroll: true });
    editor.setCaretSourceOffset(offset ?? editor.caretSourceOffset());
  }

  private openNotationMenu(event: MouseEvent): void {
    event.preventDefault();
    const menu = new Menu();
    for (const item of NOTATION_MENU) {
      if (item === "separator") menu.addSeparator();
      else {
        menu.addItem((menuItem) =>
          menuItem
            .setTitle(item.title)
            .setIcon(item.icon)
            .onClick(() => this.dependencies.runCommand(item.id, this)),
        );
      }
    }
    menu.showAtMouseEvent(event);
  }
}
