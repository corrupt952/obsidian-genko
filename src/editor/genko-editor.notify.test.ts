// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from "vitest";
import { GenkoEditor, type EditorEvent, type EditorOptions } from "./genko-editor";
import { DEFAULT_HEADINGS, HEADING_SHAPE } from "./typesetting";

afterEach(() => {
  document.body.innerHTML = "";
});

function setup(text = "あ\nい") {
  const scrollArea = document.body.createDiv();
  const editor = new GenkoEditor(scrollArea, { persist: () => {} }, { estimate: () => 20 });
  editor.load(text);
  return editor;
}

function record(editor: GenkoEditor): EditorEvent[] {
  const heard: EditorEvent[] = [];
  editor.subscribe((event) => heard.push(event));
  return heard;
}

function appendOperation(editor: GenkoEditor, text: string) {
  const paragraph = editor.manuscript.paragraphs[0];
  return [
    {
      type: "replaceText" as const,
      id: paragraph.id,
      from: paragraph.source.length,
      to: paragraph.source.length,
      insert: text,
    },
  ];
}

const OPTIONS: EditorOptions = {
  typesetting: { fontFamily: "serif", fontSize: 20, lineBreak: "strict", paper: "plain" },
  headings: DEFAULT_HEADINGS,
  reveal: { ruby: true, tcy: true, bouten: true },
  inputRules: {
    fullWidthSpace: false,
    indentOnType: false,
    carryIndent: false,
    unindentBracket: false,
  },
};

describe("subscribe", () => {
  it("applying one edit notifies manuscript once, on the spot", () => {
    const editor = setup();
    const heard = record(editor);

    editor.run(appendOperation(editor, "う"), "command");

    expect(heard.filter((event) => event === "manuscript")).toHaveLength(1);
  });

  it("loading a document notifies manuscript", () => {
    const editor = setup();
    const heard = record(editor);

    editor.load("か");

    expect(heard).toContain("manuscript");
  });

  it("taking in an external change notifies manuscript", () => {
    const editor = setup("あ");
    const heard = record(editor);

    editor.applyExternal("か");

    expect(heard).toContain("manuscript");
  });

  it("an external change with no difference does not notify manuscript", () => {
    const editor = setup("あ");
    const heard = record(editor);

    editor.applyExternal("あ");

    expect(heard).not.toContain("manuscript");
  });

  it("a change in rendering notifies rendered", () => {
    const editor = setup();
    const heard = record(editor);

    editor.load("か\nき\nく");

    expect(heard).toContain("rendered");
  });

  it("with two subscribers, both receive the same notifications", () => {
    const editor = setup();
    const first = record(editor);
    const second = record(editor);

    editor.run(appendOperation(editor, "う"), "command");

    expect(second).toEqual(first);
  });

  it("an earlier subscriber keeps receiving after a later one subscribes", () => {
    const editor = setup();
    const first = record(editor);
    record(editor);

    editor.load("か\nき");

    expect(first).toEqual(expect.arrayContaining(["manuscript", "rendered"]));
  });

  it("an unsubscribed subscriber is not notified", () => {
    const editor = setup();
    const heard: EditorEvent[] = [];
    const unsubscribe = editor.subscribe((event) => heard.push(event));
    unsubscribe();

    editor.run(appendOperation(editor, "う"), "command");

    expect(heard).toEqual([]);
  });
});

describe("setOptions", () => {
  it("writes font size, family and line break to CSS custom properties on the editor", () => {
    const editor = setup();

    editor.setOptions(OPTIONS);

    const style = editor.element.style;
    expect({
      size: style.getPropertyValue("--genko-font-size"),
      family: style.getPropertyValue("--genko-font-family"),
      lineBreak: style.getPropertyValue("--genko-line-break"),
    }).toEqual({ size: "20px", family: "serif", lineBreak: "strict" });
  });

  it("writes heading fonts and scales from the options, lines and indents from the constants", () => {
    const editor = setup();

    editor.setOptions({
      ...OPTIONS,
      headings: { ...DEFAULT_HEADINGS, midFontFamily: "Klee", midScale: 2.2 },
    });

    const style = editor.element.style;
    const found = (Object.keys(HEADING_SHAPE) as (keyof typeof HEADING_SHAPE)[]).map((level) => [
      style.getPropertyValue(`--genko-heading-${level}-font-family`),
      style.getPropertyValue(`--genko-heading-${level}-scale`),
      style.getPropertyValue(`--genko-heading-${level}-lines`),
      style.getPropertyValue(`--genko-heading-${level}-indent`),
    ]);
    expect(found).toEqual([
      ["serif", "1.5", "4", "3"],
      ["Klee", "2.2", "3", "5"],
      ["serif", "1.1", "2", "7"],
    ]);
  });

  it("marks the sheet with the paper of the options", () => {
    const editor = setup();
    const papers = (["manuscript", "plain"] as const).map((paper) => {
      editor.setOptions({ ...OPTIONS, typesetting: { ...OPTIONS.typesetting, paper } });
      return editor.element.dataset.paper;
    });
    expect(papers).toEqual(["manuscript", "plain"]);
  });

  it("changing options does not change the document", () => {
    const editor = setup("あ\nい");

    editor.setOptions({ ...OPTIONS, typesetting: { ...OPTIONS.typesetting, fontSize: 30 } });

    expect(editor.manuscript.serialize()).toBe("あ\nい");
  });
});
