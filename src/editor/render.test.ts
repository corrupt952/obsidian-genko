// @vitest-environment happy-dom
import { describe, it, expect } from "vitest";
import { parseInline, parseLine, viewText } from "../aozora/line";
import { headingLineSource } from "../aozora/print";
import { makeParagraph, viewTextOf } from "../model/paragraph";
import { longNovel, sampleManuscript } from "../__fixtures__/manuscripts";
import {
  HEADING_ATTRIBUTE,
  PARAGRAPH_ID_ATTRIBUTE,
  domPointToSource,
  readParagraph,
  renderParagraph,
} from "./render";

const FRAGMENTS = [
  "漢字",
  "東京",
  "ひらがな",
  "AB",
  "12",
  "\u3000",
  " ",
  "｜",
  "|",
  "《",
  "》",
  "《かな》",
  "［＃「",
  "」は縦中横］",
  "」に傍点］",
  "AB［＃「AB」は縦中横］",
  "春［＃「春」に傍点］",
  '<&"',
];

function corpus(count: number, seed: number): string[] {
  let state = seed >>> 0;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  return Array.from({ length: count }, () => {
    let line = "";
    const n = Math.floor(next() * 6);
    for (let k = 0; k < n; k++) line += FRAGMENTS[Math.floor(next() * FRAGMENTS.length)];
    if (next() < 0.2 && line.trim()) {
      const level = ["大", "中", "小"][Math.floor(next() * 3)];
      const indent = next() < 0.3 ? "\u3000" : "";
      line = `${indent}${line}［＃「${viewText(parseInline(line))}」は${level}見出し］`;
    }
    return line;
  });
}

function canonical(line: string): string {
  const node = parseLine(line);
  let out = "";
  let position = 0;
  for (const inlineNode of node.children) {
    if (inlineNode.type === "ruby" && inlineNode.isExplicit) {
      out += line.slice(position, inlineNode.span.start) + "｜";
      position = inlineNode.span.start + 1;
    }
  }
  out += line.slice(position);
  if (!node.heading) return out;
  const body = out.slice(node.body.start, node.body.end);
  return headingLineSource(body, node.heading.level);
}

describe("renderParagraph / readParagraph", () => {
  const host = document.createElement("div");
  const lines = [
    ...corpus(5000, 20261005),
    ...longNovel(400).split("\n"),
    ...sampleManuscript().split("\n"),
  ];

  it("reads back what it rendered (canonical form)", () => {
    const bad: { line: string; read: string }[] = [];
    for (const line of lines) {
      const read = readParagraph(renderParagraph(makeParagraph(1, line), host));
      if (read !== canonical(line)) bad.push({ line, read });
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it("renders exactly the visible text, ids and heading levels", () => {
    const bad: string[] = [];
    for (const [i, line] of lines.entries()) {
      const paragraph = makeParagraph(i, line);
      const div = renderParagraph(paragraph, host);
      const isMatching =
        (div.textContent ?? "") === viewTextOf(paragraph) &&
        div.getAttribute(PARAGRAPH_ID_ATTRIBUTE) === String(i) &&
        div.getAttribute(HEADING_ATTRIBUTE) === (paragraph.heading ?? null);
      if (!isMatching) bad.push(line);
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it("reads browser edits inside notation and drops emptied notation", () => {
    const div = renderParagraph(
      makeParagraph(0, "前｜東京《とうきょう》後AB［＃「AB」は縦中横］"),
      host,
    );
    const ruby = div.querySelector("ruby")!;
    ruby.textContent = "大阪";
    expect(readParagraph(div)).toBe("前｜大阪《とうきょう》後AB［＃「AB」は縦中横］");
    div.querySelector(".genko-tcy")!.textContent = "";
    expect(readParagraph(div)).toBe("前｜大阪《とうきょう》後");
    div.appendChild(document.createElement("font")).textContent = "追加";
    expect(readParagraph(div)).toBe("前｜大阪《とうきょう》後追加");
  });

  it("maps DOM points to source offsets the way readParagraph reads", () => {
    const div = renderParagraph(makeParagraph(0, "前｜東京《とうきょう》後"), host);
    const [before, ruby, after] = Array.from(div.childNodes);
    expect(domPointToSource(div, before, 1)).toBe(1);
    expect(domPointToSource(div, div, 1)).toBe(1);
    expect(domPointToSource(div, after, 0)).toBe(11);
    expect(domPointToSource(div, after, 1)).toBe(12);
    expect(domPointToSource(div, ruby.firstChild!, 1)).toBeNull();
    (before as Text).insertData(1, "​");
    expect(domPointToSource(div, before, 2)).toBe(1);
    const headingDiv = renderParagraph(makeParagraph(1, "序章［＃「序章」は大見出し］"), host);
    const textNode = headingDiv.firstChild as Text;
    textNode.insertData(0, "　");
    expect(domPointToSource(headingDiv, textNode, 0)).toBe(0);
    expect(domPointToSource(headingDiv, textNode, 2)).toBe(1);
    expect(domPointToSource(headingDiv, textNode, 3)).toBe(2);
  });

  it("renders an empty paragraph as a lone <br> that reads as empty", () => {
    const div = renderParagraph(makeParagraph(0, ""), host);
    expect(div.innerHTML).toBe("<br>");
    expect(readParagraph(div)).toBe("");
  });
});
