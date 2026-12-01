// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from "vitest";
import { GenkoEditor } from "../editor/genko-editor";
import { ManuscriptSession } from "../session/manuscript-session";
import { PluginState } from "../session/plugin-state";
import { DEFAULT_SETTINGS } from "../session/preferences";
import { FakeDataStore, FakeSaveTarget, FakeSource, fileReference } from "../test/fakes";
import { FindPanel } from "./find-panel";

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.innerHTML = "";
});

async function setup(content = "春の海　ひねもすのたり　春の海") {
  const source = new FakeSource();
  const target = new FakeSaveTarget(source);
  const store = new FakeDataStore();
  const state = new PluginState(DEFAULT_SETTINGS);
  const container = document.body.createDiv();
  const scrollArea = container.createDiv();
  const session = new ManuscriptSession(
    (host) => new GenkoEditor(scrollArea, host, { estimate: () => 20 }),
    { source, target, store, state },
  );
  const file = fileReference("a.txt");
  source.disk.set(file.path, content);
  await session.open(file);
  const panel = new FindPanel(container, session);
  cleanups.push(() => {
    panel.destroy();
    session.dispose();
  });
  return { source, store, container, session, panel, file };
}

function typeQuery(container: HTMLElement, query: string): void {
  const input = container.querySelector<HTMLInputElement>(".genko-find-field");
  if (!input) throw new Error("no search input");
  input.value = query;
  input.dispatchEvent(new Event("input"));
}

describe("the find panel and the file in front", () => {
  it("an open find panel closes when the manuscript in front is deleted", async () => {
    const { source, panel, file } = await setup();
    panel.open(false);

    source.delete(file);

    expect(panel.isOpen).toBe(false);
  });

  it("an open find panel closes when another file is switched to", async () => {
    const { source, session, panel } = await setup();
    const b = fileReference("b.txt");
    source.disk.set(b.path, "夏");
    panel.open(false);

    await session.save();
    session.unload();
    await session.open(b);

    expect(panel.isOpen).toBe(false);
  });

  it("opens the new manuscript at its saved caret after a search and a file switch", async () => {
    const { source, store, container, session, panel } = await setup("あいう海えお海かき海");
    const b = fileReference("b.txt");
    source.disk.set(b.path, "一二三四五六七八九十一二三四五");
    store.carets.set(b.path, 5);
    panel.open(false);
    typeQuery(container, "海");

    await session.open(b);

    expect(panel.isOpen).toBe(false);
    expect(session.editor.caretSourceOffset()).toBe(5);
  });

  it("an open find panel stays open when the document is edited", async () => {
    const { session, panel } = await setup();
    panel.open(false);
    const paragraph = session.editor.manuscript.paragraphs[0];

    session.editor.run(
      [{ type: "replaceText", id: paragraph.id, from: 0, to: 0, insert: "あ" }],
      "command",
    );

    expect(panel.isOpen).toBe(true);
  });

  it("a destroyed panel does nothing when the manuscript is deleted", async () => {
    const { source, panel, file } = await setup();
    panel.open(false);
    panel.destroy();

    expect(() => source.delete(file)).not.toThrow();
  });

  it("opens with the shown text of a notation selection, not its source", async () => {
    const { container, session, panel } = await setup("前｜書生《しょせい》後と｜書生《しょせい》");
    const id = session.editor.manuscript.paragraphs[0].id;
    session.editor.selection = {
      anchor: { id, sourceOffset: 1, association: 1 },
      head: { id, sourceOffset: 10, association: 1 },
    };

    panel.open(false);

    const input = container.querySelector<HTMLInputElement>(".genko-find-field")!;
    const count = container.querySelector<HTMLElement>(".genko-find-count")!;
    expect(input.value).toBe("書生");
    expect(count.textContent).toBe("1 / 2");
  });

  it("moves to the next match after each replacement that contains the query", async () => {
    const { container, session, panel } = await setup("あいうあ");
    panel.open(true);
    typeQuery(container, "あ");
    const inputs = container.querySelectorAll<HTMLInputElement>(".genko-find-field");
    inputs[1].value = "ああ";
    const replaceButton = container.querySelector<HTMLButtonElement>(".genko-find-word")!;

    replaceButton.click();
    expect(session.editor.manuscript.serialize()).toBe("ああいうあ");

    replaceButton.click();
    expect(session.editor.manuscript.serialize()).toBe("ああいうああ");
  });
});
