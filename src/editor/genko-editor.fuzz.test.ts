// @vitest-environment happy-dom
import { describe, it, expect } from "vitest";
import { GenkoEditor } from "./genko-editor";
import { readParagraph, PARAGRAPH_CLASS, paragraphIdOf } from "./render";
import { viewToDomPoint } from "./dom-position";
import { annotate, type Notation } from "../model/edits";

const START = [
  "前｜漢字《かんじ》後",
  "AB［＃「AB」は縦中横］と強調［＃「強調」に傍点］",
  "　序章［＃「序章」は大見出し］",
  "",
  "東京《とうきょう》へ",
  "おわり",
].join("\n");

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

function caretInsideNotationEnd(editor: GenkoEditor, index: number): boolean {
  const div = editor.viewport.divOf(editor.manuscript.paragraphs[index].id);
  const textNode = div?.querySelector("ruby, .genko-tcy, .genko-bouten")?.firstChild as Text | null;
  if (!textNode) return false;
  document.getSelection()!.collapse(textNode, textNode.length);
  document.dispatchEvent(new Event("selectionchange"));
  return true;
}

function beforeInput(editor: GenkoEditor, inputType: string, data?: string): boolean {
  const event = new InputEvent("beforeinput", { inputType, data, cancelable: true });
  if (data !== undefined && inputType.startsWith("insertFrom")) {
    Object.defineProperty(event, "dataTransfer", { value: { getData: () => data } });
  }
  return editor.element.dispatchEvent(event);
}

function browserInsert(editor: GenkoEditor, text: string): void {
  keepDomSelectionLive(editor);
  const domSelection = document.getSelection()!;
  if (!domSelection.isCollapsed) {
    try {
      domSelection.deleteFromDocument();
    } catch {
      return;
    }
  }
  const node = domSelection.focusNode!;
  if (node.nodeType === Node.TEXT_NODE) {
    const textNode = node as Text;
    const at = domSelection.focusOffset;
    textNode.insertData(at, text);
    domSelection.collapse(textNode, at + text.length);
  } else {
    const textNode = document.createTextNode(text);
    const reference = node.childNodes[domSelection.focusOffset] ?? null;
    if (reference && (reference as HTMLElement).tagName === "BR") reference.remove();
    node.insertBefore(textNode, node.childNodes[domSelection.focusOffset] ?? null);
    domSelection.collapse(textNode, text.length);
  }
  editor.element.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: text }));
}

function browserDelete(editor: GenkoEditor, isBackward: boolean): void {
  keepDomSelectionLive(editor);
  const domSelection = document.getSelection()!;
  const node = domSelection.focusNode;
  if (!domSelection.isCollapsed || !node || node.nodeType !== Node.TEXT_NODE) return;
  const textNode = node as Text;
  const at = domSelection.focusOffset;
  if (isBackward && at > 0) {
    textNode.deleteData(at - 1, 1);
    domSelection.collapse(textNode, at - 1);
  } else if (!isBackward && at < textNode.length) textNode.deleteData(at, 1);
  const inputType = isBackward ? "deleteContentBackward" : "deleteContentForward";
  editor.element.dispatchEvent(new InputEvent("input", { inputType }));
}

function compositionEnd(data: string): CompositionEvent {
  const event = new CompositionEvent("compositionend");
  Object.defineProperty(event, "data", { value: data });
  return event;
}

