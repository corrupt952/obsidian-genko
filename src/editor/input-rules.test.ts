// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  deindentAfterComposition,
  indentBeforeComposition,
  indentForNewParagraph,
  typedText,
  type InputRuleSettings,
} from "./input-rules";

const ON: InputRuleSettings = {
  fullWidthSpace: true,
  indentOnType: true,
  carryIndent: true,
  unindentBracket: true,
};
const OFF: InputRuleSettings = {
  fullWidthSpace: false,
  indentOnType: false,
  carryIndent: false,
  unindentBracket: false,
};

describe("typedText", () => {
  it("indents the first character of a paragraph", () => {
    expect(typedText("", "a", false, ON)).toEqual({ removeLeading: 0, insert: "\u3000a" });
    expect(typedText("", "a", true, ON)).toBeNull();
    expect(typedText("", "a", false, OFF)).toBeNull();
  });

  it("does not indent an opening bracket at the paragraph start", () => {
    expect(typedText("", "「", false, ON)).toBeNull();
  });

  it("removes one leading space before an opening bracket", () => {
    expect(typedText("\u3000", "「", false, ON)).toEqual({ removeLeading: 1, insert: "「" });
    expect(typedText("\u3000\u3000", "（", false, ON)).toEqual({ removeLeading: 1, insert: "（" });
    expect(typedText("\u3000あ", "「", false, ON)).toBeNull();
    expect(typedText("\u3000", "「", false, OFF)).toBeNull();
  });

  it("converts half-width spaces", () => {
    expect(typedText("あ", " ", false, ON)).toEqual({ removeLeading: 0, insert: "\u3000" });
    expect(typedText("", " ", false, ON)).toEqual({ removeLeading: 0, insert: "\u3000" });
    expect(typedText("あ", " ", false, OFF)).toBeNull();
    expect(typedText("あ", "い", false, ON)).toBeNull();
  });
});

describe("IME and Enter rules", () => {
  it("indents before a composition at the paragraph start", () => {
    expect(indentBeforeComposition("", false, ON)).toBe(true);
    expect(indentBeforeComposition("", true, ON)).toBe(false);
    expect(indentBeforeComposition("あ", false, ON)).toBe(false);
  });

  it("de-indents after committing an opening bracket", () => {
    expect(deindentAfterComposition("\u3000", "「こんにちは", ON)).toBe(true);
    expect(deindentAfterComposition("\u3000", "こんにちは", ON)).toBe(false);
    expect(deindentAfterComposition("", "「", ON)).toBe(false);
  });

  it("carries the previous paragraph's leading spaces", () => {
    expect(indentForNewParagraph("\u3000\u3000本文", false, ON)).toBe("\u3000\u3000");
    expect(indentForNewParagraph("本文", false, ON)).toBe("");
    expect(indentForNewParagraph("", false, ON)).toBe("");
    expect(indentForNewParagraph("\u3000本文", false, OFF)).toBe("");
    expect(indentForNewParagraph("\u3000章［＃「章」は中見出し］", true, ON)).toBe("");
  });
});
