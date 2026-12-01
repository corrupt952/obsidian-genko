import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { MANUSCRIPTS } from "./__fixtures__/manuscripts";
import { Manuscript } from "./model/manuscript";
import { viewTextOf } from "./model/paragraph";

interface Outputs {
  paragraphs: number;
  chars: number;
  charCount: number;
  headings: [string, string, number, number][];
  viewTextSha256: string;
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

function outputs(text: string): Outputs {
  const manuscript = Manuscript.load(text);
  return {
    paragraphs: manuscript.length,
    chars: text.length,
    charCount: manuscript.totalViewLength(),
    headings: manuscript
      .headings()
      .map((heading) => [heading.text, heading.level, heading.index, heading.viewOffset]),
    viewTextSha256: sha256(manuscript.paragraphs.map(viewTextOf).join("\n")),
  };
}

const BASELINE = join(__dirname, "__fixtures__", "baseline.json");

describe("manuscript baseline", () => {
  const baseline = JSON.parse(readFileSync(BASELINE, "utf-8")) as Record<string, Outputs>;

  for (const [name, make] of Object.entries(MANUSCRIPTS)) {
    it(`reads ${name} as recorded`, () => {
      expect(outputs(make())).toEqual(baseline[name]);
    });
  }
});
