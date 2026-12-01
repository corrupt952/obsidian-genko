import { TFile, type EventRef, type Vault } from "obsidian";
import type { ManuscriptReference, ManuscriptSource, SaveTarget } from "../session/ports";

export class VaultFile implements ManuscriptSource, SaveTarget {
  private writing: Promise<void> = Promise.resolve();

  constructor(private readonly vault: Vault) {}

  read(file: ManuscriptReference): Promise<string> {
    if (!(file instanceof TFile))
      return Promise.reject(new Error(`genko: not a file: ${file.path}`));
    return this.vault.read(file);
  }

  write(file: ManuscriptReference, content: string): Promise<void> {
    if (!(file instanceof TFile))
      return Promise.reject(new Error(`genko: not a file: ${file.path}`));
    const next = this.writing.then(
      () => this.vault.modify(file, content),
      () => this.vault.modify(file, content),
    );
    this.writing = next.catch((error: unknown) => {
      console.error("genko: failed to write manuscript", error);
    });
    return next;
  }

  onModified(listener: (file: ManuscriptReference) => void): () => void {
    return this.on(
      this.vault.on("modify", (file) => {
        if (file instanceof TFile) listener(file);
      }),
    );
  }

  onDeleted(listener: (file: ManuscriptReference) => void): () => void {
    return this.on(
      this.vault.on("delete", (file) => {
        if (file instanceof TFile) listener(file);
      }),
    );
  }

  private on(reference: EventRef): () => void {
    return () => this.vault.offref(reference);
  }
}
