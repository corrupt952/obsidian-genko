// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { parseLine, viewText } from "../aozora/line";
import { makeParagraph } from "../model/paragraph";
import { canonical, violations } from "../test/aozora-corpus";
import { readParagraph, renderParagraph } from "./render";

function render(line: string): HTMLDivElement {
  return renderParagraph(makeParagraph(0, line), document.body);
}

describe("rendering the notation corpus", () => {
  it("the rendered text is the visible text", () => {
    const bad = violations((line) => {
      const dom = render(line).textContent ?? "";
      const view = viewText(parseLine(line).children);
      return view === dom ? null : { view, dom };
    });
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it("render → read back is stable and keeps the heading level", () => {
    const bad = violations((line) => {
      const level = parseLine(line).heading?.level ?? null;
      const div = render(line);
      const once = readParagraph(div);
      if (!level) return once === canonical(line) ? null : { once };
      const again = render(once);
      if (parseLine(once).heading?.level !== level || again.innerHTML !== div.innerHTML) {
        return { once };
      }
      return readParagraph(again) === once ? null : { once };
    });
    expect(bad.slice(0, 5)).toEqual([]);
  });
});
