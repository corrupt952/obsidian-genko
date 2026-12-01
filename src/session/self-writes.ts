export type Version = readonly string[];

export class SelfWrites {
  private versions: Version[] = [];

  record(version: Version): void {
    this.versions.push(version);
  }

  match(content: string): boolean {
    for (let k = this.versions.length - 1; k >= 0; k--) {
      if (this.versions[k].includes(content)) {
        this.versions.splice(0, k);
        return true;
      }
    }
    return false;
  }

  clear(): void {
    this.versions = [];
  }
}
