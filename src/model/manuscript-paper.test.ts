// @vitest-environment node
import { describe, expect, it } from "vitest";
import { Manuscript } from "./manuscript";

function paperOf(text: string) {
  return Manuscript.load(text).paperLength();
}

describe("the length of a manuscript on 20 by 20 paper", () => {
  it("is nothing without text", () => {
    expect(paperOf("")).toEqual({ pages: 0, lines: 0 });
    expect(paperOf("\n\n\n")).toEqual({ pages: 0, lines: 0 });
  });

  it("takes a line for every 20 characters begun", () => {
    const lines = [1, 19, 20, 21, 40, 41].map((length) => paperOf("あ".repeat(length)).lines);
    expect(lines).toEqual([1, 1, 1, 2, 2, 3]);
  });

  it("begins a page after every 20 lines", () => {
    const pages = [1, 400, 401, 800, 801].map((length) => paperOf("あ".repeat(length)).pages);
    expect(pages).toEqual([1, 1, 2, 2, 3]);
  });

  it("counts short and blank lines as lines", () => {
    expect(paperOf("あ\n\nい")).toEqual({ pages: 1, lines: 3 });
    expect(paperOf(Array.from({ length: 21 }, () => "あ").join("\n")).pages).toBe(2);
  });

  it("does not count the newline that ends the file", () => {
    expect(paperOf("あ\nい\n")).toEqual(paperOf("あ\nい"));
  });

  it("counts the characters shown, not the notation", () => {
    expect(paperOf(`｜${"漢".repeat(20)}《${"か".repeat(30)}》`).lines).toBe(1);
  });

  it("sets headings in the cells, indented by 3, 5 and 7", () => {
    const linesOf = (length: number) =>
      ["大", "中", "小"].map((level) => {
        const text = "題".repeat(length);
        return paperOf(`${text}［＃「${text}」は${level}見出し］`).lines;
      });
    expect([13, 14, 15, 16, 17, 18].map(linesOf)).toEqual([
      [1, 1, 1],
      [1, 1, 2],
      [1, 1, 2],
      [1, 2, 2],
      [1, 2, 2],
      [2, 2, 2],
    ]);
  });

  it("follows edits, undo, and a paragraph that becomes a heading", () => {
    const title = "題".repeat(18);
    const manuscript = Manuscript.load(`${title}\n本文\n`);
    const id = manuscript.paragraphs[0].id;
    const heading = manuscript.apply({
      operations: [
        { type: "replaceText", id, from: 18, to: 18, insert: `［＃「${title}」は大見出し］` },
      ],
      origin: "command",
    });
    expect(manuscript.paperLength().lines).toBe(3);
    manuscript.apply({ operations: heading.inverse, origin: "undo" });
    expect(manuscript.paperLength().lines).toBe(2);
    manuscript.apply({
      operations: [{ type: "split", id, at: 1, newId: manuscript.allocateId() }],
      origin: "input",
    });
    expect(manuscript.paperLength().lines).toBe(3);
  });
});
