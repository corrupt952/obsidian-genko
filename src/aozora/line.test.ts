// @vitest-environment node
import { describe, expect, it } from "vitest";
import { CORPUS, canonical, violations } from "../test/aozora-corpus";
import { parseInline, parseLine, viewText } from "./line";
import { lineSourceToView, lineViewToSource } from "./position";
import { headingLineSource, printInline } from "./print";
import { nodeViewText, type InlineNode } from "./line";

describe("parseInline", () => {
  it("the corpus is non-trivial", () => {
    expect(CORPUS.length).toBeGreaterThan(5000);
  });

  it("spans cover each line contiguously", () => {
    const bad = violations((line) => {
      let position = 0;
      for (const inlineNode of parseInline(line)) {
        if (inlineNode.span.start !== position) return `gap at ${position}`;
        position = inlineNode.span.end;
      }
      return position === line.length ? null : `ends at ${position}`;
    });
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it("writing the nodes gives back the line (in canonical form)", () => {
    const bad = violations((line) => {
      const printed = printInline(parseInline(line));
      return printed === canonical(line) ? null : printed;
    });
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it("reads a kanji run (iteration marks, small ke, compatibility kanji) as a ruby base", () => {
    const nodes = parseInline("霞ヶ関《かすみがせき》と山﨑《やまざき》");
    expect(
      nodes.map((inlineNode) => (inlineNode.type === "ruby" ? inlineNode.base : null)),
    ).toEqual(["霞ヶ関", null, "山﨑"]);
    expect(viewText(parseInline("あいう《ふりがな》"))).toBe("あいう《ふりがな》");
  });
});

describe("parseLine", () => {
  it("the corpus contains heading lines", () => {
    expect(CORPUS.filter((line) => parseLine(line).heading).length).toBeGreaterThan(300);
  });

  it("a heading body displays exactly the annotation's quoted target", () => {
    const bad = violations((line) => {
      const node = parseLine(line);
      if (!node.heading) return null;
      const body = line.slice(node.body.start, node.body.end);
      return printInline(parseInline(body)) === canonical(body) &&
        viewText(node.children).length > 0
        ? null
        : body;
    });
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it("writing a heading line back is a fixed point that keeps the level and the body", () => {
    const bad = violations((line) => {
      const node = parseLine(line);
      if (!node.heading) return null;
      const once = headingLineSource(
        line.slice(node.body.start, node.body.end),
        node.heading.level,
      );
      const again = parseLine(once);
      if (again.heading?.level !== node.heading.level) return { once };
      if (viewText(again.children) !== viewText(node.children)) return { once };
      const twice = headingLineSource(
        once.slice(again.body.start, again.body.end),
        node.heading.level,
      );
      return twice === once ? null : { once, twice };
    });
    expect(bad.slice(0, 5)).toEqual([]);
  });
});

describe("offsets within a line", () => {
  it("span the visible text, never go backwards, and round-trip every visible offset", () => {
    const bad = violations((line) => {
      const node = parseLine(line);
      const viewLength = viewText(node.children).length;
      if (lineSourceToView(node, line.length) !== viewLength)
        return { end: lineSourceToView(node, line.length) };
      let previous = 0;
      for (let sourceOffset = 0; sourceOffset <= line.length; sourceOffset++) {
        const view = lineSourceToView(node, sourceOffset);
        if (view < previous) return { sourceOffset, view, previous };
        previous = view;
      }
      for (let viewOffset = 0; viewOffset < viewLength; viewOffset++) {
        const back = lineSourceToView(node, lineViewToSource(node, viewOffset));
        if (back !== viewOffset) return { viewOffset, back };
      }
      return null;
    });
    expect(bad.slice(0, 5)).toEqual([]);
  });
});

function corpusNodes(): { line: string; node: InlineNode }[] {
  const out: { line: string; node: InlineNode }[] = [];
  for (const line of CORPUS) {
    for (const node of parseInline(line)) out.push({ line, node });
    for (const node of parseLine(line).children) out.push({ line, node });
  }
  return out;
}

describe("shown and reading", () => {
  it("the source in shown is what the node displays, inside its span", () => {
    const bad = corpusNodes().filter(({ line, node }) => {
      const { shown, span } = node;
      return (
        !shown ||
        shown.start < span.start ||
        shown.end > span.end ||
        line.slice(shown.start, shown.end) !== nodeViewText(node)
      );
    });
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it("text shows its span; explicit ruby its base; the others start with what they show", () => {
    const bad = corpusNodes().filter(({ node }) => {
      const { shown, span } = node;
      if (!shown) return true;
      if (node.type === "text") return shown.start !== span.start || shown.end !== span.end;
      if (node.type === "ruby" && node.isExplicit) return shown.start !== span.start + 1;
      return shown.start !== span.start;
    });
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it("a ruby's reading is its source between the opening and the closing reading bracket", () => {
    const bad = corpusNodes().filter(({ line, node }) => {
      if (node.type !== "ruby") return false;
      const { reading, shown } = node;
      return (
        !reading ||
        !shown ||
        line.slice(reading.start, reading.end) !== node.readingText ||
        line[reading.start - 1] !== "《" ||
        reading.start - 1 !== shown.end ||
        line[reading.end] !== "》" ||
        reading.end + 1 !== node.span.end
      );
    });
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it("examples: explicit and implicit ruby, tcy, bouten and a heading line's body", () => {
    expect(parseInline("前｜東京《とうきょう》後")).toMatchObject([
      { type: "text", shown: { start: 0, end: 1 } },
      { type: "ruby", shown: { start: 2, end: 4 }, reading: { start: 5, end: 10 } },
      { type: "text", shown: { start: 11, end: 12 } },
    ]);
    expect(parseInline("身体《からだ》")).toMatchObject([
      { type: "ruby", shown: { start: 0, end: 2 }, reading: { start: 3, end: 6 } },
    ]);
    expect(parseInline("｜東京《》")).toMatchObject([
      { type: "ruby", shown: { start: 1, end: 3 }, reading: { start: 4, end: 4 } },
    ]);
    expect(parseInline("１０［＃「１０」は縦中横］月")).toMatchObject([
      { type: "tcy", shown: { start: 0, end: 2 } },
      { type: "text", shown: { start: 13, end: 14 } },
    ]);
    expect(parseInline("ふたり［＃「ふたり」に傍点］")).toMatchObject([
      { type: "bouten", shown: { start: 0, end: 3 } },
    ]);
    expect(parseLine("　｜序《じょ》章　［＃「序章」は中見出し］").children).toMatchObject([
      {
        type: "ruby",
        span: { start: 1, end: 7 },
        shown: { start: 2, end: 3 },
        reading: { start: 4, end: 6 },
      },
      { type: "text", span: { start: 7, end: 8 }, shown: { start: 7, end: 8 } },
    ]);
  });
});

describe("explicit ruby: mark, base, bracketed reading", () => {
  it("reads a full-width or half-width mark before the base, in the line or at its start", () => {
    expect(parseInline("｜霞ヶ関《かすみがせき》")).toMatchObject([
      {
        type: "ruby",
        span: { start: 0, end: 12 },
        isExplicit: true,
        base: "霞ヶ関",
        readingText: "かすみがせき",
      },
    ]);
    expect(parseInline("武州｜青梅《おうめ》")).toMatchObject([
      { type: "text", span: { start: 0, end: 2 }, value: "武州" },
      {
        type: "ruby",
        span: { start: 2, end: 10 },
        isExplicit: true,
        base: "青梅",
        readingText: "おうめ",
      },
    ]);
    expect(parseInline("|東京《とうきょう》")).toMatchObject([
      {
        type: "ruby",
        span: { start: 0, end: 10 },
        isExplicit: true,
        base: "東京",
        readingText: "とうきょう",
      },
    ]);
  });

  it("accepts an empty reading; an empty base or an unclosed reading bracket is plain text", () => {
    expect(parseInline("｜東京《》")).toMatchObject([
      { type: "ruby", base: "東京", readingText: "" },
    ]);
    expect(parseInline("｜《よみ》")).toMatchObject([{ type: "text", value: "｜《よみ》" }]);
    expect(parseInline("｜東京《とうきょう")).toMatchObject([
      { type: "text", value: "｜東京《とうきょう" },
    ]);
  });

  it("a second ruby mark before the reading bracket starts the ruby again from there", () => {
    expect(parseInline("｜東｜京《きょう》")).toMatchObject([
      { type: "text", span: { start: 0, end: 2 }, value: "｜東" },
      {
        type: "ruby",
        span: { start: 2, end: 9 },
        isExplicit: true,
        base: "京",
        readingText: "きょう",
      },
    ]);
  });
});

describe("implicit ruby: kanji base, bracketed reading", () => {
  it("takes the whole run of kanji before the reading bracket as the base", () => {
    expect(parseInline("あの霞ヶ関《かすみがせき》")).toMatchObject([
      { type: "text", value: "あの" },
      {
        type: "ruby",
        span: { start: 2, end: 13 },
        isExplicit: false,
        base: "霞ヶ関",
        readingText: "かすみがせき",
      },
    ]);
    expect(parseInline("日本国《にほんこく》")).toMatchObject([
      { type: "ruby", isExplicit: false, base: "日本国" },
    ]);
    expect(parseInline("漢字《》")).toMatchObject([
      { type: "ruby", base: "漢字", readingText: "" },
    ]);
  });

  it("is not read after kana, the small ka or a lone surrogate", () => {
    expect(parseInline("カタカナ《かな》")).toMatchObject([
      { type: "text", value: "カタカナ《かな》" },
    ]);
    expect(parseInline("ヵ月《かげつ》")).toMatchObject([
      { type: "text", value: "ヵ" },
      { type: "ruby", base: "月", readingText: "かげつ" },
    ]);
    expect(parseInline("\uD800《かな》")).toMatchObject([
      { type: "text", value: "\uD800《かな》" },
    ]);
  });

  it("reads a surrogate pair as one kanji, and the ends of each range", () => {
    expect(parseInline("\u{2000B}《じょう》")).toMatchObject([
      { type: "ruby", span: { start: 0, end: 7 }, base: "\u{2000B}" },
    ]);
    const kanji = ["一", "鿿", "㐀", "䶿", "豈", "﫿", "\u{2FA1F}", "\u{323AF}", "〤"];
    for (const character of kanji) {
      expect(parseInline(`${character}《a》`)).toMatchObject([{ type: "ruby", base: character }]);
    }
    for (const other of ["ꀀ", "㏿", "ﬀ", "\u{2FA20}", "\u{323B0}"]) {
      expect(parseInline(`${other}《a》`)).toMatchObject([
        { type: "text", value: `${other}《a》` },
      ]);
    }
  });

  it("is read in what explicit ruby leaves, and only once per pair of brackets", () => {
    expect(parseInline("｜東京《とうきょう》大阪《おおさか》")).toMatchObject([
      { type: "ruby", isExplicit: true, base: "東京" },
      { type: "ruby", isExplicit: false, base: "大阪" },
    ]);
    expect(parseInline("東《ひがし》《とう》")).toMatchObject([
      { type: "ruby", base: "東", readingText: "ひがし" },
      { type: "text", value: "《とう》" },
    ]);
  });
});

describe("forward-reference annotations: tate-chu-yoko and bouten", () => {
  it("reads the target that ends the text before the annotation", () => {
    expect(parseInline("１０［＃「１０」は縦中横］月")).toMatchObject([
      { type: "tcy", span: { start: 0, end: 13 }, content: "１０" },
      { type: "text", span: { start: 13, end: 14 }, value: "月" },
    ]);
    expect(parseInline("ふたり［＃「ふたり」に傍点］で")).toMatchObject([
      { type: "bouten", span: { start: 0, end: 14 }, content: "ふたり" },
      { type: "text", value: "で" },
    ]);
    expect(parseInline("春［＃「春」に傍点］春［＃「春」に傍点］")).toMatchObject([
      { type: "bouten", span: { start: 0, end: 10 } },
      { type: "bouten", span: { start: 10, end: 20 } },
    ]);
  });

  it("keeps an annotation whose target does not end the text before it as plain text", () => {
    for (const line of [
      "夏［＃「春」に傍点］",
      "春夏［＃「春」に傍点］",
      "［＃「春」に傍点］",
      "A［＃「｜A」に傍点］",
    ]) {
      expect(parseInline(line)).toMatchObject([{ type: "text", value: line }]);
    }
  });

  it("a second annotation on the same target is plain text (tcy is read before bouten)", () => {
    expect(parseInline("AB［＃「AB」は縦中横］［＃「AB」に傍点］")).toMatchObject([
      { type: "tcy", span: { start: 0, end: 13 }, content: "AB" },
      { type: "text", span: { start: 13, end: 23 }, value: "［＃「AB」に傍点］" },
    ]);
  });

  it("keeps the order explicit ruby, tcy, bouten, implicit ruby", () => {
    const rubyThenBouten = "東京《とうきょう》［＃「東京《とうきょう》」に傍点］";
    expect(parseInline(rubyThenBouten)).toMatchObject([
      {
        type: "bouten",
        span: { start: 0, end: rubyThenBouten.length },
        content: "東京《とうきょう》",
      },
    ]);
    expect(parseInline("｜X［＃「｜X」は縦中横］《a》")).toMatchObject([
      { type: "text", span: { start: 0, end: 5 }, value: "｜X［＃「" },
      {
        type: "ruby",
        span: { start: 5, end: 16 },
        isExplicit: true,
        base: "X」は縦中横］",
        readingText: "a",
      },
    ]);
    expect(parseInline("AB［＃「B」に傍点］［＃「に傍点］」は縦中横］")).toMatchObject([
      { type: "text", span: { start: 0, end: 7 }, value: "AB［＃「B」" },
      { type: "tcy", span: { start: 7, end: 24 }, content: "に傍点］" },
    ]);
  });
});

describe("notation Genko does not read stays in the line as plain text", () => {
  for (const [name, line] of [
    ["page break", "［＃改ページ］"],
    ["block indent", "［＃ここから２字下げ］"],
    ["gaiji", "※［＃「てへん＋劣」、第3水準1-84-77］"],
    ["bold", "太字［＃「太字」は太字］"],
    ["another kind of bouten", "春［＃「春」に白ゴマ傍点］"],
    ["run-in heading", "第一章［＃「第一章」は同行大見出し］"],
    ["window heading", "第一章［＃「第一章」は窓大見出し］"],
    ["heading annotation followed by text", "第一章［＃「第一章」は大見出し］本文"],
    ["heading annotation without a body", "［＃「第一章」は大見出し］"],
  ]) {
    it(name, () => {
      expect(parseInline(line)).toMatchObject([
        { type: "text", span: { start: 0, end: line.length }, value: line },
      ]);
      expect(parseLine(line).heading).toBeNull();
      expect(printInline(parseInline(line))).toBe(line);
    });
  }
});

describe("a heading line's prefix and the characters a regex's dot does not match", () => {
  const notDot = ["\r", String.fromCharCode(0x2028), String.fromCharCode(0x2029)];

  it("is not a heading line when the prefix holds \\r, U+2028 or U+2029", () => {
    for (const character of notDot) {
      expect(
        parseLine(`${character}第一章［＃「${character}第一章」は大見出し］`).heading,
      ).toBeNull();
      expect(
        parseLine(`第一${character}章［＃「第一${character}章」は中見出し］`).heading,
      ).toBeNull();
    }
  });

  it("is a heading line when the prefix holds U+0085 or U+000B", () => {
    for (const character of ["\u0085", "\u000B"]) {
      const line = parseLine(`第一${character}章［＃「第一${character}章」は小見出し］`);
      expect(line.heading?.level).toBe("small");
      expect(line.body).toEqual({ start: 0, end: 4 });
    }
  });
});

describe("annotations that are not read, in passes 3 and 4", () => {
  it("pass 3: a bouten annotation overlapping a tcy node is not read, and does not start a window", () => {
    const line = "AB［＃「B」に傍点］［＃「に傍点］」は縦中横］B［＃「B」に傍点］";
    expect(parseInline(line)).toMatchObject([
      { type: "text", span: { start: 0, end: 7 }, value: "AB［＃「B」" },
      { type: "tcy", span: { start: 7, end: 24 }, content: "に傍点］" },
      { type: "bouten", span: { start: 24, end: 34 }, content: "B" },
    ]);
  });

  it("pass 4: implicit ruby does not cross the end of an annotation that was not read", () => {
    for (const line of ["漢《よ［＃「X」に傍点］み》", "漢《よ［＃「X」は縦中横］み》"]) {
      expect(parseInline(line)).toMatchObject([{ type: "text", value: line }]);
    }
  });

  it("pass 4: but it may run across the start of one", () => {
    expect(parseInline("漢《よ［＃「X》」に傍点］")).toMatchObject([
      {
        type: "ruby",
        span: { start: 0, end: 8 },
        isExplicit: false,
        base: "漢",
        readingText: "よ［＃「X",
      },
      { type: "text", span: { start: 8, end: 13 }, value: "」に傍点］" },
    ]);
  });
});
