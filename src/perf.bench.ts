// @vitest-environment happy-dom
import { describe, test } from "vitest";
import { longNovel } from "./__fixtures__/manuscripts";
import { parseLine } from "./aozora/line";
import { lineSourceToView, lineViewToSource } from "./aozora/position";
import { GenkoEditor } from "./editor/genko-editor";
import { domMatches, readParagraph, renderParagraph } from "./editor/render";
import { estimateWidth } from "./editor/typesetting";
import { Manuscript } from "./model/manuscript";
import { toViewOffset } from "./model/position";
import { findMatches, replaceOperations } from "./model/search";
import { ManuscriptSession } from "./session/manuscript-session";
import { PluginState } from "./session/plugin-state";
import { DEFAULT_SETTINGS } from "./session/preferences";
import { FakeDataStore, FakeSaveTarget, FakeSource } from "./test/fakes";
import { FindPanel } from "./views/find-panel";

const OPTIONS = { time: 200 };

const text4700 = longNovel(4700);
const lines4700 = text4700.split("\n");
const text25000 = longNovel(25000);

const notationLines = lines4700
  .filter((line) => line.includes("《") || line.includes("［"))
  .slice(0, 1000);
const parsed1000 = notationLines.map((line) => parseLine(line));

const manuscript4700 = Manuscript.load(text4700);
const manuscript25000 = Manuscript.load(text25000);
const matches4700 = findMatches(manuscript4700, "書生");

function makeEditorEnvironment(text: string) {
  const container = document.createElement("div");
  const scrollArea = container.createDiv({ cls: "genko-desk" });
  Object.defineProperty(scrollArea, "clientWidth", { value: 900, configurable: true });
  Object.defineProperty(scrollArea, "clientHeight", { value: 700, configurable: true });
  const source = new FakeSource();
  const target = new FakeSaveTarget(source);
  const store = new FakeDataStore();
  const state = new PluginState(DEFAULT_SETTINGS);
  const session = new ManuscriptSession(
    (host) =>
      new GenkoEditor(scrollArea, host, {
        estimate: (paragraph, height) => estimateWidth(paragraph, height || 700, 20),
      }),
    { source, target, store, state },
  );
  session.applySettings(DEFAULT_SETTINGS);
  session.editor.load(text, Math.floor(text.length / 2));
  const search = new FindPanel(container, session);
  search.open(true);
  return { container, scrollArea, session, editor: session.editor, search };
}

const environment4700 = makeEditorEnvironment(text4700);
const environment25000 = makeEditorEnvironment(text25000);

const renderHost = document.createElement("div");
const paragraphs200 = manuscript4700.paragraphs.slice(0, 200);
const divs200 = paragraphs200.map((paragraph) => renderParagraph(paragraph, renderHost));

function runPanelSearch(panel: FindPanel, query: string): void {
  const internal = panel as unknown as {
    input: HTMLInputElement;
    search(shouldReveal: boolean): void;
  };
  internal.input.value = query;
  internal.search(false);
}

describe("1. Search & Replace", () => {
  test("FindPanel search: JP hit (~660 hits, 4700 paras / 150k chars)", async ({ bench }) => {
    await bench("FindPanel JP hit (4700 paras)", () => {
      runPanelSearch(environment4700.search, "書生");
    }).run(OPTIONS);
  });

  test("FindPanel search: JP miss (0 hits, 4700 paras / 150k chars)", async ({ bench }) => {
    await bench("FindPanel JP miss (4700 paras)", () => {
      runPanelSearch(environment4700.search, "存在しない検索語");
    }).run(OPTIONS);
  });

  test("FindPanel search: JP hit (~3500 hits, 25000 paras / 800k chars)", async ({ bench }) => {
    await bench("FindPanel JP hit (25000 paras)", () => {
      runPanelSearch(environment25000.search, "書生");
    }).run(OPTIONS);
  });

  test("Pure findMatches: ASCII case-insensitive (150k chars)", async ({ bench }) => {
    await bench("findMatches ASCII (4700 paras)", () => {
      findMatches(manuscript4700, "chapter");
    }).run(OPTIONS);
  });

  test("Replace All (~660 replacements on 4700 paras)", async ({ bench }) => {
    await bench("replaceOperations + Manuscript.apply + undo (~660 hits)", () => {
      const operations = replaceOperations(manuscript4700, matches4700, "学生");
      const transaction = manuscript4700.apply({ operations, origin: "command" });
      manuscript4700.apply({ operations: transaction.inverse, origin: "undo" });
    }).run(OPTIONS);
  });
});

describe("2. Aozora Parser & Initial Load", () => {
  test("Initial manuscript load (4700 lines / 150k chars)", async ({ bench }) => {
    await bench("Manuscript.load (4700 paras)", () => {
      Manuscript.load(text4700);
    }).run(OPTIONS);
  });

  test("Parse 1000 notation-bearing lines", async ({ bench }) => {
    await bench("parseLine x1000", () => {
      for (let i = 0; i < notationLines.length; i++) parseLine(notationLines[i]);
    }).run(OPTIONS);
  });

  test("Offset mapping source<->view (1000 notation lines)", async ({ bench }) => {
    await bench("lineSourceToView + lineViewToSource x1000", () => {
      for (let i = 0; i < parsed1000.length; i++) {
        const line = parsed1000[i];
        const middle = line.source.length >> 1;
        const viewOffset = lineSourceToView(line, middle);
        lineViewToSource(line, viewOffset);
      }
    }).run(OPTIONS);
  });
});

