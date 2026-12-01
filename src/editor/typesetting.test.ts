import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { makeParagraph } from "../model/paragraph";
import { headingLineSource } from "../aozora/print";
import {
  DEFAULT_HEADINGS,
  HEADING_SHAPE,
  LINE_HEIGHT,
  PAGE_PADDING_PX,
  estimateWidth,
  typesettingProperties,
} from "./typesetting";

describe("typesetting constants", () => {
  it("headings: large 1.5x 4 lines indent 3, mid 1.3x 3 and 5, small 1.1x 2 and 7", () => {
    expect(HEADING_SHAPE).toEqual({
      large: { lines: 4, indent: 3 },
      mid: { lines: 3, indent: 5 },
      small: { lines: 2, indent: 7 },
    });
    expect([
      DEFAULT_HEADINGS.largeScale,
      DEFAULT_HEADINGS.midScale,
      DEFAULT_HEADINGS.smallScale,
    ]).toEqual([1.5, 1.3, 1.1]);
  });

  it("the line width is twice the character size and the padding is 32px", () => {
    expect([LINE_HEIGHT, PAGE_PADDING_PX]).toEqual([2, 32]);
  });
});

describe("typesettingProperties", () => {
  it("turns the settings and the typesetting constants into CSS custom properties", () => {
    const properties = typesettingProperties(
      { fontFamily: "serif", fontSize: 20, lineBreak: "strict", paper: "plain" },
      DEFAULT_HEADINGS,
    );

    expect(properties).toEqual({
      "--genko-font-family": "serif",
      "--genko-font-size": "20px",
      "--genko-line-break": "strict",
      "--genko-line-height": "2",
      "--genko-page-padding": "32px",
      "--genko-heading-large-font-family": "serif",
      "--genko-heading-large-scale": "1.5",
      "--genko-heading-large-lines": "4",
      "--genko-heading-large-indent": "3",
      "--genko-heading-mid-font-family": "serif",
      "--genko-heading-mid-scale": "1.3",
      "--genko-heading-mid-lines": "3",
      "--genko-heading-mid-indent": "5",
      "--genko-heading-small-font-family": "serif",
      "--genko-heading-small-scale": "1.1",
      "--genko-heading-small-lines": "2",
      "--genko-heading-small-indent": "7",
    });
  });

  it("gives each heading level its own font and scale, and the font of the text to a blank one", () => {
    const properties = typesettingProperties(
      { fontFamily: "serif", fontSize: 20, lineBreak: "strict", paper: "plain" },
      {
        largeFontFamily: "'Hiragino Sans', sans-serif",
        largeScale: 2.4,
        midFontFamily: "  ",
        midScale: 1,
        smallFontFamily: "Klee",
        smallScale: 3,
      },
    );

    expect(
      ["large", "mid", "small"].map((level) => [
        properties[`--genko-heading-${level}-font-family`],
        properties[`--genko-heading-${level}-scale`],
      ]),
    ).toEqual([
      ["'Hiragino Sans', sans-serif", "2.4"],
      ["serif", "1"],
      ["Klee", "3"],
    ]);
  });
});

describe("styles.css", () => {
  const css = readFileSync(join(__dirname, "..", "..", "styles.css"), "utf-8");

  it("reads every typesetting custom property", () => {
    const properties = Object.keys(
      typesettingProperties(
        { fontFamily: "serif", fontSize: 20, lineBreak: "normal", paper: "plain" },
        DEFAULT_HEADINGS,
      ),
    );

    expect(properties.filter((property) => !css.includes(`var(${property}`))).toEqual([]);
  });

  it("does not write heading scale, line count or indent as plain numbers", () => {
    const headingRules = css
      .split("}")
      .filter((rule) => rule.includes("data-heading"))
      .join("}");

    expect(headingRules.match(/(?<![\d.])(1\.5|1\.3|1\.1)(?!\d)/g) ?? []).toEqual([]);
  });
});

describe("estimateWidth", () => {
  const FONT = 20;
  const VIEW = 464;

  it("body text is as wide as the number of columns its visible characters fill", () => {
    const paragraph = makeParagraph(1, "あ".repeat(45));

    expect(estimateWidth(paragraph, VIEW, FONT)).toBe(3 * 40);
  });

  it("text that exactly fits one column is one column wide", () => {
    const paragraph = makeParagraph(1, "あ".repeat(20));

    expect(estimateWidth(paragraph, VIEW, FONT)).toBe(40);
  });

  it("an empty paragraph also takes one column", () => {
    const paragraph = makeParagraph(1, "");

    expect(estimateWidth(paragraph, VIEW, FONT)).toBe(40);
  });

  it("notation counts only the visible characters", () => {
    const paragraph = makeParagraph(1, `｜${"漢".repeat(20)}《${"か".repeat(30)}》`);

    expect(estimateWidth(paragraph, VIEW, FONT)).toBe(40);
  });

  it("a mid heading fits fewer characters per column by scale and indent, spans 3 lines", () => {
    const paragraph = makeParagraph(1, headingLineSource("あ".repeat(12), "mid"));

    expect(estimateWidth(paragraph, VIEW, FONT)).toBe(2 * 120);
  });

  it("a heading set larger fits fewer characters per column", () => {
    const paragraph = makeParagraph(1, headingLineSource("あ".repeat(12), "mid"));
    const headings = { ...DEFAULT_HEADINGS, midScale: 3 };

    expect(estimateWidth(paragraph, VIEW, FONT, headings)).toBe(3 * 120);
    expect(estimateWidth(paragraph, VIEW, FONT, { ...headings, midScale: 1 })).toBe(120);
  });

  it("estimates with a height of 600px while the view has no height yet", () => {
    const paragraph = makeParagraph(1, "あ".repeat(27));

    expect(estimateWidth(paragraph, 0, FONT)).toBe(2 * 40);
  });

  it("estimates one character per column even when the view is very short", () => {
    const paragraph = makeParagraph(1, "あ".repeat(3));

    expect(estimateWidth(paragraph, 10, FONT)).toBe(3 * 40);
  });
});
