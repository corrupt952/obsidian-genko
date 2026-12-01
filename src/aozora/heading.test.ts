// @vitest-environment node
import { describe, expect, it } from "vitest";
import { isHeadingLevel } from "./heading";
import { parseInline, parseLine, viewText } from "./line";
import { annotationSource, headingLineSource, rubySource } from "./print";

describe("reading a heading line", () => {
  it("gives the level, the body and the hidden annotation", () => {
    const annotation = "［＃「第一章」は大見出し］";
    const line = parseLine(`第一章${annotation}`);
    expect(line.heading?.level).toBe("large");
    expect(line.body).toEqual({ start: 0, end: 3 });
    expect(line.hidden).toEqual([{ start: 3, end: 3 + annotation.length }]);
  });

  it("accepts leading spaces outside or inside the target, and trailing spaces", () => {
    const source = "　　第一章 ［＃「　第一章」は中見出し］";
    const line = parseLine(source);
    expect(line.heading?.level).toBe("mid");
    expect(source.slice(line.body.start, line.body.end)).toBe("第一章");
    expect(line.hidden[0]).toEqual({ start: 0, end: 2 });
  });

  it("compares the target with the body's displayed text (ruby, tcy, bouten stripped)", () => {
    expect(parseLine("｜序章《じょしょう》［＃「序章」は小見出し］").heading?.level).toBe("small");
    expect(parseLine("第12［＃「12」は縦中横］章［＃「第12章」は中見出し］").heading?.level).toBe(
      "mid",
    );
  });

  it("rejects mismatched, partial, empty and plain lines", () => {
    for (const source of [
      "夏［＃「春」は大見出し］",
      "前置き序章［＃「序章」は大見出し］",
      "［＃「」は大見出し］",
      "本文",
      "序章［＃「序章」は大見出し］続き",
    ]) {
      expect(parseLine(source).heading).toBeNull();
    }
  });

  it("knows the levels the editor stores", () => {
    expect(["large", "mid", "small", "huge", null].map(isHeadingLevel)).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
  });
});

describe("writing notation", () => {
  it("a heading line: the body without surrounding spaces, the target without ruby", () => {
    expect(headingLineSource("　序章《じょしょう》 ", "large")).toBe(
      "序章《じょしょう》［＃「序章」は大見出し］",
    );
  });

  it("an empty heading body gives an empty line", () => {
    expect(headingLineSource("　", "mid")).toBe("");
  });

  it("a written heading line reads back with its level and body", () => {
    const line = headingLineSource("第三章　目覚め", "small");
    const node = parseLine(line);
    expect(node.heading?.level).toBe("small");
    expect(line.slice(node.body.start, node.body.end)).toBe("第三章　目覚め");
  });

  it("ruby with a full-width ruby mark, annotations right after their target", () => {
    expect(rubySource("東京", "とうきょう")).toBe("｜東京《とうきょう》");
    expect(rubySource("東京", "とうきょう", false)).toBe("東京《とうきょう》");
    expect(annotationSource("12", "tcy")).toBe("12［＃「12」は縦中横］");
    expect(annotationSource("強調", "bouten")).toBe("強調［＃「強調」に傍点］");
    expect(
      viewText(parseInline("｜東京《とうきょう》と大阪《おおさか》の12［＃「12」は縦中横］")),
    ).toBe("東京と大阪の12");
  });
});