describe("3. Model, Outline & Viewport", () => {
  const middleParagraphId = manuscript25000.paragraphs[12500].id;

  test("Outline heading extraction (4700 paras)", async ({ bench }) => {
    await bench("Manuscript.headings (4700 paras)", () => {
      manuscript4700.headings();
    }).run(OPTIONS);
  });

  test("Single edit + queries in middle of 25000 paras (800k chars)", async ({ bench }) => {
    await bench("Manuscript.apply + totalViewLength + toViewOffset + undo", () => {
      const transaction = manuscript25000.apply({
        operations: [{ type: "replaceText", id: middleParagraphId, from: 1, to: 1, insert: "あ" }],
        origin: "input",
      });
      manuscript25000.totalViewLength();
      toViewOffset(manuscript25000, { id: middleParagraphId, sourceOffset: 2, association: 1 });
      manuscript25000.apply({ operations: transaction.inverse, origin: "undo" });
    }).run(OPTIONS);
  });

  test("Split + queries in middle of 25000 paras (800k chars)", async ({ bench }) => {
    const manuscript = Manuscript.load(text25000);
    const id = manuscript.paragraphs[12500].id;
    await bench("Manuscript split + totalViewLength + toViewOffset + undo", () => {
      const newId = manuscript.allocateId();
      const transaction = manuscript.apply({
        operations: [{ type: "split", id, at: 1, newId }],
        origin: "input",
      });
      manuscript.totalViewLength();
      toViewOffset(manuscript, { id: newId, sourceOffset: 0, association: 1 });
      manuscript.apply({ operations: transaction.inverse, origin: "undo" });
    }).run(OPTIONS);
  });

  let step = 0;
  test("Virtual scroll step (25000 paras / 800k chars)", async ({ bench }) => {
    await bench("Viewport.didScroll (25000 paras)", () => {
      step = (step + 120) % 5000;
      environment25000.scrollArea.scrollLeft = step;
      environment25000.editor.viewport.didScroll();
    }).run(OPTIONS);
  });
});

describe("4. Render & Read-back Hot Path", () => {
  test("Render 200 paragraphs to DOM", async ({ bench }) => {
    await bench("renderParagraph x200", () => {
      for (let i = 0; i < paragraphs200.length; i++) renderParagraph(paragraphs200[i], renderHost);
    }).run(OPTIONS);
  });

  test("Read-back 200 paragraphs from DOM", async ({ bench }) => {
    await bench("readParagraph x200", () => {
      for (let i = 0; i < divs200.length; i++) readParagraph(divs200[i]);
    }).run(OPTIONS);
  });

  test("domMatches check on 200 rendered paragraphs", async ({ bench }) => {
    await bench("domMatches x200", () => {
      for (let i = 0; i < paragraphs200.length; i++) domMatches(divs200[i], paragraphs200[i]);
    }).run(OPTIONS);
  });

  test("Full Editor single-char edit + undo (middle of 25000 paras)", async ({ bench }) => {
    const editEnvironment = makeEditorEnvironment(text25000);
    const middleId = editEnvironment.editor.manuscript.paragraphs[12500].id;
    await bench("GenkoEditor.run + undo (25000 paras)", () => {
      editEnvironment.editor.run(
        [{ type: "replaceText", id: middleId, from: 1, to: 1, insert: "あ" }],
        "input",
      );
      editEnvironment.editor.undo();
    }).run(OPTIONS);
  });

  test("Full Editor paragraph split + undo (middle of 25000 paras)", async ({ bench }) => {
    const { editor } = makeEditorEnvironment(text25000);
    const id = editor.manuscript.paragraphs[12500].id;
    await bench("GenkoEditor.run split + undo (25000 paras)", () => {
      const newId = editor.manuscript.allocateId();
      editor.run([{ type: "split", id, at: 1, newId }], "input");
      editor.undo();
    }).run(OPTIONS);
  });

  test("Active Session edit + commit + undo on open 25000-para file", async ({ bench }) => {
    const sessionEnvironment = makeEditorEnvironment(text25000);
    const file = { path: "novel.txt" };
    const source = new FakeSource();
    const target = new FakeSaveTarget(source);
    const store = new FakeDataStore();
    const state = new PluginState(DEFAULT_SETTINGS);
    source.disk.set(file.path, text25000);
    const session = new ManuscriptSession(
      (host) =>
        new GenkoEditor(sessionEnvironment.scrollArea, host, {
          estimate: (paragraph, height) => estimateWidth(paragraph, height || 700, 20),
        }),
      { source, target, store, state },
    );
    await session.open(file);
    session.editor.jumpToParagraph(12500);
    const middleId = session.editor.manuscript.paragraphs[12500].id;
    await bench("ManuscriptSession edit + commit + undo (25000 paras)", () => {
      session.editor.run(
        [{ type: "replaceText", id: middleId, from: 1, to: 1, insert: "あ" }],
        "command",
      );
      session.editor.undo();
    }).run(OPTIONS);
  });
});
