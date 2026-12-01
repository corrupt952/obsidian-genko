import { describe, expect, it } from "vitest";
import type { Plugin } from "obsidian";
import { PluginData } from "./plugin-data";
import { DEFAULT_SETTINGS, type StoredData } from "../session/preferences";

function fakePlugin(initial: unknown = null) {
  let disk: unknown = initial;
  const writes: StoredData[] = [];
  const plugin = {
    loadData: () => Promise.resolve(disk),
    saveData: (data: unknown) => {
      disk = JSON.parse(JSON.stringify(data));
      writes.push(disk as StoredData);
      return Promise.resolve();
    },
  } as unknown as Plugin;
  return { plugin, writes, readDisk: () => disk as StoredData };
}

describe("PluginData caret LRU and maxCarets setting", () => {
  it("evicts the oldest caret when setCaret exceeds maxCarets and promotes accessed entries", async () => {
    const { plugin, readDisk } = fakePlugin({
      settings: { ...DEFAULT_SETTINGS, storage: { maxCarets: 3 } },
      caretSrcOffsets: {},
    });
    const store = await PluginData.load(plugin);

    await store.setCaret("a.txt", 1);
    await store.setCaret("b.txt", 2);
    await store.setCaret("c.txt", 3);
    expect(store.getCaret("a.txt")).toBe(1);

    await store.setCaret("d.txt", 4);
    expect(Object.keys(readDisk().caretSrcOffsets)).toEqual(["c.txt", "a.txt", "d.txt"]);
    expect(store.getCaret("b.txt")).toBeUndefined();
  });

  it("trims stored carets immediately when maxCarets is lowered or set to 0", async () => {
    const { plugin, readDisk } = fakePlugin({
      settings: DEFAULT_SETTINGS,
      caretSrcOffsets: { "1.txt": 10, "2.txt": 20, "3.txt": 30, "4.txt": 40 },
    });
    const store = await PluginData.load(plugin);

    await store.saveSettings({ ...DEFAULT_SETTINGS, storage: { maxCarets: 2 } });
    expect(readDisk().caretSrcOffsets).toEqual({ "3.txt": 30, "4.txt": 40 });

    await store.saveSettings({ ...DEFAULT_SETTINGS, storage: { maxCarets: 0 } });
    expect(readDisk().caretSrcOffsets).toEqual({});

    await store.setCaret("5.txt", 50);
    expect(store.getCaret("5.txt")).toBeUndefined();
    expect(readDisk().caretSrcOffsets).toEqual({});
  });

  it("skips saveData when deleting or renaming a path without a stored caret", async () => {
    const { plugin, writes } = fakePlugin({
      settings: DEFAULT_SETTINGS,
      caretSrcOffsets: { "a.txt": 12 },
    });
    const store = await PluginData.load(plugin);

    await store.deleteCaret("notes/unrelated.md");
    await store.renameCaret("notes/old.md", "notes/new.md");
    expect(writes).toHaveLength(0);

    await store.renameCaret("a.txt", "b.txt");
    expect(writes).toHaveLength(1);
    expect(writes[0].caretSrcOffsets).toEqual({ "b.txt": 12 });
  });

  it("sanitizes invalid maxCarets and trims excess carets on load", async () => {
    const { plugin } = fakePlugin({
      settings: { storage: { maxCarets: -5 } },
      caretSrcOffsets: { "a.txt": 3, "bad.txt": "nope" },
    });
    const store = await PluginData.load(plugin);
    expect(store.settings.storage.maxCarets).toBe(DEFAULT_SETTINGS.storage.maxCarets);
    expect(store.getCaret("a.txt")).toBe(3);
    expect(store.getCaret("bad.txt")).toBeUndefined();
  });
});
