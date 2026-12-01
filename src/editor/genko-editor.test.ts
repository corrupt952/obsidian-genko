// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from "vitest";
import { GenkoEditor } from "./genko-editor";
import { readParagraph, PARAGRAPH_CLASS, paragraphIdOf } from "./render";
import { viewToDomPoint } from "./dom-position";
import { paragraphSourceToView } from "../model/position";
import { annotate, setHeading } from "../model/edits";

function setup(text: string) {
  document.body.innerHTML = "";
  const scrollArea = document.body.createDiv();
  let persisted = text;
  const editor = new GenkoEditor(
    scrollArea,
    {
      persist: (change) => {
        persisted = persisted.slice(0, change.from) + change.insert + persisted.slice(change.to);
      },
    },
    { estimate: () => 20 },
  );
  editor.load(text);
  editor.element.focus();
  return { editor, persisted: () => persisted };
}

function caret(
  editor: GenkoEditor,
  index: number,
  view: number,
  headIndex = index,
  headView = view,
) {
  const point = (i: number, viewOffset: number) => {
    const paragraph = editor.manuscript.paragraphs[i];
    editor.viewport.setPinned([paragraph.id]);
    editor.viewport.sync();
    return viewToDomPoint(editor.viewport.divOf(paragraph.id)!, viewOffset);
  };
  const anchorPoint = point(index, view);
  const headPoint = point(headIndex, headView);
  document
    .getSelection()!
    .setBaseAndExtent(anchorPoint.node, anchorPoint.offset, headPoint.node, headPoint.offset);
  document.dispatchEvent(new Event("selectionchange"));
}

function type(editor: GenkoEditor, text: string) {
  const domSelection = document.getSelection()!;
  const node = domSelection.focusNode!;
  if (node.nodeType === Node.TEXT_NODE) {
    const textNode = node as Text;
    textNode.insertData(domSelection.focusOffset, text);
    domSelection.collapse(textNode, domSelection.focusOffset + text.length);
  } else {
    const textNode = document.createTextNode(text);
    const reference = node.childNodes[domSelection.focusOffset] ?? null;
    if (reference && (reference as HTMLElement).tagName === "BR") reference.remove();
    node.insertBefore(textNode, node.childNodes[domSelection.focusOffset] ?? null);
    domSelection.collapse(textNode, text.length);
  }
  editor.element.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: text }));
}

function compositionEnd(data: string): CompositionEvent {
  const event = new CompositionEvent("compositionend");
  Object.defineProperty(event, "data", { value: data });
  return event;
}

function beforeInput(editor: GenkoEditor, inputType: string, data?: string): boolean {
  const event = new InputEvent("beforeinput", { inputType, data, cancelable: true });
  if (data !== undefined && inputType.startsWith("insertFrom")) {
    Object.defineProperty(event, "dataTransfer", { value: { getData: () => data } });
  }
  return editor.element.dispatchEvent(event);
}

function check(editor: GenkoEditor, persisted: () => string) {
  editor.commit();
  expect(persisted()).toBe(editor.manuscript.serialize());
  for (const div of Array.from(
    editor.element.querySelectorAll<HTMLElement>(`.${PARAGRAPH_CLASS}`),
  )) {
    const paragraph = editor.manuscript.paragraphById(paragraphIdOf(div)!);
    expect(paragraph).toBeDefined();
    expect(readParagraph(div)).toBe(
      paragraph!.heading ? readParagraph(div) : paragraph!.source.replace(/\|/g, "｜"),
    );
  }
  const ids = Array.from(editor.element.querySelectorAll<HTMLElement>(`.${PARAGRAPH_CLASS}`)).map(
    (element) => editor.manuscript.indexOf(paragraphIdOf(element)!),
  );
  expect([...ids].sort((a, b) => a - b)).toEqual(ids);
}

