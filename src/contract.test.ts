// @vitest-environment happy-dom
import { describe, it, expect } from "vitest";
import { MANUSCRIPTS } from "./__fixtures__/manuscripts";
import { Manuscript } from "./model/manuscript";
import {
  COMMAND_IDS,
  MANUSCRIPT_EXTENSION,
  PERF_COMMAND_IDS,
  VIEW_TYPE_OUTLINE,
  VIEW_TYPE_VERTICAL,
} from "./identifiers";
import { decode, encode } from "./session/manuscript-codec";
import { DEFAULT_SETTINGS, readStored, toStored, type GenkoSettings } from "./session/preferences";
import { commandTable, NOTATION_MENU } from "./commands";
import { GenkoEditor, type EditorOptions } from "./editor/genko-editor";
import { ManuscriptSession } from "./session/manuscript-session";
import { PluginState } from "./session/plugin-state";
import { FakeDataStore, FakeSaveTarget, FakeSource, fileReference } from "./test/fakes";

function roundTrip(content: string): string {
  const { text, lineEnding } = decode(content);
  return encode(Manuscript.load(text).serialize(), lineEnding);
}

describe("manuscript files", () => {
  it("are .txt", () => {
    expect(MANUSCRIPT_EXTENSION).toBe("txt");
  });

  for (const [name, make] of Object.entries(MANUSCRIPTS)) {
    it(`keep ${name} unchanged when opened and saved`, () => {
      const content = make();
      expect(roundTrip(content)).toBe(content);
      expect(roundTrip(content.replace(/\n/g, "\r\n"))).toBe(content.replace(/\n/g, "\r\n"));
    });
  }

  const cases: Record<string, string> = {
    empty: "",
    "only a newline": "\n",
    "LF with trailing newline": "一\n二\n",
    "LF without trailing newline": "一\n二",
    "CRLF with trailing newline": "一\r\n二\r\n",
    "CRLF without trailing newline": "一\r\n二",
    "CR with trailing newline": "一\r二\r",
    "CR without trailing newline": "一\r二",
    "blank lines": "\n\n一\n\n\n二\n\n",
    "spaces only": "　\n \n\t\n",
    notation: "｜書生《しょせい》と12［＃「12」は縦中横］\n第一章［＃「第一章」は中見出し］\n",
  };
  for (const [name, content] of Object.entries(cases)) {
    it(`keep ${name} unchanged when opened and saved`, () => {
      expect(roundTrip(content)).toBe(content);
    });
  }

  it("are edited in LF and saved in their own line endings", () => {
    expect(decode("一\r\n二")).toEqual({ text: "一\n二", lineEnding: "\r\n" });
    expect(decode("一\r二")).toEqual({ text: "一\n二", lineEnding: "\r" });
    expect(decode("一\n二")).toEqual({ text: "一\n二", lineEnding: "\n" });
    expect(encode("一\n二\n三", "\r\n")).toBe("一\r\n二\r\n三");
    expect(encode("一\n二\n三", "\r")).toBe("一\r二\r三");
  });
});

describe("view types", () => {
  it("are the ones restored tabs refer to", () => {
    expect(VIEW_TYPE_VERTICAL).toBe("genko-vertical-writing");
    expect(VIEW_TYPE_OUTLINE).toBe("genko-outline");
  });
});

const PRODUCTION_IDS = [
  "open-vertical-view",
  "show-outline",
  "find",
  "find-and-replace",
  "insert-ruby",
  "insert-tcy",
  "insert-bouten",
  "toggle-heading-large",
  "toggle-heading-mid",
  "toggle-heading-small",
  "remove-notation",
];

describe("command ids", () => {
  it("are the ones hotkeys refer to", () => {
    expect(new Set(Object.values(COMMAND_IDS))).toEqual(new Set(PRODUCTION_IDS));
    expect(Object.values(COMMAND_IDS)).toHaveLength(PRODUCTION_IDS.length);
  });

  it("of the perf build are the ones hotkeys refer to", () => {
    expect(new Set(Object.values(PERF_COMMAND_IDS))).toEqual(
      new Set(["perf-summary", "perf-reset"]),
    );
  });
});

