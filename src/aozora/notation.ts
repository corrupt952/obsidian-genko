export type HeadingLevel = "large" | "mid" | "small";

export interface Span {
  readonly start: number;
  readonly end: number;
}

export const EXPLICIT_RUBY_MARK = "｜";
export const EXPLICIT_RUBY_MARK_HALF = "|";
export const READING_OPEN = "《";
export const READING_CLOSE = "》";
export const ANNOTATION_OPEN = "［＃";
export const ANNOTATION_CLOSE = "］";
export const TARGET_OPEN = "「";
export const TARGET_CLOSE = "」";

const CODE_RUBY_FULL = 0xff5c;
const CODE_RUBY_HALF = 0x007c;
const CODE_READING_OPEN = 0x300a;
const CODE_READING_CLOSE = 0x300b;
const CODE_ANNOTATION_OPEN_0 = 0xff3b;
const CODE_ANNOTATION_OPEN_1 = 0xff03;
const CODE_ANNOTATION_CLOSE = 0xff3d;
const CODE_TARGET_OPEN = 0x300c;
const CODE_TARGET_CLOSE = 0x300d;
const CODE_HEADING_PENULTIMATE = 0x3057; // the last kana of every heading suffix

export const ANNOTATION_SUFFIX = {
  tcy: "は縦中横",
  bouten: "に傍点",
  large: "は大見出し",
  mid: "は中見出し",
  small: "は小見出し",
} as const;

export type AnnotationKind = keyof typeof ANNOTATION_SUFFIX;

const HEADING_TAILS: readonly { readonly kind: HeadingLevel; readonly tail: string }[] = [
  { kind: "large", tail: TARGET_CLOSE + ANNOTATION_SUFFIX.large + ANNOTATION_CLOSE },
  { kind: "mid", tail: TARGET_CLOSE + ANNOTATION_SUFFIX.mid + ANNOTATION_CLOSE },
  { kind: "small", tail: TARGET_CLOSE + ANNOTATION_SUFFIX.small + ANNOTATION_CLOSE },
];

export function annotationKindOf(suffix: string): AnnotationKind | null {
  switch (suffix) {
    case ANNOTATION_SUFFIX.tcy:
      return "tcy";
    case ANNOTATION_SUFFIX.bouten:
      return "bouten";
    case ANNOTATION_SUFFIX.large:
      return "large";
    case ANNOTATION_SUFFIX.mid:
      return "mid";
    case ANNOTATION_SUFFIX.small:
      return "small";
    default:
      return null;
  }
}

export function isKanji(codePoint: number): boolean {
  if (codePoint >= 0x4e00 && codePoint <= 0x9fff) return true;
  if (codePoint < 0x3005) return false;
  if (codePoint < 0x3400) {
    return (
      codePoint === 0x3005 || // iteration mark
      codePoint === 0x3006 || // closing mark
      codePoint === 0x3007 || // ideographic zero
      codePoint === 0x3024 || // Hangzhou numeral four
      codePoint === 0x30f6 // small katakana ke
    );
  }
  return (
    codePoint <= 0x4dbf ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0x20000 && codePoint <= 0x2fa1f) ||
    (codePoint >= 0x30000 && codePoint <= 0x323af)
  );
}

function isSpaceCode(code: number): boolean {
  return code === 0x0020 || code === 0x3000;
}

export function isSpace(character: string): boolean {
  return character.length === 1 && isSpaceCode(character.charCodeAt(0));
}

export function trimmedSpan(text: string, from = 0, to = text.length): Span {
  let start = from;
  while (start < to && isSpaceCode(text.charCodeAt(start))) start++;
  let end = to;
  while (end > start && isSpaceCode(text.charCodeAt(end - 1))) end--;
  return { start, end };
}

export function trimSpaces(text: string): string {
  const { start, end } = trimmedSpan(text);
  return start === 0 && end === text.length ? text : text.slice(start, end);
}

export function mayHoldNotation(line: string): boolean {
  return line.includes(READING_OPEN) || line.includes("［");
}

