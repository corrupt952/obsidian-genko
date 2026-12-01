// @vitest-environment node
import { describe, expect, it } from "vitest";
import { paragraphSourceToView, paragraphViewToSource } from "./position";
import { makeParagraph } from "./paragraph";

describe("paragraphViewToSource", () => {
  it("right before an explicit ruby: before its ruby mark", () => {
    const paragraph = makeParagraph(0, "前｜東京《と》後");
    expect(paragraphViewToSource(paragraph, 1)).toBe(1);
    expect(paragraphViewToSource(paragraph, 2)).toBe(3);
  });

  it("at the visible end of a heading line: before its annotation", () => {
    const source = "序章［＃「序章」は大見出し］";
    expect(paragraphViewToSource(makeParagraph(0, source), 2)).toBe(2);
    expect(paragraphSourceToView(makeParagraph(0, source), source.length)).toBe(2);
  });

  it("clamps to the paragraph", () => {
    const paragraph = makeParagraph(0, "あい");
    expect(paragraphViewToSource(paragraph, -1)).toBe(0);
    expect(paragraphViewToSource(paragraph, 9)).toBe(2);
    expect(paragraphSourceToView(paragraph, 9)).toBe(2);
  });
});