describe("GenkoEditor random edits", () => {
  for (let seed = 1; seed <= 8; seed++) {
    it(`keeps the model, the DOM, the persisted text and the history consistent (seed ${seed})`, () => {
      const next = random(seed);
      const { editor, persisted } = setup(START);
      if (seed % 2) {
        editor.setInputRules({
          fullWidthSpace: true,
          indentOnType: true,
          carryIndent: true,
          unindentBracket: true,
        });
      }
      const oracle = historyOracle(editor);
      for (let step = 0; step < 250; step++) {
        const n = editor.manuscript.length;
        const i = Math.floor(next() * n);
        const viewOffset = Math.floor(next() * (editor.manuscript.paragraphs[i].viewLength + 1));
        let before = editor.manuscript.serialize();
        const shouldMove = next() < 0.7;
        if (shouldMove && !(next() < 0.1 && caretInsideNotationEnd(editor, i)))
          caret(editor, i, viewOffset);
        else keepDomSelectionLive(editor);
        oracle.changed(before);
        before = editor.manuscript.serialize();
        const roll = next();
        const text = ["か", "AB", " ", "「"][Math.floor(next() * 4)];
        let isHistory = false;
        if (roll < 0.25) {
          if (beforeInput(editor, "insertText", text)) browserInsert(editor, text);
        } else if (roll < 0.4) {
          editor.element.dispatchEvent(new CompositionEvent("compositionstart"));
          browserInsert(editor, text);
          editor.element.dispatchEvent(compositionEnd(text));
        } else if (roll < 0.5) beforeInput(editor, "insertParagraph");
        else if (roll < 0.6) {
          const isBackward = next() < 0.5;
          const type = isBackward ? "deleteContentBackward" : "deleteContentForward";
          if (beforeInput(editor, type)) browserDelete(editor, isBackward);
        } else if (roll < 0.67) {
          const j = Math.floor(next() * n);
          const [first, last] = [Math.min(i, j), Math.max(i, j)];
          caret(editor, first, 0, last, editor.manuscript.paragraphs[last].viewLength);
          beforeInput(editor, "deleteContentBackward");
        } else if (roll < 0.72) {
          if (i + 1 < n) {
            caret(editor, i, 0, i + 1, 0);
            editor.element.dispatchEvent(new MouseEvent("click", { detail: 3 }));
          }
        } else if (roll < 0.78) beforeInput(editor, "insertFromPaste", "貼｜付《つ》\nけ");
        else if (roll < 0.9) {
          oracle.undo();
          isHistory = true;
        } else {
          oracle.redo();
          isHistory = true;
        }
        if (!isHistory) oracle.changed(before);
        expectStepConsistent(editor, persisted, !isHistory && next() < 0.3);
      }
      expectHistoryRoundTrip(editor, START);
    });
  }
});

function focusAnotherFieldAndBack(editor: GenkoEditor): void {
  const field = document.body.createEl("input");
  field.focus();
  field.remove();
  editor.focus();
}

function keepDomSelectionLive(editor: GenkoEditor): void {
  const domSelection = document.getSelection()!;
  if (domSelection.anchorNode?.isConnected && domSelection.focusNode?.isConnected) return;
  editor.focus();
}

function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function expectStepConsistent(
  editor: GenkoEditor,
  persisted: () => string,
  shouldUndoAndRedo: boolean,
): void {
  const current = editor.manuscript.serialize();
  if (shouldUndoAndRedo && editor.history.canUndo) {
    editor.undo();
    editor.redo();
  }
  expect(editor.manuscript.serialize()).toBe(current);
  editor.commit();
  expect(persisted()).toBe(editor.manuscript.serialize());
  for (const div of Array.from(
    editor.element.querySelectorAll<HTMLElement>(`.${PARAGRAPH_CLASS}`),
  )) {
    const paragraph = editor.manuscript.paragraphById(paragraphIdOf(div)!);
    expect(paragraph).toBeDefined();
    const want = paragraph!.heading ? readParagraph(div) : paragraph!.source.replace(/\|/g, "｜");
    expect(readParagraph(div)).toBe(want);
  }
}

function expectHistoryRoundTrip(editor: GenkoEditor, start: string): void {
  const end = editor.manuscript.serialize();
  let undos = 0;
  while (editor.history.canUndo) {
    editor.undo();
    undos++;
  }
  expect(editor.manuscript.serialize()).toBe(start);
  for (let k = 0; k < undos; k++) editor.redo();
  expect(editor.manuscript.serialize()).toBe(end);
}

function applyNotation(editor: GenkoEditor, kind: Notation): void {
  if (kind === "ruby") editor.addRubyForReading();
  else {
    const selection = editor.selection;
    if (!selection) return;
    const result = annotate(editor.manuscript, selection, kind);
    if ("error" in result) return;
    editor.run(result.operations, "command", { anchor: result.end, head: result.end });
  }
  editor.focus();
}

interface HistoryOracle {
  changed(before: string): void;
  undo(): void;
  redo(): void;
}

function historyOracle(editor: GenkoEditor): HistoryOracle {
  let redoTexts: string[] = [];
  return {
    changed(before) {
      if (editor.manuscript.serialize() === before) {
        if (!editor.history.canRedo) redoTexts = [];
        return;
      }
      redoTexts = [];
      expectNothingToRedo(editor);
    },
    undo() {
      const before = editor.manuscript.serialize();
      const canStep = editor.history.canUndo;
      editor.undo();
      if (canStep) redoTexts.push(before);
    },
    redo() {
      expectRedo(editor, redoTexts.pop());
    },
  };
}

function expectNothingToRedo(editor: GenkoEditor): void {
  expect(editor.history.canRedo).toBe(false);
}

