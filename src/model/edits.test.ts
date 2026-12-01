import { describe, it, expect } from "vitest";
import { Manuscript } from "./manuscript";
import { toggleHeading } from "./edits";
import type { HeadingLevel } from "../aozora/heading";

function toggled(text: string, index: number, level: HeadingLevel): Manuscript {
  const manuscript = Manuscript.load(text);
  const id = manuscript.paragraphs[index].id;
  manuscript.apply({ operations: toggleHeading(manuscript, id, level), origin: "command" });
  return manuscript;
}

describe("toggleHeading", () => {
  it("a plain paragraph becomes a heading of that level", () => {
    const manuscript = toggled("第一章\n本文", 0, "mid");

    expect(manuscript.paragraphs[0].heading).toBe("mid");
  });

  it("a heading of the same level turns back into a plain paragraph with only its text", () => {
    const heading = toggled("第一章", 0, "mid").serialize();

    const manuscript = toggled(heading, 0, "mid");

    expect({ heading: manuscript.paragraphs[0].heading, text: manuscript.serialize() }).toEqual({
      heading: null,
      text: "第一章",
    });
  });

  it("a heading of another level changes to that level", () => {
    const heading = toggled("第一章", 0, "large").serialize();

    const manuscript = toggled(heading, 0, "small");

    expect(manuscript.paragraphs[0].heading).toBe("small");
  });

  it("changing the level leaves the text as it is", () => {
    const large = toggled("第一章", 0, "large");
    const back = toggled(toggled(large.serialize(), 0, "small").serialize(), 0, "small");

    expect(back.serialize()).toBe("第一章");
  });

  it("other paragraphs stay the same", () => {
    const manuscript = toggled("前\n第一章\n後", 1, "mid");

    expect([manuscript.paragraphs[0].source, manuscript.paragraphs[2].source]).toEqual([
      "前",
      "後",
    ]);
  });

  it("an empty paragraph does not become a heading", () => {
    const manuscript = Manuscript.load("\n本文");

    const operations = toggleHeading(manuscript, manuscript.paragraphs[0].id, "mid");

    expect(operations).toEqual([]);
  });

  it("an id with no paragraph does nothing", () => {
    const manuscript = Manuscript.load("本文");

    const operations = toggleHeading(manuscript, 99999, "mid");

    expect(operations).toEqual([]);
  });
});