describe("GenkoEditor", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("reads back typing and persists it", () => {
    const { editor, persisted } = setup("吾輩は猫\nである");
    caret(editor, 0, 2);
    type(editor, "が");
    expect(editor.manuscript.serialize()).toBe("吾輩がは猫\nである");
    check(editor, persisted);
  });

  it("keeps IME-committed text when Enter follows (mutations delivered during composition)", async () => {
    const { editor, persisted } = setup("前\n後");
    caret(editor, 0, 1);
    editor.element.dispatchEvent(new CompositionEvent("compositionstart"));
    type(editor, "漢字");
    await new Promise((resolve) => setTimeout(resolve, 0));
    editor.element.dispatchEvent(compositionEnd("漢字"));
    expect(editor.manuscript.serialize()).toBe("前漢字\n後");
    beforeInput(editor, "insertParagraph");
    expect(editor.manuscript.serialize()).toBe("前漢字\n\n後");
    expect(editor.viewport.divOf(editor.manuscript.paragraphs[0].id)!.textContent).toBe("前漢字");
    check(editor, persisted);
  });

  it("keeps composition text when the view re-renders during the composition", () => {
    const { editor, persisted } = setup("前\n後");
    caret(editor, 0, 1);
    editor.element.dispatchEvent(new CompositionEvent("compositionstart"));
    type(editor, "変換中");
    editor.viewport.setPinned([1]);
    (editor as unknown as { withoutObserver(run: () => void): void }).withoutObserver(() =>
      editor.viewport.sync(),
    );
    editor.element.dispatchEvent(compositionEnd("変換中"));
    expect(editor.manuscript.serialize()).toBe("前変換中\n後");
    check(editor, persisted);
  });

  it("splits on Enter, joins on Backspace at a paragraph start, and undoes both", () => {
    const { editor, persisted } = setup("あいうえ\nお");
    caret(editor, 0, 2);
    expect(beforeInput(editor, "insertParagraph")).toBe(false);
    expect(editor.manuscript.serialize()).toBe("あい\nうえ\nお");
    check(editor, persisted);
    caret(editor, 2, 0);
    beforeInput(editor, "deleteContentBackward");
    expect(editor.manuscript.serialize()).toBe("あい\nうえお");
    check(editor, persisted);
    editor.undo();
    expect(editor.manuscript.serialize()).toBe("あい\nうえ\nお");
    editor.undo();
    expect(editor.manuscript.serialize()).toBe("あいうえ\nお");
    check(editor, persisted);
    editor.redo();
    editor.redo();
    expect(editor.manuscript.serialize()).toBe("あい\nうえお");
    check(editor, persisted);
  });

  it("deletes across paragraphs and pastes multiple lines", () => {
    const { editor, persisted } = setup("一二三\n四五六\n七八九");
    caret(editor, 0, 1, 2, 2);
    beforeInput(editor, "deleteContentBackward");
    expect(editor.manuscript.serialize()).toBe("一九");
    check(editor, persisted);
    caret(editor, 0, 1);
    beforeInput(editor, "insertFromPaste", "A\r\nB\nC");
    expect(editor.manuscript.serialize()).toBe("一A\nB\nC九");
    check(editor, persisted);
    editor.undo();
    expect(editor.manuscript.serialize()).toBe("一九");
    check(editor, persisted);
  });

  it("splits and joins heading lines by their body", () => {
    const { editor, persisted } = setup(
      "第一章\u3000始まり［＃「第一章\u3000始まり」は中見出し］\n本文",
    );
    caret(editor, 0, 3);
    beforeInput(editor, "insertParagraph");
    expect(editor.manuscript.serialize()).toBe(
      "第一章［＃「第一章」は中見出し］\n\u3000始まり\n本文",
    );
    check(editor, persisted);
    caret(editor, 1, 0);
    beforeInput(editor, "deleteContentBackward");
    expect(editor.manuscript.serialize()).toBe(
      "第一章\u3000始まり［＃「第一章\u3000始まり」は中見出し］\n本文",
    );
    check(editor, persisted);
  });

  it("re-renders a paragraph whose typed text completes notation", () => {
    const { editor, persisted } = setup("東京");
    caret(editor, 0, 2);
    type(editor, "《とうきょう》");
    expect(editor.manuscript.serialize()).toBe("東京《とうきょう》");
    const div = editor.viewport.divOf(editor.manuscript.paragraphs[0].id)!;
    expect(div.querySelector("ruby")?.getAttribute("data-reading")).toBe("とうきょう");
    check(editor, persisted);
  });

  it("edits before an explicit ruby outside it (the ruby mark stays with the ruby)", () => {
    const enterSetup = setup("前｜東京《とうきょう》後");
    caret(enterSetup.editor, 0, 1);
    beforeInput(enterSetup.editor, "insertParagraph");
    expect(enterSetup.editor.manuscript.serialize()).toBe("前\n｜東京《とうきょう》後");
    check(enterSetup.editor, enterSetup.persisted);
    const pasteSetup = setup("前｜東京《とうきょう》後");
    caret(pasteSetup.editor, 0, 1);
    beforeInput(pasteSetup.editor, "insertFromPaste", "X");
    expect(pasteSetup.editor.manuscript.serialize()).toBe("前X｜東京《とうきょう》後");
    check(pasteSetup.editor, pasteSetup.persisted);
    const deleteSetup = setup("前｜東京《とうきょう》\n後ろ");
    caret(deleteSetup.editor, 0, 1, 1, 1);
    beforeInput(deleteSetup.editor, "deleteContentBackward");
    expect(deleteSetup.editor.manuscript.serialize()).toBe("前ろ");
    check(deleteSetup.editor, deleteSetup.persisted);
    const lineStartSetup = setup("｜東京《とうきょう》");
    caret(lineStartSetup.editor, 0, 0);
    beforeInput(lineStartSetup.editor, "insertParagraph");
    expect(lineStartSetup.editor.manuscript.serialize()).toBe("\n｜東京《とうきょう》");
    check(lineStartSetup.editor, lineStartSetup.persisted);
  });

  it("moves a heading line down whole on Enter at its start", () => {
    const { editor, persisted } = setup("第一章［＃「第一章」は中見出し］\n本文");
    caret(editor, 0, 0);
    beforeInput(editor, "insertParagraph");
    expect(editor.manuscript.serialize()).toBe("\n第一章［＃「第一章」は中見出し］\n本文");
    expect(editor.manuscript.paragraphs[1].heading).toBe("mid");
    expect(editor.selection!.head.id).toBe(editor.manuscript.paragraphs[1].id);
    check(editor, persisted);
  });

  it("puts the caret after notation completed in the middle of a line", () => {
    const { editor, persisted } = setup("前後");
    caret(editor, 0, 1);
    type(editor, "｜漢字《かんじ");
    type(editor, "》");
    expect(editor.manuscript.serialize()).toBe("前｜漢字《かんじ》後");
    expect(editor.caretViewOffset()).toBe(3);
    check(editor, persisted);
  });

  it("puts the caret after notation completed inside a heading line", () => {
    const { editor, persisted } = setup("東京駅［＃「東京駅」は大見出し］");
    caret(editor, 0, 2);
    type(editor, "《とうきょう》");
    expect(editor.manuscript.serialize()).toBe("東京《とうきょう》駅［＃「東京駅」は大見出し］");
    expect(editor.caretViewOffset()).toBe(2);
    check(editor, persisted);
  });

  it("moves a heading line with leading spaces down whole, and undoes it", () => {
    const { editor, persisted } = setup("　序章［＃「序章」は大見出し］");
    caret(editor, 0, 0);
    beforeInput(editor, "insertParagraph");
    expect(editor.manuscript.serialize()).toBe("\n　序章［＃「序章」は大見出し］");
    editor.undo();
    expect(editor.manuscript.serialize()).toBe("　序章［＃「序章」は大見出し］");
    check(editor, persisted);
  });

  it("ignores a compositionend arriving after flush (the next file is left alone)", () => {
    const { editor } = setup("前");
    editor.setInputRules({
      fullWidthSpace: true,
      indentOnType: true,
      carryIndent: true,
      unindentBracket: true,
    });
    caret(editor, 0, 1);
    editor.element.dispatchEvent(new CompositionEvent("compositionstart"));
    type(editor, "「変");
    editor.flush();
    editor.load("　「あいう", 3);
    editor.element.dispatchEvent(compositionEnd("「変"));
    expect(editor.manuscript.serialize()).toBe("　「あいう");
  });

  it("places the caret by source offset at the document's edges", () => {
    const { editor } = setup("あ\nい\n");
    editor.setCaretSourceOffset(99);
    expect(editor.selection!.head).toMatchObject({
      id: editor.manuscript.paragraphs[2].id,
      sourceOffset: 0,
    });
    expect(editor.caretSourceOffset()).toBe(4);
    editor.setCaretSourceOffset(-5);
    expect(editor.caretSourceOffset()).toBe(0);
  });

  it("places the caret by source offset, also at paragraph starts and on empty lines", () => {
    const { editor } = setup("あ\n\n\nい");
    editor.setCaretSourceOffset(3);
    expect(editor.selection!.head).toMatchObject({
      id: editor.manuscript.paragraphs[2].id,
      sourceOffset: 0,
    });
    expect(editor.caretSourceOffset()).toBe(3);
    editor.load("あ\n\n\nい", 4);
    expect(editor.selection!.head).toMatchObject({
      id: editor.manuscript.paragraphs[3].id,
      sourceOffset: 0,
    });
    const headingSetup = setup("本文\n序章［＃「序章」は大見出し］\n本文");
    headingSetup.editor.jumpToParagraph(1);
    expect(headingSetup.editor.selection!.head).toMatchObject({
      id: headingSetup.editor.manuscript.paragraphs[1].id,
      sourceOffset: 0,
    });
  });

  it("moves to paragraph and document boundaries with the vertical-rl keys", () => {
    const { editor } = setup("一二三\n序章［＃「序章」は大見出し］\n四五六");
    const key = (keyName: string, modifiers: KeyboardEventInit = {}) =>
      editor.element.dispatchEvent(
        new KeyboardEvent("keydown", { key: keyName, cancelable: true, ...modifiers }),
      );
    caret(editor, 2, 1);
    key("ArrowUp", { metaKey: true });
    expect(editor.selection!.head).toMatchObject({
      id: editor.manuscript.paragraphs[2].id,
      sourceOffset: 0,
    });
    key("End");
    expect(editor.selection!.head).toMatchObject({
      id: editor.manuscript.paragraphs[2].id,
      sourceOffset: 3,
    });
    key("ArrowRight", { metaKey: true });
    expect(editor.caretSourceOffset()).toBe(0);
    key("End", { ctrlKey: true });
    expect(editor.caretSourceOffset()).toBe(editor.manuscript.sourceLength);
    caret(editor, 1, 1);
    key("ArrowDown", { metaKey: true, shiftKey: true });
    expect(editor.selection!.anchor).toMatchObject({
      id: editor.manuscript.paragraphs[1].id,
      sourceOffset: 1,
    });
    expect(editor.selection!.head).toMatchObject({
      id: editor.manuscript.paragraphs[1].id,
      sourceOffset: 2,
    });
  });

  it("renders only the caret's surroundings after pasting thousands of lines", () => {
    const { editor, persisted } = setup("前\n後");
    caret(editor, 0, 1);
    const lines = Array.from({ length: 3000 }, (_, i) => `行${i}`);
    beforeInput(editor, "insertFromPaste", lines.join("\n"));
    expect(editor.manuscript.length).toBe(3001);
    expect(editor.element.querySelectorAll(`.${PARAGRAPH_CLASS}`).length).toBeLessThan(200);
    expect(editor.viewport.divOf(editor.selection!.head.id)).not.toBeNull();
    check(editor, persisted);
    editor.selectAll();
    beforeInput(editor, "deleteContentBackward");
    expect(editor.manuscript.length).toBe(1);
    editor.undo();
    expect(editor.manuscript.length).toBe(3001);
    expect(editor.element.querySelectorAll(`.${PARAGRAPH_CLASS}`).length).toBeLessThan(200);
    check(editor, persisted);
  });

  it("shows a notation as its source while the caret is inside it", () => {
    const { editor, persisted } = setup("前｜東京《とうきょう》後");
    const div = () => editor.viewport.divOf(editor.manuscript.paragraphs[0].id)!;
    const reveal = () => div().querySelector(".genko-reveal")?.textContent ?? null;
    caret(editor, 0, 3);
    expect(reveal()).toBeNull();
    caret(editor, 0, 2);
    expect(reveal()).toBe("｜東京《とうきょう》");
    expect(editor.selection!.head.sourceOffset).toBe(10);
    caret(editor, 0, 0);
    expect(reveal()).toBeNull();
    caret(editor, 0, 2);
    expect(reveal()).toBe("｜東京《とうきょう》");
    expect(editor.selection!.head.sourceOffset).toBe(3);
    const domSelection = document.getSelection()!;
    expect(domSelection.focusNode!.textContent).toBe("｜東京《とうきょう》");
    expect(domSelection.focusOffset).toBe(2);
    domSelection.collapse(domSelection.focusNode!, 9);
    document.dispatchEvent(new Event("selectionchange"));
    type(editor, "う");
    expect(editor.manuscript.serialize()).toBe("前｜東京《とうきょうう》後");
    expect(reveal()).toBe("｜東京《とうきょうう》");
    expect(editor.selection!.head.sourceOffset).toBe(11);
    check(editor, persisted);
    caret(editor, 0, 0);
    expect(reveal()).toBeNull();
    expect(div().querySelector("ruby")?.getAttribute("data-reading")).toBe("とうきょうう");
  });

  describe("inside a revealed notation", () => {
    function revealed(text = "前｜東京《とうきょう》後", raw = 9, view = 2) {
      const environment = setup(text);
      const i = environment.editor.manuscript.paragraphs.findIndex((paragraph) =>
        paragraph.source.includes("《"),
      );
      caret(environment.editor, i, view);
      const span = environment.editor.viewport
        .divOf(environment.editor.manuscript.paragraphs[i].id)!
        .querySelector(".genko-reveal")!;
      document.getSelection()!.collapse(span.firstChild!, raw);
      document.dispatchEvent(new Event("selectionchange"));
      return { ...environment, span };
    }

    it("keeps the caret in the paragraph after an IME commit", () => {
      const { editor, persisted } = revealed();
      editor.element.dispatchEvent(new CompositionEvent("compositionstart"));
      type(editor, "う");
      editor.element.dispatchEvent(compositionEnd("う"));
      expect(editor.manuscript.serialize()).toBe("前｜東京《とうきょうう》後");
      const domSelection = document.getSelection()!;
      expect(domSelection.focusNode!.isConnected).toBe(true);
      expect(editor.selection!.head.sourceOffset).toBe(11);
      check(editor, persisted);
    });

    it("deletes source characters instead of joining paragraphs", () => {
      const backwardSetup = revealed("前\n｜東京《とうきょう》後", 1, 1);
      expect(beforeInput(backwardSetup.editor, "deleteContentBackward")).toBe(true);
      expect(backwardSetup.editor.manuscript.length).toBe(2);
      const forwardSetup = revealed("東京《とうきょう》\n次", 4, 1);
      expect(beforeInput(forwardSetup.editor, "deleteContentForward")).toBe(true);
      expect(forwardSetup.editor.manuscript.length).toBe(2);
    });

    it("keeps a selection inside the source revealed", () => {
      const { editor, span } = revealed();
      document.getSelection()!.setBaseAndExtent(span.firstChild!, 3, span.firstChild!, 5);
      document.dispatchEvent(new Event("selectionchange"));
      expect(
        editor.viewport.divOf(editor.manuscript.paragraphs[0].id)!.querySelector(".genko-reveal"),
      ).not.toBeNull();
      expect(editor.selectedSource()).toBe("《と");
    });

    it("maps visible ranges (search highlights) through the source", () => {
      const { editor } = revealed();
      expect(editor.domRangeAtView(0, 3, 4)!.toString()).toBe("後");
      expect(editor.domRangeAtView(0, 0, 1)!.toString()).toBe("前");
    });

    it("types the source as is (no automatic indent)", () => {
      const { editor } = revealed("｜東京《とうきょう》", 1, 1);
      editor.setInputRules({
        fullWidthSpace: true,
        indentOnType: true,
        carryIndent: true,
        unindentBracket: true,
      });
      if (beforeInput(editor, "insertText", "X")) type(editor, "X");
      expect(editor.manuscript.serialize()).toBe("｜X東京《とうきょう》");
    });
  });

  it("copies an empty paragraph as a line break that pastes as a new paragraph", () => {
    const { editor, persisted } = setup("前\n\n後");
    caret(editor, 1, 0, 2, 0);
    const data = new Map<string, string>();
    const copy = new Event("copy", { cancelable: true }) as ClipboardEvent;
    Object.defineProperty(copy, "clipboardData", {
      value: { setData: (mimeType: string, value: string) => data.set(mimeType, value) },
    });
    editor.element.dispatchEvent(copy);
    expect(data.get("text/plain")).toBe("\n");
    caret(editor, 2, 1);
    beforeInput(editor, "insertFromPaste", data.get("text/plain"));
    expect(editor.manuscript.serialize()).toBe("前\n\n後\n");
    check(editor, persisted);
  });

  it("keeps the selection while the command palette has the focus", () => {
    const { editor } = setup("前漢字後");
    caret(editor, 0, 1, 0, 3);
    const palette = document.body.createEl("input");
    palette.focus();
    palette.value = "ルビ";
    palette.select();
    document.dispatchEvent(new Event("selectionchange"));
    expect(editor.selectedSource()).toBe("漢字");
  });

  describe("ruby from the command (reading typed in place)", () => {
    const reveal = (editor: GenkoEditor) =>
      editor.viewport.divOf(editor.manuscript.paragraphs[0].id)!.querySelector(".genko-reveal")
        ?.textContent ?? null;

    it("puts the caret between the reading brackets for the reading", () => {
      const { editor, persisted } = setup("前漢字後");
      caret(editor, 0, 1, 0, 3);
      expect(editor.addRubyForReading()).toBeNull();
      expect(reveal(editor)).toBe("｜漢字《》");
      type(editor, "かんじ");
      expect(editor.manuscript.serialize()).toBe("前｜漢字《かんじ》後");
      check(editor, persisted);
      expect(annotate(editor.manuscript, editor.selection!, "ruby")).toEqual({ error: "empty" });
    });

    it("lets the reading be typed while ruby reveal is turned off", () => {
      const { editor, persisted } = setup("前漢字後");
      editor.setRevealKinds({ ruby: false, tcy: true, bouten: true });
      caret(editor, 0, 1, 0, 3);
      editor.addRubyForReading();
      expect(reveal(editor)).toBe("｜漢字《》");
      type(editor, "かんじ");
      expect(editor.manuscript.serialize()).toBe("前｜漢字《かんじ》後");
      caret(editor, 0, 0);
      expect(reveal(editor)).toBeNull();
      check(editor, persisted);
    });

    it("leaves the text as it was when the reading stays empty, with nothing to undo", () => {
      const { editor, persisted } = setup("前漢字後");
      caret(editor, 0, 0);
      type(editor, "X");
      caret(editor, 0, 2, 0, 4);
      editor.addRubyForReading();
      caret(editor, 0, 0);
      expect(editor.manuscript.serialize()).toBe("X前漢字後");
      expect(editor.selection!.head.sourceOffset).toBe(0);
      check(editor, persisted);
      editor.undo();
      expect(editor.manuscript.serialize()).toBe("前漢字後");
    });

    it("keeps the ruby when its reading was undone, so redo still fits", () => {
      const { editor, persisted } = setup("前漢字後の文章が続く");
      caret(editor, 0, 1, 0, 3);
      editor.addRubyForReading();
      type(editor, "かんじ");
      editor.undo();
      caret(editor, 0, 0);
      expect(editor.manuscript.serialize()).toBe("前｜漢字《》後の文章が続く");
      editor.redo();
      expect(editor.manuscript.serialize()).toBe("前｜漢字《かんじ》後の文章が続く");
      check(editor, persisted);
    });

    it("keeps the reading open while another app has the focus", () => {
      const { editor, persisted } = setup("前漢字後");
      caret(editor, 0, 1, 0, 3);
      editor.addRubyForReading();
      editor.element.dispatchEvent(new FocusEvent("blur"));
      expect(editor.manuscript.serialize()).toBe("前｜漢字《》後");
      type(editor, "かんじ");
      expect(editor.manuscript.serialize()).toBe("前｜漢字《かんじ》後");
      check(editor, persisted);
    });

    it("withdraws a ruby without reading when the focus leaves or the file closes", () => {
      const blurSetup = setup("前漢字後");
      caret(blurSetup.editor, 0, 1, 0, 3);
      blurSetup.editor.addRubyForReading();
      document.body.createEl("input").focus();
      expect(blurSetup.editor.manuscript.serialize()).toBe("前漢字後");
      check(blurSetup.editor, blurSetup.persisted);
      const closeSetup = setup("前漢字後");
      caret(closeSetup.editor, 0, 1, 0, 3);
      closeSetup.editor.addRubyForReading();
      closeSetup.editor.flush();
      expect(closeSetup.persisted()).toBe("前漢字後");
    });

    it("leaves the ruby on Enter inside the reading instead of splitting it", () => {
      const { editor, persisted } = setup("前漢字後");
      caret(editor, 0, 1, 0, 3);
      editor.addRubyForReading();
      type(editor, "かんじ");
      expect(beforeInput(editor, "insertParagraph")).toBe(false);
      expect(editor.manuscript.serialize()).toBe("前｜漢字《かんじ》後");
      expect(editor.selection!.head.sourceOffset).toBe(9);
      expect(reveal(editor)).toBeNull();
      check(editor, persisted);
      editor.undo();
      expect(editor.manuscript.serialize()).toBe("前｜漢字《》後");
    });
  });

  it("puts the caret between the reading brackets when a ruby is closed empty", () => {
    const { editor, persisted } = setup("前後");
    caret(editor, 0, 1);
    type(editor, "｜漢字《");
    type(editor, "》");
    expect(editor.manuscript.serialize()).toBe("前｜漢字《》後");
    expect(editor.selection!.head.sourceOffset).toBe(5);
    const div = editor.viewport.divOf(editor.manuscript.paragraphs[0].id)!;
    expect(div.querySelector(".genko-reveal")?.textContent).toBe("｜漢字《》");
    type(editor, "かんじ");
    expect(editor.manuscript.serialize()).toBe("前｜漢字《かんじ》後");
    check(editor, persisted);
    const other = setup("東京《》");
    caret(other.editor, 0, 2);
    type(other.editor, "》");
    expect(other.editor.manuscript.serialize()).toBe("東京《》》");
    expect(other.editor.selection!.head.sourceOffset).toBe(5);
  });

  it("absorbs the preceding character into tate-chu-yoko edited as source (130)", () => {
    const { editor, persisted } = setup("130［＃「30」は縦中横］");
    caret(editor, 0, 2);
    const span = editor.viewport
      .divOf(editor.manuscript.paragraphs[0].id)!
      .querySelector(".genko-reveal")!;
    expect(span.textContent).toBe("30［＃「30」は縦中横］");
    document.getSelection()!.collapse(span.firstChild!, 5);
    document.dispatchEvent(new Event("selectionchange"));
    type(editor, "1");
    caret(editor, 0, 0);
    const div = editor.viewport.divOf(editor.manuscript.paragraphs[0].id)!;
    expect(div.querySelector(".genko-tcy")?.textContent).toBe("130");
    check(editor, persisted);
  });

  it("reveals tate-chu-yoko and bouten, and only the kinds turned on", () => {
    const { editor } = setup("12［＃「12」は縦中横］月の強調［＃「強調」に傍点］");
    const reveal = () =>
      editor.viewport.divOf(editor.manuscript.paragraphs[0].id)!.querySelector(".genko-reveal")
        ?.textContent ?? null;
    caret(editor, 0, 1);
    expect(reveal()).toBe("12［＃「12」は縦中横］");
    caret(editor, 0, 0);
    editor.setRevealKinds({ ruby: true, tcy: false, bouten: true });
    caret(editor, 0, 1);
    expect(reveal()).toBeNull();
    caret(editor, 0, 5);
    expect(reveal()).toBe("強調［＃「強調」に傍点］");
  });

  it("collapses the selection to its head (the end the user moved)", () => {
    const { editor } = setup("一二三四五");
    caret(editor, 0, 4, 0, 1);
    editor.collapseToHead();
    expect(editor.selection!.anchor).toEqual(editor.selection!.head);
    expect(editor.caretViewOffset()).toBe(1);
  });

  it("keeps the caret's offset in a line changed outside the editor", () => {
    const { editor } = setup("一二三四五\n次");
    caret(editor, 0, 2);
    editor.applyExternal("一二X三四五\n次");
    expect(editor.selection!.head).toMatchObject({
      id: editor.manuscript.paragraphs[0].id,
      sourceOffset: 2,
    });
  });

  it("reads back an unfinished composition when flushed (closing the view)", () => {
    const { editor, persisted } = setup("前");
    caret(editor, 0, 1);
    editor.element.dispatchEvent(new CompositionEvent("compositionstart"));
    type(editor, "変換");
    editor.flush();
    expect(persisted()).toBe("前変換");
  });

  it("survives a random mix of edits with persisted text equal to the model", () => {
    let state = 7;
    const next = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 0x100000000;
    };
    const { editor, persisted } = setup(
      "あいう\n東京《とうきょう》へ\n序章［＃「序章」は大見出し］\n\nおわり",
    );
    for (let step = 0; step < 300; step++) {
      const n = editor.manuscript.length;
      const i = Math.floor(next() * n);
      const paragraph = editor.manuscript.paragraphs[i];
      const viewOffset = Math.floor(next() * (paragraph.viewLength + 1));
      caret(editor, i, viewOffset);
      const roll = next();
      if (roll < 0.35) type(editor, ["か", "AB", "\u3000"][Math.floor(next() * 3)]);
      else if (roll < 0.5) beforeInput(editor, "insertParagraph");
      else if (roll < 0.6)
        beforeInput(editor, viewOffset === 0 ? "deleteContentBackward" : "deleteContentForward");
      else if (roll < 0.7) {
        const j = Math.floor(next() * n);
        caret(
          editor,
          Math.min(i, j),
          0,
          Math.max(i, j),
          editor.manuscript.paragraphs[Math.max(i, j)].viewLength,
        );
        beforeInput(editor, "deleteContentBackward");
      } else if (roll < 0.8) beforeInput(editor, "insertFromPaste", "貼\n付け");
      else if (roll < 0.9) editor.undo();
      else editor.redo();
      check(editor, persisted);
      for (const div of Array.from(
        editor.element.querySelectorAll<HTMLElement>(`.${PARAGRAPH_CLASS}`),
      )) {
        const renderedParagraph = editor.manuscript.paragraphById(paragraphIdOf(div)!)!;
        const view = paragraphSourceToView(renderedParagraph, renderedParagraph.source.length);
        expect((div.textContent ?? "").length).toBe(view);
      }
    }
  });
});