describe("data.json", () => {
  it("has these settings and defaults", () => {
    expect(DEFAULT_SETTINGS).toEqual({
      typesetting: {
        fontFamily:
          '"Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", "Noto Serif CJK JP", serif',
        fontSize: 20,
        lineBreak: "strict",
        paper: "plain",
      },
      headings: {
        largeFontFamily: "",
        largeScale: 1.5,
        midFontFamily: "",
        midScale: 1.3,
        smallFontFamily: "",
        smallScale: 1.1,
      },
      inputRules: {
        fullWidthSpace: true,
        indentOnType: true,
        carryIndent: true,
        unindentBracket: true,
      },
      reveal: { ruby: true, tcy: true, bouten: true },
      storage: { maxCarets: 500 },
    });
  });

  it("is written as { settings, caretSrcOffsets }", () => {
    const stored = toStored(DEFAULT_SETTINGS, { "a.txt": 3 });
    expect(Object.keys(stored).sort()).toEqual(["caretSrcOffsets", "settings"]);
    expect(Object.keys(stored.settings).sort()).toEqual([
      "headings",
      "inputRules",
      "reveal",
      "storage",
      "typesetting",
    ]);
    expect(stored.caretSrcOffsets).toEqual({ "a.txt": 3 });
  });

  it("starts from the defaults on a new install", () => {
    expect(readStored(null)).toEqual({ settings: DEFAULT_SETTINGS, caretSrcOffsets: {} });
    expect(readStored({})).toEqual({ settings: DEFAULT_SETTINGS, caretSrcOffsets: {} });
  });

  it("is read back as written", () => {
    const settings: GenkoSettings = {
      typesetting: { ...DEFAULT_SETTINGS.typesetting, fontSize: 30, lineBreak: "loose" },
      headings: { ...DEFAULT_SETTINGS.headings, largeFontFamily: "Klee", smallScale: 1.4 },
      inputRules: { ...DEFAULT_SETTINGS.inputRules, carryIndent: false },
      reveal: { ...DEFAULT_SETTINGS.reveal, tcy: false },
      storage: { maxCarets: 250 },
    };
    const raw = JSON.parse(JSON.stringify(toStored(settings, { "a.txt": 5 }))) as unknown;
    expect(readStored(raw)).toEqual({ settings, caretSrcOffsets: { "a.txt": 5 } });
  });

  it("fills in what a group lacks with the defaults", () => {
    const raw = {
      settings: { typesetting: { fontSize: 18 }, reveal: { ruby: false } },
      caretSrcOffsets: { "b.txt": 7 },
    };
    expect(readStored(raw)).toEqual({
      settings: {
        typesetting: { ...DEFAULT_SETTINGS.typesetting, fontSize: 18 },
        headings: DEFAULT_SETTINGS.headings,
        inputRules: DEFAULT_SETTINGS.inputRules,
        reveal: { ...DEFAULT_SETTINGS.reveal, ruby: false },
        storage: DEFAULT_SETTINGS.storage,
      },
      caretSrcOffsets: { "b.txt": 7 },
    });
  });

  it("puts the defaults in place of heading values it cannot use", () => {
    const raw = {
      settings: {
        headings: {
          largeFontFamily: null,
          largeScale: "2",
          midFontFamily: "Klee",
          midScale: 0,
          smallScale: 1.6,
        },
      },
    };
    expect(readStored(raw).settings.headings).toEqual({
      ...DEFAULT_SETTINGS.headings,
      midFontFamily: "Klee",
      smallScale: 1.6,
    });
  });

  it("drops keys it does not know, at every level, and keeps the carets", () => {
    const raw = {
      settings: {
        fontSize: 18,
        lineBreak: "anywhere",
        typesetting: { fontSize: 24, color: "red" },
        theme: { dark: true },
      },
      caretSrcOffsets: { "b.txt": 7 },
      version: 3,
    };
    const expected = {
      settings: {
        ...DEFAULT_SETTINGS,
        typesetting: { ...DEFAULT_SETTINGS.typesetting, fontSize: 24 },
      },
      caretSrcOffsets: { "b.txt": 7 },
    };
    const { settings, caretSrcOffsets } = readStored(raw);
    expect({ settings, caretSrcOffsets }).toEqual(expected);
    expect(JSON.parse(JSON.stringify(toStored(settings, caretSrcOffsets)))).toEqual(expected);
  });

  it("never hands out the defaults themselves", () => {
    const { settings } = readStored(null);
    settings.typesetting.fontSize = 99;
    settings.headings.largeScale = 9;
    settings.inputRules.carryIndent = false;
    settings.reveal.ruby = false;
    settings.storage.maxCarets = 10;
    expect(DEFAULT_SETTINGS.typesetting.fontSize).toBe(20);
    expect(DEFAULT_SETTINGS.headings.largeScale).toBe(1.5);
    expect(DEFAULT_SETTINGS.inputRules.carryIndent).toBe(true);
    expect(DEFAULT_SETTINGS.reveal.ruby).toBe(true);
    expect(DEFAULT_SETTINGS.storage.maxCarets).toBe(500);
  });

  it("includes the editor's options as they are", () => {
    const options: EditorOptions = DEFAULT_SETTINGS;
    expect(options).toBe(DEFAULT_SETTINGS);
  });
});

