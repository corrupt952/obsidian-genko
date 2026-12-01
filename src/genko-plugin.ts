import { Notice, Plugin, TFile, TFolder } from "obsidian";
import {
  MANUSCRIPT_EXTENSION,
  VIEW_TYPE_OUTLINE,
  VIEW_TYPE_VERTICAL,
  isManuscript,
} from "./identifiers";
import { commandTable, type Command, type CommandPlugin, type CommandView } from "./commands";
import { PluginData } from "./adapters/plugin-data";
import { VaultFile } from "./adapters/vault-file";
import { PluginState } from "./session/plugin-state";
import type { ManuscriptSession } from "./session/manuscript-session";
import { ManuscriptView } from "./views/manuscript-view";
import { OutlinePanel } from "./views/outline-panel";
import { GenkoSettingTab } from "./views/genko-setting-tab";
import { showCharacterCount } from "./views/status-bar";

export default class GenkoPlugin extends Plugin {
  async onload(): Promise<void> {
    const store = await PluginData.load(this);
    const state = new PluginState(store.settings);
    const source = new VaultFile(this.app.vault);
    const commands = commandTable();
    const plugin: CommandPlugin = {
      openView: () => void this.activateView(),
      openOutline: () => void this.activateOutline(),
    };
    const notify = (message: string) => new Notice(message);
    const runCommand = (id: string, view: CommandView) => {
      const command = commands.find((command) => command.id === id);
      if (command?.when === "activeView") command.run(view, notify);
    };

    this.register(showCharacterCount(this.addStatusBarItem(), state));

    this.registerView(
      VIEW_TYPE_VERTICAL,
      (leaf) =>
        new ManuscriptView(leaf, {
          ports: { source, target: source, store, state },
          runCommand,
          openOutline: () => plugin.openOutline(),
        }),
    );
    this.registerView(
      VIEW_TYPE_OUTLINE,
      (leaf) => new OutlinePanel(leaf, state, (session) => this.revealSession(session)),
    );

    try {
      this.registerExtensions([MANUSCRIPT_EXTENSION], VIEW_TYPE_VERTICAL);
    } catch (error) {
      console.error("genko: could not register .txt", error);
      new Notice("Genko: another plugin already handles .txt. Open manuscripts from the file menu");
    }

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (file instanceof TFile && isManuscript(file)) {
          menu.addItem((item) =>
            item
              .setTitle("Open in vertical view")
              .setIcon("scroll-text")
              .onClick(() => void this.activateView(file)),
          );
        }
        if (file instanceof TFolder) {
          menu.addItem((item) =>
            item
              .setTitle("New manuscript")
              .setIcon("file-plus")
              .onClick(() => void this.createManuscript(file)),
          );
        }
      }),
    );

    for (const command of commands) this.addCommand(this.toObsidian(command, plugin, notify));

    this.addSettingTab(new GenkoSettingTab(this.app, this, store, state));

    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        if (leaf && !(leaf.view instanceof ManuscriptView)) state.leave();
      }),
    );

    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        if (file instanceof TFile) void store.deleteCaret(file.path);
      }),
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (file instanceof TFile) void store.renameCaret(oldPath, file.path);
      }),
    );

    this.registerEvent(
      this.app.workspace.on("quit", (tasks) => {
        const saves = this.manuscriptViews().flatMap((view) => view.saveBeforeQuit() ?? []);
        if (saves.length > 0) tasks.addPromise(Promise.all(saves));
      }),
    );
  }

  private toObsidian(command: Command, plugin: CommandPlugin, notify: (message: string) => void) {
    const { id, name } = command;
    if (command.when === "always") return { id, name, callback: () => command.run(plugin, notify) };
    return {
      id,
      name,
      checkCallback: (isChecking: boolean) => {
        const view = this.app.workspace.getActiveViewOfType(ManuscriptView);
        let isAvailable: boolean;
        if (command.when === "activeView") isAvailable = view !== null;
        else if (command.when === "noActiveView") isAvailable = view === null;
        else isAvailable = this.app.workspace.getLeavesOfType(VIEW_TYPE_VERTICAL).length > 0;
        if (!isAvailable) return false;
        if (!isChecking) {
          if (command.when === "activeView") command.run(view!, notify);
          else command.run(plugin, notify);
        }
        return true;
      },
    };
  }

  private manuscriptViews(): ManuscriptView[] {
    return this.app.workspace
      .getLeavesOfType(VIEW_TYPE_VERTICAL)
      .map((leaf) => leaf.view)
      .filter((view): view is ManuscriptView => view instanceof ManuscriptView);
  }

  private revealSession(session: ManuscriptSession): void {
    const view = this.manuscriptViews().find((view) => view.session === session);
    if (view) void this.app.workspace.revealLeaf(view.leaf);
  }

  private async activateOutline(): Promise<void> {
    await this.app.workspace.ensureSideLeaf(VIEW_TYPE_OUTLINE, "right");
  }

  private async createManuscript(folder: TFolder): Promise<void> {
    const pathFor = (name: string) => (folder.isRoot() ? name : `${folder.path}/${name}`);
    let name = `Untitled.${MANUSCRIPT_EXTENSION}`;
    for (let i = 1; this.app.vault.getAbstractFileByPath(pathFor(name)); i++) {
      name = `Untitled ${i}.${MANUSCRIPT_EXTENSION}`;
    }
    const file = await this.app.vault.create(pathFor(name), "");
    await this.activateView(file);
  }

  private async activateView(target?: TFile): Promise<void> {
    const { workspace } = this.app;
    const candidate = target ?? workspace.getActiveFile();
    const file = candidate && isManuscript(candidate) ? candidate : null;
    const [tab] = workspace.getLeavesOfType(VIEW_TYPE_VERTICAL);
    if (!tab) {
      const created = workspace.getLeaf("tab");
      const state = file ? { file: file.path } : {};
      await created.setViewState({ type: VIEW_TYPE_VERTICAL, active: true, state });
      await workspace.revealLeaf(created);
      return;
    }
    await tab.loadIfDeferred();
    if (file && tab.view instanceof ManuscriptView && tab.view.file !== file) {
      await tab.setViewState({ type: VIEW_TYPE_VERTICAL, state: { file: file.path } });
    }
    await workspace.revealLeaf(tab);
    if (tab.view instanceof ManuscriptView) tab.view.broughtToFront();
  }
}