describe("GenkoEditor typing rules", () => {
  const ALL = {
    fullWidthSpace: true,
    indentOnType: true,
    carryIndent: true,
    unindentBracket: true,
  };

  function typeWithRules(editor: GenkoEditor, text: string) {
    if (beforeInput(editor, "insertText", text)) type(editor, text);
  }

  it("indents the first character, skips the indent for an opening bracket, converts spaces", () => {
    const { editor, persisted } = setup("\n\n");
    editor.setInputRules(ALL);
    caret(editor, 0, 0);
    typeWithRules(editor, "あ");
    typeWithRules(editor, " ");
    expect(editor.manuscript.paragraphs[0].source).toBe("\u3000あ\u3000");
    caret(editor, 1, 0);
    typeWithRules(editor, "「");
    expect(editor.manuscript.paragraphs[1].source).toBe("「");
    check(editor, persisted);
  });

  it("removes one leading space when an opening bracket follows only spaces", () => {
    const { editor, persisted } = setup("\u3000\u3000");
    editor.setInputRules(ALL);
    caret(editor, 0, 2);
    typeWithRules(editor, "（");
    expect(editor.manuscript.serialize()).toBe("\u3000（");
    check(editor, persisted);
  });

  it("starts a paragraph made by Enter with the previous paragraph's indent", () => {
    const { editor, persisted } = setup("\u3000\u3000本文");
    editor.setInputRules(ALL);
    caret(editor, 0, 4);
    beforeInput(editor, "insertParagraph");
    expect(editor.manuscript.serialize()).toBe("\u3000\u3000本文\n\u3000\u3000");
    typeWithRules(editor, "次");
    expect(editor.manuscript.serialize()).toBe("\u3000\u3000本文\n\u3000\u3000次");
    check(editor, persisted);
  });

  it("keeps the indent from growing when Enter is pressed repeatedly", () => {
    const { editor, persisted } = setup("　本文");
    editor.setInputRules(ALL);
    caret(editor, 0, 0);
    for (let k = 0; k < 3; k++) beforeInput(editor, "insertParagraph");
    expect(editor.manuscript.serialize()).toBe("\n\n\n　本文");
    check(editor, persisted);
    const second = setup("　　本文");
    second.editor.setInputRules(ALL);
    caret(second.editor, 0, 1);
    for (let k = 0; k < 3; k++) beforeInput(second.editor, "insertParagraph");
    expect(second.editor.manuscript.serialize()).toBe("　\n　\n　\n　　本文");
    check(second.editor, second.persisted);
    const third = setup("　一");
    third.editor.setInputRules(ALL);
    caret(third.editor, 0, 2);
    for (const character of ["二", "三", "四"]) {
      beforeInput(third.editor, "insertParagraph");
      typeWithRules(third.editor, character);
    }
    expect(third.editor.manuscript.serialize()).toBe("　一\n　二\n　三\n　四");
    check(third.editor, third.persisted);
  });

  it("undoes typing after an indented Enter separately from the Enter", () => {
    const { editor, persisted } = setup("　本文");
    editor.setInputRules(ALL);
    caret(editor, 0, 3);
    beforeInput(editor, "insertParagraph");
    typeWithRules(editor, "次");
    expect(editor.manuscript.serialize()).toBe("　本文\n　次");
    editor.undo();
    expect(editor.manuscript.serialize()).toBe("　本文\n　");
    editor.undo();
    expect(editor.manuscript.serialize()).toBe("　本文");
    check(editor, persisted);
  });

  it("indents before an IME composition at a paragraph start and de-indents a bracket commit", () => {
    const { editor, persisted } = setup("\n");
    editor.setInputRules(ALL);
    caret(editor, 0, 0);
    editor.element.dispatchEvent(new CompositionEvent("compositionstart"));
    type(editor, "漢字");
    editor.element.dispatchEvent(compositionEnd("漢字"));
    expect(editor.manuscript.paragraphs[0].source).toBe("\u3000漢字");
    caret(editor, 1, 0);
    editor.element.dispatchEvent(new CompositionEvent("compositionstart"));
    type(editor, "「会話」");
    editor.element.dispatchEvent(compositionEnd("「会話」"));
    expect(editor.manuscript.paragraphs[1].source).toBe("「会話」");
    check(editor, persisted);
  });

  it("leaves typing alone with the rules off", () => {
    const { editor, persisted } = setup("");
    caret(editor, 0, 0);
    typeWithRules(editor, "a ");
    expect(editor.manuscript.serialize()).toBe("a ");
    check(editor, persisted);
  });
});