export interface ExplicitRubyRead {
  readonly span: Span;
  readonly base: Span;
  readonly reading: Span;
}

export interface AnnotationRead<K extends AnnotationKind = AnnotationKind> {
  readonly span: Span;
  readonly target: Span;
  readonly kind: K;
}

export function readReading(line: string, open: number, end: number = line.length): Span | null {
  if (open >= end || line.charCodeAt(open) !== CODE_READING_OPEN) return null;
  let i = open + 1;
  while (i < end) {
    const code = line.charCodeAt(i);
    if (code === CODE_READING_CLOSE) return { start: open + 1, end: i };
    if (code === CODE_READING_OPEN) return null;
    i++;
  }
  return null;
}

// Explicit ruby: mark, base, bracketed reading.
export function readExplicitRuby(line: string, at: number): ExplicitRubyRead | null {
  const length = line.length;
  if (at >= length) return null;
  const first = line.charCodeAt(at);
  if (first !== CODE_RUBY_FULL && first !== CODE_RUBY_HALF) return null;
  let i = at + 1;
  while (i < length) {
    const code = line.charCodeAt(i);
    if (code === CODE_READING_OPEN) break;
    if (code === CODE_RUBY_FULL || code === CODE_RUBY_HALF || code === CODE_READING_CLOSE)
      return null;
    i++;
  }
  if (i === at + 1 || i >= length) return null;
  const reading = readReading(line, i, length);
  if (reading === null) return null;
  return {
    span: { start: at, end: reading.end + 1 },
    base: { start: at + 1, end: i },
    reading,
  };
}

// Forward-reference annotation: opening, bracketed target, ending, closing.
export function readAnnotation(
  line: string,
  at: number,
  end: number = line.length,
): AnnotationRead | null {
  if (
    at + 5 > end ||
    line.charCodeAt(at) !== CODE_ANNOTATION_OPEN_0 ||
    line.charCodeAt(at + 1) !== CODE_ANNOTATION_OPEN_1 ||
    line.charCodeAt(at + 2) !== CODE_TARGET_OPEN
  ) {
    return null;
  }
  const targetStart = at + 3;
  let i = targetStart;
  while (i < end) {
    const code = line.charCodeAt(i);
    if (code === CODE_TARGET_CLOSE) break;
    if (code === CODE_TARGET_OPEN) return null;
    i++;
  }
  if (i === targetStart || i >= end) return null;
  const close = line.indexOf(ANNOTATION_CLOSE, i + 1);
  if (close < 0 || close >= end) return null;
  const kind = annotationKindOf(line.slice(i + 1, close));
  if (kind === null) return null;
  return { span: { start: at, end: close + 1 }, target: { start: targetStart, end: i }, kind };
}

// Heading annotation (large, mid or small) that ends the line.
export function readHeadingAtEnd(line: string): AnnotationRead<HeadingLevel> | null {
  const length = line.length;
  if (
    length < 10 ||
    line.charCodeAt(length - 1) !== CODE_ANNOTATION_CLOSE ||
    line.charCodeAt(length - 2) !== CODE_HEADING_PENULTIMATE
  ) {
    return null;
  }
  for (let k = 0; k < HEADING_TAILS.length; k++) {
    const { kind, tail } = HEADING_TAILS[k];
    if (!line.endsWith(tail)) continue;
    const targetEnd = length - tail.length;
    const open = line.lastIndexOf(TARGET_OPEN, targetEnd - 1);
    if (open < 2 || open + 1 === targetEnd) return null;
    if (line.indexOf(TARGET_CLOSE, open + 1) !== targetEnd) return null;
    const start = open - 2;
    if (
      line.charCodeAt(start) !== CODE_ANNOTATION_OPEN_0 ||
      line.charCodeAt(start + 1) !== CODE_ANNOTATION_OPEN_1
    ) {
      return null;
    }
    return {
      span: { start, end: length },
      target: { start: open + 1, end: targetEnd },
      kind,
    };
  }
  return null;
}
