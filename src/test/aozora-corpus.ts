import { parseInline, viewText } from "../aozora/line";

const SAMPLES = [
  "",
  "硯に水を差した。",
  "原稿《げんこう》",
  "｜原稿《げんこう》",
  "|原稿《げんこう》",
  "霞ヶ関《かすみがせき》と山﨑《やまざき》",
  "二〇《にじゅう》年",
  "すずり《かな》",
  "｜墨《すみ》《ぼく》",
  "No［＃「No」は縦中横］",
  "筆［＃「筆」に傍点］",
  "紙［＃「筆」に傍点］",
  "机の｜原稿《げんこう》に",
  "12［＃「12」は縦中横］月の東京《とうきょう》で強調［＃「強調」に傍点］",
  "起筆［＃「起筆」は大見出し］",
  "朝の起筆［＃「起筆」は大見出し］",
  "　第三章　目覚め［＃「　第三章　目覚め」は中見出し］",
  "《》",
  "｜《》",
  "漢字《》",
  "［＃「」は縦中横］",
  "AB［＃「AB」は縦中横］［＃「AB」は縦中横］",
  "傍点［＃「傍点」に傍点］［＃「傍点」に傍点］",
  "東京《とうきょう》［＃「東京」に傍点］",
  '<b>&amp;"</b>',
];

const FRAGMENTS = [
  "漢字",
  "東京",
  "々",
  "ヶ",
  "﨑",
  "\u{2A700}",
  "〇",
  "ひらがな",
  "カタカナ",
  "AB",
  "12",
  "a",
  "　",
  " ",
  "｜",
  "|",
  "《",
  "》",
  "《かな》",
  "《》",
  "［＃「",
  "」は縦中横］",
  "」に傍点］",
  "」は中見出し］",
  "」",
  "No［＃「No」は縦中横］",
  "筆［＃「筆」に傍点］",
  "<",
  "&",
  '"',
];

const NOTATION_CHARACTERS = new Set(["「", "」", "［", "］", "＃", "《", "》", "|", "｜", "\n"]);

function generateLines(count: number, seed = 20261005): string[] {
  let state = seed >>> 0;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  const lines: string[] = [];
  for (let i = 0; i < count; i++) {
    const n = 1 + Math.floor(next() * 8);
    let line = "";
    for (let k = 0; k < n; k++) line += FRAGMENTS[Math.floor(next() * FRAGMENTS.length)];
    if (next() < 0.3 && line.length > 0) {
      const tail = line.slice(-Math.min(line.length, 1 + Math.floor(next() * 3)));
      if ([...tail].every((character) => !NOTATION_CHARACTERS.has(character)))
        line += `［＃「${tail}」${next() < 0.5 ? "は縦中横" : "に傍点"}］`;
    }
    if (next() < 0.25 && line.trim()) {
      const target = next() < 0.5 ? line : viewText(parseInline(line));
      const level = ["大", "中", "小"][Math.floor(next() * 3)];
      const indent = next() < 0.3 ? "　" : "";
      line = `${indent}${line}［＃「${target}」は${level}見出し］`;
    }
    lines.push(line);
  }
  return lines;
}

export const CORPUS: readonly string[] = [...SAMPLES, ...generateLines(5000)];

export function violations<T>(check: (line: string) => T | null): { line: string; detail: T }[] {
  const out: { line: string; detail: T }[] = [];
  for (const line of CORPUS) {
    const detail = check(line);
    if (detail !== null) out.push({ line, detail });
  }
  return out;
}

export function canonical(line: string): string {
  let out = line;
  for (const inlineNode of parseInline(line)) {
    if (
      inlineNode.type === "ruby" &&
      inlineNode.isExplicit &&
      line[inlineNode.span.start] === "|"
    ) {
      out = `${out.slice(0, inlineNode.span.start)}｜${out.slice(inlineNode.span.start + 1)}`;
    }
  }
  return out;
}
