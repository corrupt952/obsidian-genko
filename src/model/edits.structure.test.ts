import { describe, it, expect } from "vitest";
import { Manuscript } from "./manuscript";
import {
  emptyRubyJustClosed,
  joinOperations,
  lineDiffOperations,
  splitOperations,
  textDiff,
} from "./edits";
import { headingLineSource } from "../aozora/print";

function applied(manuscript: Manuscript, operations: ReturnType<typeof splitOperations>): string[] {
  manuscript.apply({ operations, origin: "input" });
  return manuscript.paragraphs.map((paragraph) => paragraph.source);
}

describe("splitOperations", () => {
  it("a plain paragraph splits in two at that position", () => {
    const manuscript = Manuscript.load("あいうえ");
    const id = manuscript.paragraphs[0].id;

    const lines = applied(
      manuscript,
      splitOperations(manuscript, { id, sourceOffset: 2, association: 1 }, 1000),
    );

    expect(lines).toEqual(["あい", "うえ"]);
  });

  it("splitting inside a heading's text gives a same-level heading, then a plain paragraph", () => {
    const manuscript = Manuscript.load(headingLineSource("第一章", "mid"));
    const paragraph = manuscript.paragraphs[0];
    const bodyStart = paragraph.source.indexOf("第一章");

    const lines = applied(
      manuscript,
      splitOperations(
        manuscript,
        { id: paragraph.id, sourceOffset: bodyStart + 2, association: 1 },
        1000,
      ),
    );

    expect(lines).toEqual([headingLineSource("第一", "mid"), "章"]);
  });

  it("splitting at the start of a heading's text leaves an empty line, heading moves down", () => {
    const source = headingLineSource("第一章", "mid");
    const manuscript = Manuscript.load(source);
    const paragraph = manuscript.paragraphs[0];
    const bodyStart = paragraph.source.indexOf("第一章");

    const lines = applied(
      manuscript,
      splitOperations(
        manuscript,
        { id: paragraph.id, sourceOffset: bodyStart, association: 1 },
        1000,
      ),
    );

    expect(lines).toEqual(["", source]);
  });
});

describe("joinOperations", () => {
  it("plain paragraphs join as they are", () => {
    const manuscript = Manuscript.load("あい\nうえ");
    const [previous, next] = manuscript.paragraphs;

    const lines = applied(manuscript, joinOperations(previous, next));

    expect(lines).toEqual(["あいうえ"]);
  });

  it("joining a plain paragraph onto a heading joins the texts and keeps its level", () => {
    const manuscript = Manuscript.load(`${headingLineSource("第一", "large")}\n章`);
    const [previous, next] = manuscript.paragraphs;

    const lines = applied(manuscript, joinOperations(previous, next));

    expect(lines).toEqual([headingLineSource("第一章", "large")]);
  });

  it("joining a heading onto a plain paragraph joins only the heading's text", () => {
    const manuscript = Manuscript.load(`前\n${headingLineSource("第一章", "small")}`);
    const [previous, next] = manuscript.paragraphs;

    const lines = applied(manuscript, joinOperations(previous, next));

    expect(lines).toEqual(["前第一章"]);
  });
});

describe("lineDiffOperations", () => {
  it("the same lines do nothing", () => {
    const manuscript = Manuscript.load("一\n二\n三");

    const operations = lineDiffOperations(manuscript, ["一", "二", "三"]);

    expect(operations).toEqual([]);
  });

  const cases: [string, string, string[]][] = [
    ["a middle line changes", "一\n二\n三", ["一", "弐", "三"]],
    ["a line is added", "一\n三", ["一", "二", "三"]],
    ["a line is removed", "一\n二\n三", ["一", "三"]],
    ["a line is added at the start", "二\n三", ["一", "二", "三"]],
    ["the last line is removed", "一\n二\n三", ["一", "二"]],
    ["every line changes", "一\n二", ["甲", "乙", "丙"]],
    ["the text becomes empty", "一\n二", [""]],
  ];
  for (const [name, before, after] of cases) {
    it(`when ${name}, applying gives the new lines`, () => {
      const manuscript = Manuscript.load(before);

      const lines = applied(manuscript, lineDiffOperations(manuscript, after));

      expect(lines).toEqual(after);
    });
  }

  it("unchanged lines before and after keep their paragraph ids", () => {
    const manuscript = Manuscript.load("一\n二\n三");
    const [first, , last] = manuscript.paragraphs.map((paragraph) => paragraph.id);

    manuscript.apply({
      operations: lineDiffOperations(manuscript, ["一", "弐", "参", "三"]),
      origin: "external",
    });

    const ids = manuscript.paragraphs.map((paragraph) => paragraph.id);
    expect([ids[0], ids[ids.length - 1]]).toEqual([first, last]);
  });

  it("a changed line keeps its id and gets new content", () => {
    const manuscript = Manuscript.load("一\n二\n三");
    const middle = manuscript.paragraphs[1].id;

    manuscript.apply({
      operations: lineDiffOperations(manuscript, ["一", "弐", "三"]),
      origin: "external",
    });

    expect(manuscript.paragraphs[1].id).toBe(middle);
  });
});