describe("GenkoEditor selections across paragraphs", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("records with an edit the selection from before that edit, not an earlier input's", () => {
    const { editor, persisted } = setup("あいう\nかきく");
    caret(editor, 1, 3);
    beforeInput(editor, "insertFromPaste", "X\nY");
    caret(editor, 2, 1);
    expect(beforeInput(editor, "deleteContentForward")).toBe(false);
    editor.undo();
    caret(editor, 0, 1);
    beforeInput(editor, "insertText", "Z");
    type(editor, "Z");
    editor.undo();
    expect(editor.manuscript.serialize()).toBe("あいう\nかきく");
    expect(editor.selection!.head).toEqual({
      id: editor.manuscript.paragraphs[0].id,
      sourceOffset: 1,
      association: 1,
    });
    beforeInput(editor, "insertParagraph");
    expect(editor.manuscript.serialize()).toBe("あ\nいう\nかきく");
    check(editor, persisted);
  });

  for (const [name, act, after] of [
    ["Enter", (target: GenkoEditor) => beforeInput(target, "insertParagraph"), "あい\nけこ"],
    [
      "a paste",
      (target: GenkoEditor) => beforeInput(target, "insertFromPaste", "X\nY"),
      "あいX\nYけこ",
    ],
  ] as const) {
    it(`keeps the selection valid when ${name} over a selection is undone`, () => {
      const text = "あいうえおかきくけこ";
      const { editor, persisted } = setup(text);
      caret(editor, 0, 2, 0, 8);
      act(editor);
      expect(editor.manuscript.serialize()).toBe(after);
      editor.undo();
      const head = editor.selection!.head;
      expect(head.sourceOffset).toBeLessThanOrEqual(
        editor.manuscript.paragraphById(head.id)!.source.length,
      );
      beforeInput(editor, "insertFromPaste", "Z");
      expect(editor.manuscript.serialize()).toBe("あいZけこ");
      check(editor, persisted);
      editor.undo();
      editor.undo();
      expect(editor.manuscript.serialize()).toBe(text);
      expect(editor.selectedSource()).toBe("うえおかきく");
      check(editor, persisted);
    });
  }

  it("deletes a selection reaching unrendered paragraphs when an IME composition starts", () => {
    const text = Array.from({ length: 400 }, (_, i) => `行${i}`).join("\n");
    const { editor, persisted } = setup(text);
    caret(editor, 10, 1, 300, 1);
    expect(editor.viewport.divOf(editor.manuscript.paragraphs[150].id)).toBeNull();
    editor.element.dispatchEvent(new CompositionEvent("compositionstart"));
    type(editor, "漢");
    editor.element.dispatchEvent(compositionEnd("漢"));
    expect(editor.manuscript.length).toBe(110);
    expect(editor.manuscript.paragraphs[10].source).toBe("行漢300");
    expect(editor.manuscript.paragraphs[11].source).toBe("行301");
    check(editor, persisted);
    editor.undo();
    editor.undo();
    expect(editor.manuscript.serialize()).toBe(text);
    check(editor, persisted);
  });

  it("keeps a triple-click selection to its paragraph", () => {
    const { editor, persisted } = setup("一行目\n　　二行目［＃「二行目」は中見出し］\n三行目");
    caret(editor, 0, 0, 1, 0);
    editor.element.dispatchEvent(new MouseEvent("click", { detail: 3, bubbles: true }));
    const first = editor.manuscript.paragraphs[0];
    expect(editor.selection).toEqual({
      anchor: { id: first.id, sourceOffset: 0, association: 1 },
      head: { id: first.id, sourceOffset: 3, association: 1 },
    });
    document.dispatchEvent(new Event("selectionchange"));
    expect(editor.selection!.head.id).toBe(first.id);
    editor.run(setHeading(editor.manuscript, editor.selection!.head.id, "mid"), "command");
    expect(editor.manuscript.serialize()).toBe(
      "一行目［＃「一行目」は中見出し］\n　　二行目［＃「二行目」は中見出し］\n三行目",
    );
    check(editor, persisted);
  });

  it("leaves a dragged selection to the next paragraph's start alone", () => {
    const { editor } = setup("一行目\n二行目");
    caret(editor, 0, 1, 1, 0);
    editor.element.dispatchEvent(new MouseEvent("click", { detail: 1, bubbles: true }));
    expect(editor.selection!.head.id).toBe(editor.manuscript.paragraphs[1].id);
  });
});

