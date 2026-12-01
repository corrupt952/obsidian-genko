import { ItemView, type WorkspaceLeaf } from "obsidian";
import { VIEW_TYPE_OUTLINE } from "../identifiers";
import type { ModelHeading } from "../model/manuscript";
import type { PluginState } from "../session/plugin-state";
import type { ManuscriptSession } from "../session/manuscript-session";

export class OutlinePanel extends ItemView {
  private renderedSession: ManuscriptSession | null | undefined = undefined;
  private renderedHeadings: readonly ModelHeading[] = [];

  constructor(
    leaf: WorkspaceLeaf,
    private readonly state: PluginState,
    private readonly reveal: (session: ManuscriptSession) => void,
  ) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_OUTLINE;
  }
  getDisplayText(): string {
    return "Outline";
  }
  getIcon(): string {
    return "list-tree";
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("genko-outline");
    this.renderedSession = undefined;
    this.renderedHeadings = [];
    this.register(
      this.state.subscribe((event) => {
        if (event === "current" || event === "headings") this.render();
      }),
    );
    this.render();
  }

  async onClose(): Promise<void> {
    this.renderedSession = undefined;
    this.renderedHeadings = [];
  }

  private render(): void {
    const session = this.state.current;
    const headings = session?.headings() ?? [];
    if (session === this.renderedSession && sameHeadings(this.renderedHeadings, headings)) return;
    this.renderedSession = session;
    this.renderedHeadings = headings;
    this.contentEl.empty();
    if (!session || headings.length === 0) {
      this.contentEl.createDiv({
        cls: "genko-outline-none",
        text: "This manuscript has no headings",
      });
      return;
    }
    const list = this.contentEl.createEl("ul", { cls: "genko-outline-rows" });
    for (const { id, level, text } of headings) {
      const row = list.createEl("li", { cls: ["genko-outline-row", `genko-outline-${level}`] });
      row.setText(text);
      row.addEventListener("click", () => {
        session.jumpTo(id);
        this.reveal(session);
      });
    }
  }
}

function sameHeadings(a: readonly ModelHeading[], b: readonly ModelHeading[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].id !== b[i].id || a[i].level !== b[i].level || a[i].text !== b[i].text) return false;
  }
  return true;
}
