// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  ANNOTATION_SUFFIX,
  annotationKindOf,
  isKanji,
  isSpace,
  mayHoldNotation,
  readAnnotation,
  readExplicitRuby,
  readHeadingAtEnd,
  trimSpaces,
  trimmedSpan,
} from "./notation";
import { annotationSource, headingLineSource } from "./print";

describe("isKanji", () => {
  it("accepts both ends of each ideograph range and rejects the code point just outside", () => {
    const cases: [number, boolean][] = [
      [0x4e00, true],
      [0x9fff, true],
      [0xa000, false],
      [0x3400, true],
      [0x4dbf, true],
      [0x33ff, false],
      [0x4dc0, false],
      [0xf900, true],
      [0xfaff, true],
      [0xfb00, false],
      [0x20000, true],
      [0x2fa1f, true],
      [0x2fa20, false],
      [0x30000, true],
      [0x323af, true],
      [0x323b0, false],
    ];
    expect(cases.map(([codePoint]) => [codePoint.toString(16), isKanji(codePoint)])).toEqual(
      cases.map(([codePoint, isExpected]) => [codePoint.toString(16), isExpected]),
    );
  });

  it("accepts the five marks read as kanji; rejects small ka, ditto marks, kana and Latin", () => {
    expect([..."々〆〇〤ヶ"].map((character) => isKanji(character.codePointAt(0)!))).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
    expect([..."ヵ〃〥あカAａ１"].map((character) => isKanji(character.codePointAt(0)!))).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  it("rejects lone surrogates (a pair is one character, read by its code point)", () => {
    expect([0xd800, 0xd869, 0xdbff, 0xdc00, 0xdfff].map(isKanji)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(isKanji("\u{2A700}".codePointAt(0)!)).toBe(true);
  });
});

describe("spaces", () => {
  it("are the half-width U+0020 and the full-width U+3000 only", () => {
    expect([" ", "　"].map(isSpace)).toEqual([true, true]);
    expect(["\t", " ", " ", "\n", "a", "、", ""].map(isSpace)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  it("trimSpaces removes them around the text and keeps them inside", () => {
    expect(trimSpaces("　 第三章　目覚め 　")).toBe("第三章　目覚め");
    expect(trimSpaces("\t序章 ")).toBe("\t序章 ");
    expect(trimSpaces("　　")).toBe("");
    expect(trimSpaces("")).toBe("");
  });

  it("trimmedSpan gives the range without them (all spaces: empty at the end)", () => {
    expect(trimmedSpan("　第一章 ")).toEqual({ start: 1, end: 4 });
    expect(trimmedSpan("第一章")).toEqual({ start: 0, end: 3 });
    expect(trimmedSpan("　　")).toEqual({ start: 2, end: 2 });
    expect(trimmedSpan("")).toEqual({ start: 0, end: 0 });
  });
});

describe("mayHoldNotation", () => {
  it("is true exactly when the line has a reading or annotation bracket", () => {
    expect(mayHoldNotation("身体《からだ》")).toBe(true);
    expect(mayHoldNotation("［＃改ページ］")).toBe(true);
    expect(mayHoldNotation("《")).toBe(true);
    expect(mayHoldNotation("吾輩は猫である。")).toBe(false);
    expect(mayHoldNotation("｜霞ヶ関")).toBe(false);
    expect(mayHoldNotation("」は縦中横］》")).toBe(false);
    expect(mayHoldNotation("")).toBe(false);
  });
});

describe("the table of annotation endings", () => {
  it("holds tate-chu-yoko, bouten and the three heading levels", () => {
    expect(ANNOTATION_SUFFIX).toEqual({
      tcy: "は縦中横",
      bouten: "に傍点",
      large: "は大見出し",
      mid: "は中見出し",
      small: "は小見出し",
    });
  });

  it("annotationKindOf reads each ending back to its kind", () => {
    for (const [kind, suffix] of Object.entries(ANNOTATION_SUFFIX)) {
      expect(annotationKindOf(suffix)).toBe(kind);
    }
  });

  it("has no kind for endings Genko does not read", () => {
    for (const suffix of [
      "は太字",
      "に白ゴマ傍点",
      "に傍線",
      "は同行大見出し",
      "は窓中見出し",
      "は縦中横 ",
      "傍点",
      "",
    ]) {
      expect(annotationKindOf(suffix)).toBeNull();
    }
  });

  it("is what print writes, and the readers read print's output back", () => {
    for (const kind of ["tcy", "bouten"] as const) {
      const source = annotationSource("１０", kind);
      expect(source).toBe(`１０［＃「１０」${ANNOTATION_SUFFIX[kind]}］`);
      const read = readAnnotation(source, 2);
      expect(read).toEqual({
        span: { start: 2, end: source.length },
        target: { start: 5, end: 7 },
        kind,
      });
    }
    for (const level of ["large", "mid", "small"] as const) {
      const source = headingLineSource("第一章", level);
      expect(source).toBe(`第一章［＃「第一章」${ANNOTATION_SUFFIX[level]}］`);
      expect(readHeadingAtEnd(source)).toEqual({
        span: { start: 3, end: source.length },
        target: { start: 6, end: 9 },
        kind: level,
      });
    }
  });
});

describe("readExplicitRuby", () => {
  it("reads an explicit ruby at its mark: the whole, the base and the reading", () => {
    expect(readExplicitRuby("｜霞ヶ関《かすみがせき》", 0)).toEqual({
      span: { start: 0, end: 12 },
      base: { start: 1, end: 4 },
      reading: { start: 5, end: 11 },
    });
    expect(readExplicitRuby("武州｜青梅《おうめ》の里", 2)).toEqual({
      span: { start: 2, end: 10 },
      base: { start: 3, end: 5 },
      reading: { start: 6, end: 9 },
    });
  });

  it("accepts the half-width |", () => {
    expect(readExplicitRuby("|東京《とうきょう》", 0)).toEqual({
      span: { start: 0, end: 10 },
      base: { start: 1, end: 3 },
      reading: { start: 4, end: 9 },
    });
  });

  it("accepts an empty reading", () => {
    expect(readExplicitRuby("｜東京《》", 0)).toEqual({
      span: { start: 0, end: 5 },
      base: { start: 1, end: 3 },
      reading: { start: 4, end: 4 },
    });
  });

  it("the base ends at the next mark or reading bracket, which must be the opening one", () => {
    expect(readExplicitRuby("｜東｜京《きょう》", 0)).toBeNull();
    expect(readExplicitRuby("｜東|京《きょう》", 0)).toBeNull();
    expect(readExplicitRuby("｜東》京《きょう》", 0)).toBeNull();
    expect(readExplicitRuby("｜東｜京《きょう》", 2)).toEqual({
      span: { start: 2, end: 9 },
      base: { start: 3, end: 4 },
      reading: { start: 5, end: 8 },
    });
  });

  it("the reading ends at the next reading bracket, which must be the closing one", () => {
    expect(readExplicitRuby("｜東京《とう《きょう》", 0)).toBeNull();
    expect(readExplicitRuby("｜東京《とうきょう", 0)).toBeNull();
  });

  it("is nothing for an empty base, a missing opening bracket, or a position not on a mark", () => {
    expect(readExplicitRuby("｜《よみ》", 0)).toBeNull();
    expect(readExplicitRuby("｜東京", 0)).toBeNull();
    expect(readExplicitRuby("｜", 0)).toBeNull();
    expect(readExplicitRuby("武州｜青梅《おうめ》", 0)).toBeNull();
    expect(readExplicitRuby("東京《とうきょう》", 0)).toBeNull();
    expect(readExplicitRuby("｜東京《と》", 7)).toBeNull();
  });
});

describe("readAnnotation", () => {
  it("reads an annotation at its opening bracket with the kind of a known ending", () => {
    expect(readAnnotation("［＃「ふたり」に傍点］", 0)).toEqual({
      span: { start: 0, end: 11 },
      target: { start: 3, end: 6 },
      kind: "bouten",
    });
    expect(readAnnotation("［＃「１０」は縦中横］", 0)).toEqual({
      span: { start: 0, end: 11 },
      target: { start: 3, end: 5 },
      kind: "tcy",
    });
    expect(readAnnotation("［＃「第一章」は大見出し］", 0)).toEqual({
      span: { start: 0, end: 13 },
      target: { start: 3, end: 6 },
      kind: "large",
    });
  });

  it("reads at a position inside the line and stops at the first closing bracket", () => {
    expect(readAnnotation("春［＃「春」に傍点］続き", 1)).toEqual({
      span: { start: 1, end: 10 },
      target: { start: 4, end: 5 },
      kind: "bouten",
    });
    expect(readAnnotation("［＃「春」に傍点］］", 0)?.span).toEqual({ start: 0, end: 9 });
    expect(readAnnotation("［＃「春」に傍］点］", 0)).toBeNull();
  });

  it("is nothing for an annotation that does not close", () => {
    expect(readAnnotation("［＃「春」に傍点", 0)).toBeNull();
    expect(readAnnotation("［＃「春", 0)).toBeNull();
    expect(readAnnotation("［＃", 0)).toBeNull();
  });

  it("is nothing for an empty target or a target holding an opening quote bracket", () => {
    expect(readAnnotation("［＃「」に傍点］", 0)).toBeNull();
    expect(readAnnotation("［＃「「春」に傍点］", 0)).toBeNull();
    expect(readAnnotation("［＃「春「夏」に傍点］", 0)).toBeNull();
  });

  it("is nothing for an ending that is not in the table", () => {
    expect(readAnnotation("［＃「春」は太字］", 0)).toBeNull();
    expect(readAnnotation("［＃「春」に白ゴマ傍点］", 0)).toBeNull();
    expect(readAnnotation("［＃「第一章」は同行大見出し］", 0)).toBeNull();
    expect(readAnnotation("※［＃「てへん＋劣」、第3水準1-84-77］", 1)).toBeNull();
  });

  it("is nothing for annotations without a quoted target, or a position not at their start", () => {
    expect(readAnnotation("［＃改ページ］", 0)).toBeNull();
    expect(readAnnotation("［＃ここから２字下げ］", 0)).toBeNull();
    expect(readAnnotation("春［＃「春」に傍点］", 0)).toBeNull();
    expect(readAnnotation("［「春」に傍点］", 0)).toBeNull();
  });

  it("does not read past the end it is given (a closing bracket outside the range)", () => {
    expect(readAnnotation("［＃「春」に傍点］", 0, 8)).toBeNull();
    expect(readAnnotation("［＃「春」に傍点］", 0, 9)).toEqual({
      span: { start: 0, end: 9 },
      target: { start: 3, end: 4 },
      kind: "bouten",
    });
    expect(readAnnotation("［＃「春」に傍点］", 0, 4)).toBeNull();
  });
});

describe("readHeadingAtEnd", () => {
  it("reads a large, mid or small heading annotation that ends the line", () => {
    expect(readHeadingAtEnd("第一章［＃「第一章」は大見出し］")).toEqual({
      span: { start: 3, end: 16 },
      target: { start: 6, end: 9 },
      kind: "large",
    });
    expect(readHeadingAtEnd("　第一章　［＃「　第一章」は中見出し］")).toEqual({
      span: { start: 5, end: 19 },
      target: { start: 8, end: 12 },
      kind: "mid",
    });
    expect(readHeadingAtEnd("［＃「序」は大見出し］［＃「章」は小見出し］")).toEqual({
      span: { start: 11, end: 22 },
      target: { start: 14, end: 15 },
      kind: "small",
    });
  });

  it("the target lies between its quote brackets and may hold an annotation's closing bracket", () => {
    expect(readHeadingAtEnd("［＃「A］B」は小見出し］")).toEqual({
      span: { start: 0, end: 13 },
      target: { start: 3, end: 6 },
      kind: "small",
    });
  });

  it("is nothing unless the annotation ends the line", () => {
    expect(readHeadingAtEnd("第一章［＃「第一章」は大見出し］続き")).toBeNull();
    expect(readHeadingAtEnd("第一章［＃「第一章」は大見出し")).toBeNull();
    expect(readHeadingAtEnd("第一章")).toBeNull();
    expect(readHeadingAtEnd("")).toBeNull();
  });

  it("is nothing for an empty target, or a quote bracket not right after the start", () => {
    expect(readHeadingAtEnd("［＃「」は小見出し］")).toBeNull();
    expect(readHeadingAtEnd("［＃「A「B」は中見出し］")).toBeNull();
    expect(readHeadingAtEnd("前「B」は中見出し］")).toBeNull();
  });

  it("is nothing for endings other than the three heading levels", () => {
    expect(readHeadingAtEnd("春［＃「春」に傍点］")).toBeNull();
    expect(readHeadingAtEnd("１０［＃「１０」は縦中横］")).toBeNull();
    expect(readHeadingAtEnd("第一章［＃「第一章」は同行大見出し］")).toBeNull();
    expect(readHeadingAtEnd("第一章［＃「第一章」は窓大見出し］")).toBeNull();
  });
});