describe("GenkoEditor typing right after notation", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  function caretInside(editor: GenkoEditor, selector: string, back = 0): void {
    const div = editor.viewport.divOf(editor.manuscript.paragraphs[0].id)!;
    const textNode = div.querySelector(selector)!.firstChild as Text;
    document.getSelection()!.collapse(textNode, textNode.length - back);
    document.dispatchEvent(new Event("selectionchange"));
  }

  const cases = [
    ["a ruby at the line end", "前｜漢字《かんじ》", "ruby", "前｜漢字《かんじ》X"],
    ["a ruby mid-line", "前｜漢字《かんじ》後", "ruby", "前｜漢字《かんじ》X後"],
    ["tate-chu-yoko", "前AB［＃「AB」は縦中横］後", ".genko-tcy", "前AB［＃「AB」は縦中横］X後"],
    ["bouten", "前強調［＃「強調」に傍点］後", ".genko-bouten", "前強調［＃「強調」に傍点］X後"],
  ] as const;

  for (const [name, text, selector, typed] of cases) {
    it(`types after ${name}, not into it`, () => {
      const { editor, persisted } = setup(text);
      caretInside(editor, selector);
      expect(beforeInput(editor, "insertText", "X")).toBe(false);
      expect(editor.manuscript.serialize()).toBe(typed);
      expect(editor.caretViewOffset()).toBe(4);
      check(editor, persisted);
    });

    it(`moves an IME commit after ${name} out of it`, () => {
      const { editor, persisted } = setup(text);
      caretInside(editor, selector);
      editor.element.dispatchEvent(new CompositionEvent("compositionstart"));
      type(editor, "X");
      editor.element.dispatchEvent(compositionEnd("X"));
      expect(editor.manuscript.serialize()).toBe(typed);
      expect(editor.caretViewOffset()).toBe(4);
      check(editor, persisted);
      editor.undo();
      expect(editor.manuscript.serialize()).toBe(text);
    });
  }

  it("types after notation when the caret is the point right after the element", () => {
    const { editor, persisted } = setup("前｜漢字《かんじ》");
    const div = editor.viewport.divOf(editor.manuscript.paragraphs[0].id)!;
    const ruby = div.querySelector("ruby")!;
    document.getSelection()!.collapse(div, Array.from(div.childNodes).indexOf(ruby) + 1);
    document.dispatchEvent(new Event("selectionchange"));
    expect(beforeInput(editor, "insertText", "X")).toBe(false);
    expect(editor.manuscript.serialize()).toBe("前｜漢字《かんじ》X");
    check(editor, persisted);
    const point = editor.viewport.divOf(editor.manuscript.paragraphs[0].id)!;
    const secondRuby = point.querySelector("ruby")!;
    document.getSelection()!.collapse(point, Array.from(point.childNodes).indexOf(secondRuby) + 1);
    editor.element.dispatchEvent(new CompositionEvent("compositionstart"));
    document
      .getSelection()!
      .collapse(secondRuby.firstChild!, (secondRuby.firstChild as Text).length);
    type(editor, "Y");
    editor.element.dispatchEvent(compositionEnd("Y"));
    expect(editor.manuscript.serialize()).toBe("前｜漢字《かんじ》YX");
    check(editor, persisted);
  });

  it("types after notation when the caret is the element's own end point", () => {
    const { editor, persisted } = setup("前｜漢字《かんじ》後");
    const ruby = editor.viewport.divOf(editor.manuscript.paragraphs[0].id)!.querySelector("ruby")!;
    document.getSelection()!.collapse(ruby, ruby.childNodes.length);
    document.dispatchEvent(new Event("selectionchange"));
    expect(beforeInput(editor, "insertText", "X")).toBe(false);
    expect(editor.manuscript.serialize()).toBe("前｜漢字《かんじ》X後");
    check(editor, persisted);
  });

  it("still types inside notation when the caret is not at its end", () => {
    const { editor } = setup("前｜漢字《かんじ》");
    caretInside(editor, "ruby", 1);
    expect(beforeInput(editor, "insertText", "X")).toBe(true);
  });

  it("undoes paste, Enter, IME-over-selection and bracket IME de-indent in a single step", () => {
    const pasteSetup = setup("あいうえお");
    caret(pasteSetup.editor, 0, 1, 0, 4);
    beforeInput(pasteSetup.editor, "insertFromPaste", "XY");
    expect(pasteSetup.editor.manuscript.serialize()).toBe("あXYお");
    pasteSetup.editor.undo();
    expect(pasteSetup.editor.manuscript.serialize()).toBe("あいうえお");
    expect(pasteSetup.editor.selectedSource()).toBe("いうえ");
    expect(pasteSetup.editor.history.canUndo).toBe(false);

    const enterSetup = setup("あいうえお");
    caret(enterSetup.editor, 0, 1, 0, 4);
    beforeInput(enterSetup.editor, "insertParagraph");
    expect(enterSetup.editor.manuscript.serialize()).toBe("あ\nお");
    enterSetup.editor.undo();
    expect(enterSetup.editor.manuscript.serialize()).toBe("あいうえお");
    expect(enterSetup.editor.selectedSource()).toBe("いうえ");
    expect(enterSetup.editor.history.canUndo).toBe(false);

    const bracketSetup = setup("");
    bracketSetup.editor.setInputRules({
      fullWidthSpace: true,
      indentOnType: true,
      carryIndent: true,
      unindentBracket: true,
    });
    caret(bracketSetup.editor, 0, 0);
    bracketSetup.editor.element.dispatchEvent(new CompositionEvent("compositionstart"));
    type(bracketSetup.editor, "「台詞」");
    bracketSetup.editor.element.dispatchEvent(compositionEnd("「台詞」"));
    expect(bracketSetup.editor.manuscript.serialize()).toBe("「台詞」");
    bracketSetup.editor.undo();
    expect(bracketSetup.editor.manuscript.serialize()).toBe("");
    expect(bracketSetup.editor.history.canUndo).toBe(false);
  });

  it("removes the pre-inserted indent when an IME composition is cancelled empty", () => {
    const { editor } = setup("");
    editor.setInputRules({
      fullWidthSpace: true,
      indentOnType: true,
      carryIndent: true,
      unindentBracket: true,
    });
    caret(editor, 0, 0);
    editor.element.dispatchEvent(new CompositionEvent("compositionstart"));
    expect(editor.viewport.divOf(editor.manuscript.paragraphs[0].id)!.textContent).toBe("\u3000");

    editor.element.dispatchEvent(compositionEnd(""));
    expect(editor.manuscript.serialize()).toBe("");
    expect(editor.history.canUndo).toBe(false);
  });

  it("translates vertical mouse wheel into horizontal scrollLeft movement", () => {
    const { editor } = setup("あ\nい");
    const area = editor.element.parentElement!;
    area.scrollLeft = 500;
    const event = new WheelEvent("wheel", { deltaY: 120, deltaX: 0, cancelable: true });
    area.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(area.scrollLeft).toBe(380);

    const zoom = new WheelEvent("wheel", { deltaY: 120, deltaX: 0, cancelable: true });
    Object.defineProperty(zoom, "ctrlKey", { value: true });
    area.dispatchEvent(zoom);
    expect(zoom.defaultPrevented).toBe(false);
    expect(area.scrollLeft).toBe(380);
  });

  it("navigates out of unrevealed tcy spans and off-window selections with arrow keys", () => {
    const { editor } = setup("前12［＃「12」は縦中横］後");
    editor.setRevealKinds({ ruby: true, tcy: false, bouten: true });
    editor.element.focus();
    const div = editor.viewport.divOf(editor.manuscript.paragraphs[0].id)!;
    const tcy = div.querySelector(".genko-tcy")!;
    document.getSelection()!.collapse(tcy.firstChild!, 1);
    document.dispatchEvent(new Event("selectionchange"));

    const arrow = (keyName: string) =>
      editor.element.dispatchEvent(
        new KeyboardEvent("keydown", { key: keyName, cancelable: true }),
      );
    arrow("ArrowLeft");
    expect(editor.caretViewOffset()).toBe(3);
    document.getSelection()!.collapse(tcy.firstChild!, 1);
    document.dispatchEvent(new Event("selectionchange"));
    arrow("ArrowRight");
    expect(editor.caretViewOffset()).toBe(1);
    const big = setup(Array.from({ length: 300 }, (_, i) => `行${i}`).join("\n"));
    big.editor.jumpToParagraph(150);
    big.editor.selectAll();
    big.editor.element.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true }),
    );
    expect(big.editor.caretSourceOffset()).toBe(0);
    expect(big.editor.viewport.divOf(big.editor.manuscript.paragraphs[0].id)).not.toBeNull();
  });
});