describe("textDiff", () => {
  it("an insertion is one edit replacing the empty range at the insert position", () => {
    expect(textDiff(7, "あいう", "あいXう")).toEqual({
      type: "replaceText",
      id: 7,
      from: 2,
      to: 2,
      insert: "X",
    });
  });

  it("a deletion is one edit emptying the removed range", () => {
    expect(textDiff(7, "あいう", "あう")).toEqual({
      type: "replaceText",
      id: 7,
      from: 1,
      to: 2,
      insert: "",
    });
  });

  it("a replacement covers only the range left after removing the common prefix and suffix", () => {
    expect(textDiff(7, "あいうえ", "あXYえ")).toEqual({
      type: "replaceText",
      id: 7,
      from: 1,
      to: 3,
      insert: "XY",
    });
  });

  it("an insertion into a run of the same character still applies to the new text", () => {
    const before = "ああああ";
    const after = "あああああ";

    const operation = textDiff(1, before, after);

    const result =
      operation.type === "replaceText"
        ? before.slice(0, operation.from) + operation.insert + before.slice(operation.to)
        : null;
    expect(result).toBe(after);
  });
});

describe("emptyRubyJustClosed", () => {
  it("closing an empty ruby reading returns the position between its brackets", () => {
    const manuscript = Manuscript.load("｜漢字《》");
    const id = manuscript.paragraphs[0].id;
    const end = manuscript.paragraphs[0].source.length;
    const operations = [
      { type: "replaceText" as const, id, from: end - 1, to: end - 1, insert: "》" },
    ];

    const position = emptyRubyJustClosed(manuscript, operations, {
      anchor: { id, sourceOffset: end, association: 1 },
      head: { id, sourceOffset: end, association: 1 },
    });

    expect(position).toEqual({ id, sourceOffset: end - 1, association: 1 });
  });

  it("a ruby with a reading gives null", () => {
    const manuscript = Manuscript.load("｜漢字《かんじ》");
    const id = manuscript.paragraphs[0].id;
    const end = manuscript.paragraphs[0].source.length;
    const operations = [
      { type: "replaceText" as const, id, from: end - 1, to: end - 1, insert: "》" },
    ];

    const position = emptyRubyJustClosed(manuscript, operations, {
      anchor: { id, sourceOffset: end, association: 1 },
      head: { id, sourceOffset: end, association: 1 },
    });

    expect(position).toBeNull();
  });

  it("a selection range gives null", () => {
    const manuscript = Manuscript.load("｜漢字《》");
    const id = manuscript.paragraphs[0].id;
    const end = manuscript.paragraphs[0].source.length;
    const operations = [
      { type: "replaceText" as const, id, from: end - 1, to: end - 1, insert: "》" },
    ];

    const position = emptyRubyJustClosed(manuscript, operations, {
      anchor: { id, sourceOffset: 0, association: 1 },
      head: { id, sourceOffset: end, association: 1 },
    });

    expect(position).toBeNull();
  });

  it("an edit that does not type the closing reading bracket gives null", () => {
    const manuscript = Manuscript.load("｜漢字《》");
    const id = manuscript.paragraphs[0].id;
    const end = manuscript.paragraphs[0].source.length;
    const operations = [{ type: "replaceText" as const, id, from: 0, to: 0, insert: "あ" }];

    const position = emptyRubyJustClosed(manuscript, operations, {
      anchor: { id, sourceOffset: end, association: 1 },
      head: { id, sourceOffset: end, association: 1 },
    });

    expect(position).toBeNull();
  });

  it("lineDiffOperations skips unchanged lines between two distant edits", () => {
    const manuscript = Manuscript.load("一\n二\n三\n四\n五");
    const operations = lineDiffOperations(manuscript, ["一改", "二", "三", "四", "五改"]);
    expect(operations).toEqual([
      { type: "replaceText", id: manuscript.paragraphs[0].id, from: 0, to: 1, insert: "一改" },
      { type: "replaceText", id: manuscript.paragraphs[4].id, from: 0, to: 1, insert: "五改" },
    ]);
    manuscript.apply({ operations, origin: "external" });
    expect(manuscript.serialize()).toBe("一改\n二\n三\n四\n五改");
  });
});
