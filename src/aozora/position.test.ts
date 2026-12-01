// @vitest-environment node
import { describe, expect, it } from "vitest";
import { parseLine } from "./line";
import { explicitRubyStartAt, lineSourceToView, lineViewToSource, shownEnd } from "./position";

const sourceToViews = (source: string) =>
  Array.from({ length: source.length + 1 }, (_, offset) =>
    lineSourceToView(parseLine(source), offset),
  );
const viewToSources = (source: string, viewLength: number) =>
  Array.from({ length: viewLength + 1 }, (_, viewOffset) =>
    lineViewToSource(parseLine(source), viewOffset),
  );

describe("lineSourceToView", () => {
  it("plain text maps one to one", () => {
    expect(sourceToViews("あいう")).toEqual([0, 1, 2, 3]);
  });

  it("explicit ruby: the ruby mark and the reading with its brackets show nothing", () => {
    expect(sourceToViews("｜東京《と》")).toEqual([0, 0, 1, 2, 2, 2, 2]);
    expect(sourceToViews("|東《と》")).toEqual([0, 0, 1, 1, 1, 1]);
  });

  it("implicit ruby: the base comes first", () => {
    expect(sourceToViews("東京《と》")).toEqual([0, 1, 2, 2, 2, 2]);
  });

  it("tcy and bouten: the content comes first", () => {
    expect(sourceToViews("AB［＃「AB」は縦中横］").slice(0, 4)).toEqual([0, 1, 2, 2]);
    expect(lineSourceToView(parseLine("春［＃「春」に傍点］"), 5)).toBe(1);
  });

  it("a heading line's spaces and annotation show nothing", () => {
    const source = "　序章［＃「序章」は大見出し］";
    expect(sourceToViews(source).slice(0, 5)).toEqual([0, 0, 1, 2, 2]);
    expect(lineSourceToView(parseLine(source), source.length)).toBe(2);
  });

  it("past the end: the visible end; an empty line: 0", () => {
    expect(lineSourceToView(parseLine("｜東《と》"), 99)).toBe(1);
    expect(lineSourceToView(parseLine(""), 0)).toBe(0);
  });
});

describe("lineViewToSource", () => {
  it("lands on the shown character (after an explicit ruby's mark)", () => {
    expect(viewToSources("前｜東京《と》後", 4)).toEqual([0, 2, 3, 7, 8]);
    expect(viewToSources("東京《と》", 2)).toEqual([0, 1, 5]);
    expect(viewToSources("AB［＃「AB」は縦中横］", 2)).toEqual([0, 1, 13]);
  });

  it("in a heading line: inside the body; past the end: the line's end", () => {
    const source = "　序章［＃「序章」は大見出し］";
    expect(viewToSources(source, 2)).toEqual([1, 2, source.length]);
  });

  it("before the start: the first shown character", () => {
    expect(lineViewToSource(parseLine("｜東《と》"), -1)).toBe(1);
  });

  it("round-trips every visible offset", () => {
    for (const source of [
      "前｜東京《とうきょう》後",
      "霞ヶ関《かすみがせき》と山﨑《やまざき》",
      "12［＃「12」は縦中横］月",
      "　｜序《じょ》章　［＃「序章」は中見出し］",
    ]) {
      const line = parseLine(source);
      const viewLength = lineSourceToView(line, source.length);
      for (let viewOffset = 0; viewOffset < viewLength; viewOffset++)
        expect(lineSourceToView(line, lineViewToSource(line, viewOffset))).toBe(viewOffset);
    }
  });
});

describe("explicitRubyStartAt and shownEnd", () => {
  it("finds the mark of an explicit ruby whose base starts at the offset", () => {
    const line = parseLine("前｜東京《と》後");
    expect(explicitRubyStartAt(line, 1)).toBe(1);
    expect(explicitRubyStartAt(line, 2)).toBeNull();
    expect(explicitRubyStartAt(parseLine("東京《と》"), 0)).toBeNull();
  });

  it("ends after the last shown character, before a heading's annotation", () => {
    expect(shownEnd(parseLine("　序章　［＃「序章」は大見出し］"))).toBe(3);
    expect(shownEnd(parseLine("東京《と》"))).toBe(5);
    expect(shownEnd(parseLine(""))).toBe(0);
  });
});
