import type { GenkoSettings } from "./preferences";

export interface ManuscriptReference {
  readonly path: string;
}

export interface ManuscriptSource {
  read(file: ManuscriptReference): Promise<string>;
  onModified(listener: (file: ManuscriptReference) => void): () => void;
  onDeleted(listener: (file: ManuscriptReference) => void): () => void;
}

export interface SaveTarget {
  write(file: ManuscriptReference, content: string): Promise<void>;
}

export interface PluginDataStore {
  readonly settings: GenkoSettings;
  saveSettings(settings: GenkoSettings): Promise<void>;
  getCaret(path: string): number | undefined;
  setCaret(path: string, offset: number): Promise<void>;
  deleteCaret(path: string): Promise<void>;
  renameCaret(oldPath: string, newPath: string): Promise<void>;
}
