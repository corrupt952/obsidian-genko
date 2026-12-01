// @vitest-environment node
import { describe, expect, it } from "vitest";
import { Paper } from "./paper";

const FONT_SIZE = 20;
const LINE = 40;
const paper = new Paper(FONT_SIZE, 0);

function slots(pages: number): number[] {
  const starts: number[] = [];
  for (let page = 0; page < pages; page++) {
    for (let k = 0; k < 20; k++) {
      const spine = k >= 10 ? paper.spine : 0;
      starts.push(page * paper.period + paper.side + k * LINE + spine);
    }
  }
  return starts;
}

describe("Paper", () => {
  it("has ten lines on each side of the spine, in a frame 20 cells high", () => {
    expect(paper.half).toBe(10 * LINE);
    expect(paper.frameWidth).toBe(20 * LINE + paper.spine);
    expect(paper.frameHeight).toBe(20 * paper.cell);
    expect(paper.sheetWidth).toBe(paper.frameWidth + paper.side * 2);
    expect(paper.period).toBeGreaterThan(paper.sheetWidth);
  });

  it("leaves room for the reading between cells larger than the characters", () => {
    expect(paper.cell).toBeGreaterThan(FONT_SIZE);
    const ratio = (paper.line - paper.cell) / paper.cell;
    expect(ratio).toBeGreaterThan(0.4);
    expect(ratio).toBeLessThan(0.55);
  });

  it("puts every line of text in its place on the sheets, and back", () => {
    slots(4).forEach((start, k) => {
      expect(paper.toSheet((k + 1) * LINE)).toBe(start + LINE);
      expect(paper.toText(start)).toBe(k * LINE);
      expect(paper.toText(start + LINE)).toBe((k + 1) * LINE);
      expect(paper.toText(start + LINE / 2)).toBe(k * LINE + LINE / 2);
    });
    expect(paper.toSheet(0)).toBe(0);
  });

  it("takes everywhere between the lines for the edge of the text", () => {
    const { side, half, spine, frameWidth, period } = paper;
    for (const inside of [0, side / 2, side]) expect(paper.toText(inside)).toBe(0);
    for (const inside of [side + half, side + half + spine / 2, side + half + spine])
      expect(paper.toText(inside)).toBe(half);
    for (const inside of [side + frameWidth, period - 1, period, period + side])
      expect(paper.toText(inside)).toBe(half * 2);
  });

  it("turns the page after 20 lines", () => {
    const pages = [0, 1, 20, 21, 40, 41].map((lines) => paper.pageOf(lines * LINE));
    expect(pages).toEqual([0, 0, 0, 1, 1, 2]);
  });

  it("is as wide as its sheets without a desk after the last", () => {
    expect(paper.sheetsWidth(1)).toBe(paper.sheetWidth);
    expect(paper.sheetsWidth(3)).toBe(paper.period * 2 + paper.sheetWidth);
  });

  it("keeps text out of everything but the lines", () => {
    const pages = [4, 5, 7];
    const width = paper.period * 4;
    const corners = paper
      .bandsShape(pages)
      .replace(/^polygon\(|\)$/g, "")
      .split(", ")
      .map((point) => parseFloat(point));
    const bands: [number, number][] = [];
    for (let k = 0; k < corners.length; k += 4)
      bands.push([width - corners[k], width - corners[k + 2]]);
    const isInBand = (at: number) => bands.some(([from, to]) => from <= at && at < to);
    for (const page of pages) {
      const start = (page - 4) * paper.period;
      const lines = slots(1).map((at) => start + at);
      for (let at = start; at < start + paper.period; at += LINE)
        expect(isInBand(at)).toBe(!lines.includes(at));
    }
    expect(isInBand(paper.period * 2 + paper.side)).toBe(false);
  });

  it("fits a whole sheet in the view, narrowing the margins before the characters", () => {
    const sizes = [2000, 700, 620, 590, 500, 300].map((height) => new Paper(FONT_SIZE, height));
    expect(sizes.map((each) => each.fontSize)).toEqual([20, 20, 20, 20, 17, 9]);
    expect(sizes[0].top).toBe(paper.top);
    expect(sizes[2].top).toBeLessThan(paper.top);
    for (const [k, height] of [2000, 700, 620, 590, 500, 300].entries())
      expect(sizes[k].sheetHeight).toBeLessThanOrEqual(height);
  });
});
