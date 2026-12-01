import type { Plugin } from "obsidian";
import type { PluginDataStore } from "../session/ports";
import {
  readStored,
  sanitizeMaxCarets,
  toStored,
  type GenkoSettings,
} from "../session/preferences";

export class PluginData implements PluginDataStore {
  private saving: Promise<void> = Promise.resolve();

  private constructor(
    private readonly plugin: Plugin,
    private current: GenkoSettings,
    private readonly carets: Map<string, number>,
  ) {}

  static async load(plugin: Plugin): Promise<PluginData> {
    const stored = readStored(await plugin.loadData());
    return new PluginData(plugin, stored.settings, new Map(Object.entries(stored.caretSrcOffsets)));
  }

  get settings(): GenkoSettings {
    return this.current;
  }

  saveSettings(settings: GenkoSettings): Promise<void> {
    this.current = {
      ...settings,
      storage: { maxCarets: sanitizeMaxCarets(settings.storage.maxCarets) },
    };
    this.trimCarets();
    return this.save();
  }

  getCaret(path: string): number | undefined {
    const offset = this.carets.get(path);
    if (offset !== undefined) {
      this.carets.delete(path);
      this.carets.set(path, offset);
    }
    return offset;
  }

  setCaret(path: string, offset: number): Promise<void> {
    const max = sanitizeMaxCarets(this.current.storage.maxCarets);
    if (max === 0) {
      if (this.carets.size === 0) return Promise.resolve();
      this.carets.clear();
      return this.save();
    }
    this.carets.delete(path);
    this.carets.set(path, offset);
    this.trimCarets();
    return this.save();
  }

  deleteCaret(path: string): Promise<void> {
    if (!this.carets.delete(path)) return Promise.resolve();
    return this.save();
  }

  renameCaret(oldPath: string, newPath: string): Promise<void> {
    const offset = this.carets.get(oldPath);
    if (offset === undefined) return Promise.resolve();
    this.carets.delete(oldPath);
    if (sanitizeMaxCarets(this.current.storage.maxCarets) > 0) {
      this.carets.delete(newPath);
      this.carets.set(newPath, offset);
      this.trimCarets();
    }
    return this.save();
  }

  private trimCarets(): void {
    const max = sanitizeMaxCarets(this.current.storage.maxCarets);
    if (max === 0) {
      this.carets.clear();
      return;
    }
    while (this.carets.size > max) {
      const oldest = this.carets.keys().next().value;
      if (oldest === undefined) break;
      this.carets.delete(oldest);
    }
  }

  private save(): Promise<void> {
    this.saving = this.saving
      .then(() => this.plugin.saveData(toStored(this.current, Object.fromEntries(this.carets))))
      .catch(() => {});
    return this.saving;
  }
}
