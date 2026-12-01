// @vitest-environment happy-dom
import { describe, it, expect } from "vitest";
import { makeParagraph, viewTextOf } from "../model/paragraph";
import { renderParagraph } from "./render";
import { domPointToView, viewToDomPoint } from "./dom-position";

const host = document.createElement("div");
const LINES = [
  "",
  "吾輩は猫",
  "前｜東京《とうきょう》後",
  "東京《とうきょう》",
  "AB［＃「AB」は縦中横］強調［＃「強調」に傍点］",
  "\u3000序章［＃「序章」は大見出し］",
  "12［＃「12」は縦中横］月",
];

describe("dom position", () => {
  it("round-trips every visible offset of rendered paragraphs", () => {
    for (const line of LINES) {
      const paragraph = makeParagraph(0, line);
      const div = renderParagraph(paragraph, host);
      for (let viewOffset = 0; viewOffset <= viewTextOf(paragraph).length; viewOffset++) {
        const point = viewToDomPoint(div, viewOffset);
        expect(domPointToView(div, point.node, point.offset)).toBe(viewOffset);
      }
    }
  });

  it("puts a boundary after an annotation outside the element", () => {
    const div = renderParagraph(makeParagraph(0, "前｜東京《とうきょう》後"), host);
    const point = viewToDomPoint(div, 3);
    expect(point.node.nodeType).toBe(Node.TEXT_NODE);
    expect(point.node.parentNode).toBe(div);
    expect(point.node.textContent).toBe("後");
    expect(point.offset).toBe(0);

    const end = renderParagraph(makeParagraph(0, "東京《とうきょう》"), host);
    expect(viewToDomPoint(end, 2)).toEqual({ node: end, offset: 1 });
  });

  it("ignores zero-width spaces and clamps points outside the paragraph", () => {
    const div = renderParagraph(makeParagraph(0, "あい"), host);
    div.firstChild!.textContent = "\u200Bあい";
    expect(domPointToView(div, div.firstChild!, 3)).toBe(2);
    const other = document.createElement("div");
    host.append(div, other);
    expect(domPointToView(div, other, 0)).toBe(2);
  });
});
