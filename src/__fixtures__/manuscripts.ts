import { readFileSync } from "node:fs";
import { join } from "node:path";

const PROSE = [
  "\u3000吾輩は猫である。名前はまだ無い。",
  "\u3000どこで生れたかとんと見当《けんとう》がつかぬ。",
  "\u3000何でも薄暗いじめじめした所でニャーニャー泣いていた事だけは記憶している。",
  "\u3000吾輩はここで始めて人間というものを見た。しかもあとで聞くと｜書生《しょせい》という人間中で一番獰悪《どうあく》な種族であったそうだ。",
  "\u3000この書生というのは時々我々を捕《つかま》えて煮て食うという話である。",
  "\u300012［＃「12」は縦中横］月のある日、彼は強調［＃「強調」に傍点］した。",
  "",
];

export function longNovel(paragraphs = 4700): string {
  const out: string[] = [];
  let chapter = 0;
  for (let i = 0; i < paragraphs; i++) {
    if (i % 60 === 0) {
      chapter++;
      const title = `第${chapter}章`;
      out.push(`${title}［＃「${title}」は中見出し］`);
    } else {
      out.push(PROSE[i % PROSE.length]);
    }
  }
  return out.join("\n") + "\n";
}

export function sampleManuscript(): string {
  return readFileSync(join(__dirname, "sample-manuscript.txt"), "utf-8");
}

export const MANUSCRIPTS: Record<string, () => string> = {
  longNovel: () => longNovel(),
  sample: sampleManuscript,
};
