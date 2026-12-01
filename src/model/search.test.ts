// @vitest-environment node
import { describe, it, expect } from "vitest";
import { Manuscript } from "./manuscript";
import {
  findMatches,
  foldCase,
  matchAtOrAfter,
  matchPieces,
  matchSelection,
  replaceOperations,
  viewStarts,
} from "./search";

function replaced(text: string, query: string, insert: string, only?: number): string {
  const manuscript = Manuscript.load(text);
  const all = findMatches(manuscript, query);
  const matches = only === undefined ? all : [all[only]];
  manuscript.apply({
    operations: replaceOperations(manuscript, matches, insert),
    origin: "command",
  });
  return manuscript.serialize();
}

describe("findMatches", () => {
  it("searches the visible text only, ignoring case", () => {
    const manuscript = Manuscript.load("東京《とうきょう》とAbc\n｜大阪《おおさか》ABC");
    expect(findMatches(manuscript, "とう")).toEqual([]);
    expect(findMatches(manuscript, "abc")).toEqual([
      { from: 3, to: 6 },
      { from: 8, to: 11 },
    ]);
    expect(findMatches(manuscript, "京と")).toEqual([{ from: 1, to: 3 }]);
    expect(findMatches(manuscript, "")).toEqual([]);
  });

  it("matches across paragraph boundaries (a boundary is zero characters)", () => {
    const manuscript = Manuscript.load("あい\n\nうえ");
    expect(findMatches(manuscript, "いう")).toEqual([{ from: 1, to: 3 }]);
    const starts = viewStarts(manuscript);
    expect(matchPieces(starts, { from: 1, to: 3 })).toEqual([
      { index: 0, from: 1, to: 2 },
      { index: 2, from: 0, to: 1 },
    ]);
    const selection = matchSelection(manuscript, starts, { from: 1, to: 3 });
    expect(selection.anchor).toMatchObject({ id: manuscript.paragraphs[0].id, sourceOffset: 1 });
    expect(selection.head).toMatchObject({ id: manuscript.paragraphs[2].id, sourceOffset: 1 });
  });

  it("selects a match starting at a paragraph start in that paragraph", () => {
    const manuscript = Manuscript.load("あい\nうえ");
    const selection = matchSelection(manuscript, viewStarts(manuscript), { from: 2, to: 4 });
    expect(selection.anchor).toMatchObject({ id: manuscript.paragraphs[1].id, sourceOffset: 0 });
    expect(selection.head).toMatchObject({ id: manuscript.paragraphs[1].id, sourceOffset: 2 });
  });

  it("finds the first match at or after an offset, wrapping to the first", () => {
    const matches = [
      { from: 2, to: 3 },
      { from: 5, to: 6 },
    ];
    expect(matchAtOrAfter(matches, 0)).toBe(0);
    expect(matchAtOrAfter(matches, 3)).toBe(1);
    expect(matchAtOrAfter(matches, 6)).toBe(0);
  });

  it("folds case without changing lengths", () => {
    expect(foldCase("AbÇİ")).toHaveLength(4);
  });
});

describe("replaceOperations", () => {
  it("replaces plain text, all matches in one transaction", () => {
    expect(replaced("猫と猫\n猫", "猫", "犬")).toBe("犬と犬\n犬");
    expect(replaced("猫と猫\n猫", "猫", "犬", 1)).toBe("猫と犬\n猫");
  });

  it("replaces whole notation with it, and unwraps notation a match cuts through", () => {
    expect(replaced("前｜東京《とうきょう》後", "東京", "大阪")).toBe("前大阪後");
    expect(replaced("前｜東京《とうきょう》後", "京後", "X")).toBe("前東X");
    expect(replaced("12［＃「12」は縦中横］月", "2月", "")).toBe("1");
    expect(replaced("春夏［＃「春夏」に傍点］", "春", "秋")).toBe("秋夏");
  });

  it("keeps a heading a heading, its annotation rewritten", () => {
    expect(replaced("第一章［＃「第一章」は中見出し］\n一章", "一章", "二章")).toBe(
      "第二章［＃「第二章」は中見出し］\n二章",
    );
  });

  it("merges the paragraphs a match crosses", () => {
    expect(replaced("あい\n\nうえ\nお", "いう", "X")).toBe("あXえ\nお");
    expect(replaced("あい\nうえ\nいう", "いう", "X")).toBe("あXえ\nX");
  });

  it("handles several matches inside one notation", () => {
    expect(replaced("｜東京東京《とうきょうとうきょう》", "京", "X")).toBe("東X東X");
  });

  it("merges multiple non-adjacent cross-paragraph matches in one replaceAll", () => {
    expect(replaced("あい\nうえ\nーーー\nあい\n\nうえ", "いう", "X")).toBe("あXえ\nーーー\nあXえ");
  });
});

describe("search invariants and differential properties", () => {
  function naiveFoldCase(text: string): string {
    let out = "";
    for (const character of text) {
      const lower = character.toLowerCase();
      out += lower.length === character.length ? lower : character;
    }
    return out;
  }

  function naiveFindMatches(manuscript: Manuscript, query: string) {
    if (!query) return [];
    const needle = naiveFoldCase(query);
    const haystack = naiveFoldCase(
      manuscript.paragraphs.map((paragraph) => paragraph.view).join(""),
    );
    const out: { from: number; to: number }[] = [];
    let at = haystack.indexOf(needle);
    while (at >= 0) {
      out.push({ from: at, to: at + needle.length });
      at = haystack.indexOf(needle, at + needle.length);
    }
    return out;
  }

  it("matches naive foldCase across representative BMP and supplementary ranges", () => {
    const samples = [
      "",
      "　吾輩は猫である。123！？…―※",
      "AbCdEfGhIjKlMnOpQrStUvWxYz",
      "ＡＢＣＤＥＦＧＨＩＪＫＬＭＮＯＰＱＲＳＴＵＶＷＸＹＺ０１２３",
      "AbÇİßẞΑΣKÅ",
      "𐐀𐐁𐐨𐐩𠮷野家",
    ];
    for (const text of samples) {
      expect(foldCase(text)).toBe(naiveFoldCase(text));
    }
    let bmp = "";
    for (let codePoint = 0; codePoint <= 0xffff; codePoint++) {
      if (codePoint >= 0xd800 && codePoint <= 0xdfff) continue;
      bmp += String.fromCharCode(codePoint);
    }
    expect(foldCase(bmp)).toBe(naiveFoldCase(bmp));
  });

  it("agrees with naive full-join search across random multi-paragraph documents", () => {
    const atoms = [
      "",
      "あ",
      "あい",
      "｜東京《とうきょう》",
      "AB［＃「AB」は縦中横］",
      "ab",
      "ＡＢ",
      "ａｂ",
      "春［＃「春」に傍点］",
      "第一章［＃「第一章」は中見出し］",
      "İßKk",
      "𠮷",
    ];
    let seed = 42;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const queries = ["あ", "ああ", "あ東", "京a", "ab", "AB", "ａｂ", "k", "一章", "春a", "𠮷"];
    for (let run = 0; run < 200; run++) {
      const n = 1 + Math.floor(random() * 15);
      const lines: string[] = [];
      for (let i = 0; i < n; i++) {
        const parts = Math.floor(random() * 4);
        let line = "";
        for (let p = 0; p < parts; p++) line += atoms[Math.floor(random() * atoms.length)];
        lines.push(line);
      }
      const manuscript = Manuscript.load(lines.join("\n"));
      for (const query of queries) {
        expect(findMatches(manuscript, query)).toEqual(naiveFindMatches(manuscript, query));
      }
    }
  });
});
