// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { WorkspaceLeaf } from "obsidian";
import { OutlinePanel } from "./outline-panel";
import { GenkoEditor } from "../editor/genko-editor";
import { ManuscriptSession } from "../session/manuscript-session";
import { PluginState } from "../session/plugin-state";
import { DEFAULT_SETTINGS } from "../session/preferences";
import { FakeDataStore, FakeSaveTarget, FakeSource, fileReference } from "../test/fakes";

vi.mock("obsidian", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ItemView: class {
    contentEl = document.createElement("div");
    private readonly cleanups: (() => void)[] = [];
    constructor(public leaf: unknown) {}
    register(unsubscribe: () => void): void {
      this.cleanups.push(unsubscribe);
    }
  },
}));

async function makeSession(text: string, state: PluginState): Promise<ManuscriptSession> {
  const source = new FakeSource();
  const target = new FakeSaveTarget(source);
  const store = new FakeDataStore();
  const scrollArea = document.createElement("div");
  const session = new ManuscriptSession(
    (host) => new GenkoEditor(scrollArea, host, { estimate: () => 20 }),
    { source, target, store, state },
  );
  const file = fileReference("novel.txt");
  source.disk.set(file.path, text);
  await session.open(file);
  return session;
}

describe("OutlinePanel", () => {
  it("keeps existing DOM nodes when headingsChanged fires without heading changes", async () => {
    const state = new PluginState(DEFAULT_SETTINGS);
    const revealed: ManuscriptSession[] = [];
    const panel = new OutlinePanel({} as WorkspaceLeaf, state, (session) => revealed.push(session));
    await panel.onOpen();

    expect(panel.contentEl.textContent).toBe("This manuscript has no headings");

    const session = await makeSession(
      "第一章［＃「第一章」は大見出し］\n　本文です。\n第二章［＃「第二章」は中見出し］",
      state,
    );
    state.activate(session);

    const firstList = panel.contentEl.querySelector("ul");
    const firstItems = [...panel.contentEl.querySelectorAll("li")];
    expect(firstItems.map((element) => element.textContent)).toEqual(["第一章", "第二章"]);

    const bodyId = session.editor.manuscript.paragraphs[1].id;
    session.editor.run(
      [{ type: "replaceText", id: bodyId, from: 0, to: 0, insert: "あ" }],
      "input",
    );
    state.headingsChanged(session);

    expect(panel.contentEl.querySelector("ul")).toBe(firstList);
    expect([...panel.contentEl.querySelectorAll("li")][0]).toBe(firstItems[0]);

    firstItems[1].click();
    expect(revealed).toEqual([session]);
    expect(session.editor.selection?.head.id).toBe(session.editor.manuscript.paragraphs[2].id);

    const headingId = session.editor.manuscript.paragraphs[0].id;
    session.editor.run(
      [
        {
          type: "replaceText",
          id: headingId,
          from: 0,
          to: session.editor.manuscript.paragraphs[0].source.length,
          insert: "序章［＃「序章」は大見出し］",
        },
      ],
      "command",
    );
    state.headingsChanged(session);
    expect(panel.contentEl.querySelector("ul")).not.toBe(firstList);
    expect(
      [...panel.contentEl.querySelectorAll("li")].map((element) => element.textContent),
    ).toEqual(["序章", "第二章"]);

    session.dispose();
  });
});
