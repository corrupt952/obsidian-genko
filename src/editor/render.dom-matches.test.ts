// @vitest-environment happy-dom
import { describe, it, expect } from "vitest";
import { makeParagraph } from "../model/paragraph";
import { headingLineSource } from "../aozora/print";
import { domMatches, renderParagraph } from "./render";

function rendered(source: string): HTMLDivElement {
  return renderParagraph(makeParagraph(1, source), document.body);
}

describe("domMatches", () => {
  const sources = [
    "あいう",
    "",
    "｜漢字《かんじ》と",
    "AB［＃「AB」は縦中横］",
    "春［＃「春」に傍点］の",
    headingLineSource("第一章", "mid"),
  ];
  for (const source of sources) {
    it(`the DOM as rendered matches the record (${JSON.stringify(source)})`, () => {
      const div = rendered(source);

      expect(domMatches(div, makeParagraph(1, source))).toBe(true);
    });
  }

  it("a DOM with a character added by the browser matches the record with it added", () => {
    const div = rendered("あいう");
    (div.firstChild as Text).appendData("え");

    expect(domMatches(div, makeParagraph(1, "あいうえ"))).toBe(true);
  });

  it("different characters do not match", () => {
    const div = rendered("あいう");

    expect(domMatches(div, makeParagraph(1, "あいえ"))).toBe(false);
  });

  it("a different ruby reading does not match", () => {
    const div = rendered("｜漢字《かんじ》");

    expect(domMatches(div, makeParagraph(1, "｜漢字《かな》"))).toBe(false);
  });

  it("a different heading level does not match", () => {
    const div = rendered(headingLineSource("第一章", "mid"));

    expect(domMatches(div, makeParagraph(1, headingLineSource("第一章", "large")))).toBe(false);
  });

  it("text entering a notation element and changing its shape does not match", () => {
    const div = rendered("春［＃「春」に傍点］");

    expect(domMatches(div, makeParagraph(1, "春"))).toBe(false);
  });
});