describe("command ids registered", () => {
  it("are the ones hotkeys refer to, once each", () => {
    const ids = commandTable(false).map((command) => command.id);
    expect(ids.slice().sort()).toEqual(PRODUCTION_IDS.slice().sort());
  });

  it("of the perf build add only the two perf commands", () => {
    const ids = commandTable(true).map((command) => command.id);
    expect(ids.slice().sort()).toEqual([...PRODUCTION_IDS, "perf-summary", "perf-reset"].sort());
  });

  it("include every command of the right-click menu", () => {
    const ids = new Set(commandTable(false).map((command) => command.id));
    const menuIds = NOTATION_MENU.flatMap((item) => (item === "separator" ? [] : [item.id]));
    expect(menuIds.filter((id) => !ids.has(id))).toEqual([]);
  });
});

describe("manuscript files through the session", () => {
  async function openAndClose(content: string, edit?: (editor: GenkoEditor) => void) {
    const source = new FakeSource();
    const target = new FakeSaveTarget(source);
    const store = new FakeDataStore();
    const state = new PluginState(DEFAULT_SETTINGS);
    document.body.innerHTML = "";
    const scrollArea = document.body.createDiv();
    const session = new ManuscriptSession(
      (host) => new GenkoEditor(scrollArea, host, { estimate: () => 20 }),
      { source, target, store, state },
    );
    const file = fileReference("a.txt");
    source.disk.set(file.path, content);
    await session.open(file);
    await new Promise((resolve) => setTimeout(resolve, 0));
    edit?.(session.editor);
    await session.save();
    session.unload();
    session.dispose();
    return source.disk.get(file.path);
  }

  function typeAndDelete(editor: GenkoEditor) {
    const paragraph = editor.manuscript.paragraphs[editor.manuscript.paragraphs.length - 1];
    const at = paragraph.source.length;
    editor.run([{ type: "replaceText", id: paragraph.id, from: at, to: at, insert: "x" }], "input");
    editor.run(
      [{ type: "replaceText", id: paragraph.id, from: at, to: at + 1, insert: "" }],
      "input",
    );
  }

  const cases: Record<string, string> = {
    empty: "",
    "only a newline": "\n",
    "LF with trailing newline": "一\n二\n",
    "LF without trailing newline": "一\n二",
    "CRLF with trailing newline": "一\r\n二\r\n",
    "CRLF without trailing newline": "一\r\n二",
    "CR with trailing newline": "一\r二\r",
    "CR without trailing newline": "一\r二",
    "blank lines": "\n\n一\n\n\n二\n\n",
    "spaces only": "　\n \n\t\n",
    notation: "｜書生《しょせい》と12［＃「12」は縦中横］\n第一章［＃「第一章」は中見出し］\n",
  };
  for (const [name, make] of Object.entries(MANUSCRIPTS)) {
    cases[name] = make();
    cases[`${name} (CRLF)`] = make().replace(/\n/g, "\r\n");
  }

  for (const [name, content] of Object.entries(cases)) {
    it(`keep ${name} unchanged when opened and closed in the session`, async () => {
      expect(await openAndClose(content)).toBe(content);
    });

    it(`keep ${name} unchanged when a character is typed and deleted in the session`, async () => {
      expect(await openAndClose(content, typeAndDelete)).toBe(content);
    });
  }
});
