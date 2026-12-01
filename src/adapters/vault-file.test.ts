import { describe, expect, it, vi } from "vitest";
import { TFile, type Vault } from "obsidian";
import { VaultFile } from "./vault-file";

vi.mock("obsidian", async (importOriginal) => {
  class MockTFile {
    constructor(public path: string) {}
  }
  return {
    ...(await importOriginal<object>()),
    TFile: MockTFile,
  };
});

describe("VaultFile", () => {
  it("serializes concurrent writes in order and recovers after a write error", async () => {
    const order: string[] = [];
    const gates: (() => void)[] = [];
    let shouldFailFirst = true;
    const vault = {
      read: (file: TFile) => Promise.resolve(`content:${file.path}`),
      modify: (_file: TFile, content: string) =>
        new Promise<void>((resolve, reject) => {
          gates.push(() => {
            order.push(content);
            if (shouldFailFirst) {
              shouldFailFirst = false;
              reject(new Error("disk full"));
            } else {
              resolve();
            }
          });
        }),
      on: () => ({}),
      offref: () => {},
    } as unknown as Vault;
    vi.spyOn(console, "error").mockImplementation(() => {});

    const vaultFile = new VaultFile(vault);
    const file = new (TFile as unknown as new (path: string) => TFile)("novel.txt");

    const firstWrite = vaultFile.write(file, "first");
    const secondWrite = vaultFile.write(file, "second");
    await Promise.resolve();

    expect(gates).toHaveLength(1);
    gates.shift()!();
    await expect(firstWrite).rejects.toThrow("disk full");

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(gates).toHaveLength(1);
    gates.shift()!();
    await expect(secondWrite).resolves.toBeUndefined();
    expect(order).toEqual(["first", "second"]);
  });
});