function expectRedo(editor: GenkoEditor, want: string | undefined): void {
  expect(editor.history.canRedo).toBe(want !== undefined);
  if (want !== undefined) editor.redo();
  expect(editor.manuscript.serialize()).toBe(want ?? editor.manuscript.serialize());
}

describe("GenkoEditor random edits with revealed notation and notation commands", () => {
  const start = [START, "　　｜東《ひがし》京駅［＃「東京駅」は中見出し］"].join("\n");

  for (let seed = 1; seed <= 40; seed++) {
    it(`keeps the model, the DOM, the persisted text and the history consistent (seed ${seed})`, () => {
      const next = random(seed * 7919);
      const pick = <T>(items: T[]): T => items[Math.floor(next() * items.length)];
      const { editor, persisted } = setup(start);
      if (seed % 2) {
        editor.setInputRules({
          fullWidthSpace: true,
          indentOnType: true,
          carryIndent: true,
          unindentBracket: true,
        });
      }
      const oracle = historyOracle(editor);
      for (let step = 0; step < 300; step++) {
        const n = editor.manuscript.length;
        const i = Math.floor(next() * n);
        const paragraph = editor.manuscript.paragraphs[i];
        let before = editor.manuscript.serialize();
        const where = next();
        if (where < 0.3) {
          const sourceOffset = Math.floor(next() * (paragraph.source.length + 1));
          editor.setCaretSourceOffset(editor.manuscript.sourceStartOf(i) + sourceOffset);
          document.dispatchEvent(new Event("selectionchange"));
        } else if (where < 0.7) caret(editor, i, Math.floor(next() * (paragraph.viewLength + 1)));
        else keepDomSelectionLive(editor);
        oracle.changed(before);
        before = editor.manuscript.serialize();
        const roll = next();
        const text = pick(["か", "AB", " ", "「", "《", "》", "｜", "《》", "漢字", "》後"]);
        let isHistory = false;
        if (roll < 0.22) {
          if (beforeInput(editor, "insertText", text)) browserInsert(editor, text);
        } else if (roll < 0.34) {
          editor.element.dispatchEvent(new CompositionEvent("compositionstart"));
          browserInsert(editor, text);
          editor.element.dispatchEvent(compositionEnd(text));
        } else if (roll < 0.42) beforeInput(editor, "insertParagraph");
        else if (roll < 0.52) {
          const isBackward = next() < 0.5;
          const type = isBackward ? "deleteContentBackward" : "deleteContentForward";
          if (beforeInput(editor, type)) browserDelete(editor, isBackward);
        } else if (roll < 0.62) {
          const a = Math.floor(next() * (editor.manuscript.paragraphs[i].viewLength + 1));
          const b = Math.floor(next() * (editor.manuscript.paragraphs[i].viewLength + 1));
          caret(editor, i, Math.min(a, b), i, Math.max(a, b));
          const kind = pick<Notation>(["ruby", "tcy", "bouten"]);
          applyNotation(editor, kind);
          const then = kind === "ruby" ? next() : 1;
          const isReading = then < 0.5 && beforeInput(editor, "insertText", "よみ");
          if (isReading) browserInsert(editor, "よみ");
          else if (then < 0.7) focusAnotherFieldAndBack(editor);
          else if (then < 0.85) editor.flush();
        } else if (roll < 0.66) {
          const selection = document.getSelection()!;
          const node = selection.focusNode;
          if (node && node.nodeType === Node.TEXT_NODE && (node as Text).length > 1) {
            const length = (node as Text).length;
            const x = Math.floor(next() * length);
            const y = Math.floor(next() * length);
            selection.setBaseAndExtent(node, Math.min(x, y), node, Math.max(x, y));
            document.dispatchEvent(new Event("selectionchange"));
            if (beforeInput(editor, "insertText", "Z")) browserInsert(editor, "Z");
          }
        } else if (roll < 0.69) beforeInput(editor, "insertFromPaste", "貼｜付《つ》\nけ");
        else if (roll < 0.71) {
          editor.setRevealKinds({ ruby: next() < 0.8, tcy: next() < 0.8, bouten: next() < 0.8 });
          isHistory = true;
        } else if (roll < 0.86) {
          oracle.undo();
          isHistory = true;
        } else {
          oracle.redo();
          isHistory = true;
        }
        if (roll < 0.71) oracle.changed(before);
        expectStepConsistent(editor, persisted, !isHistory && next() < 0.3);
        const head = editor.selection!.head;
        expect(head.sourceOffset).toBeLessThanOrEqual(
          editor.manuscript.paragraphById(head.id)!.source.length,
        );
      }
      expectHistoryRoundTrip(editor, start);
    });
  }
});
