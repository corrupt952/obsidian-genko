import {
  ANNOTATION_OPEN,
  EXPLICIT_RUBY_MARK,
  EXPLICIT_RUBY_MARK_HALF,
  READING_OPEN,
  isKanji,
  readAnnotation,
  readExplicitRuby,
  readHeadingAtEnd,
  readReading,
  trimSpaces,
  trimmedSpan,
  type AnnotationRead,
  type HeadingLevel,
  type Span,
} from "./notation";

export type { Span };

export interface TextNode {
  readonly type: "text";
  readonly span: Span;
  readonly shown: Span;
  readonly value: string;
}

export interface RubyNode {
  readonly type: "ruby";
  readonly span: Span;
  readonly isExplicit: boolean;
  readonly base: string;
  readonly readingText: string;
  readonly shown: Span;
  readonly reading: Span;
}

export interface AnnotatedNode {
  readonly type: "tcy" | "bouten";
  readonly span: Span;
  readonly content: string;
  readonly shown: Span;
}

export type InlineNode = TextNode | RubyNode | AnnotatedNode;

const EMPTY_SPANS: readonly Span[] = [];
const EMPTY_NODES: readonly InlineNode[] = [];

class Nodes {
  readonly list: InlineNode[] = [];

  constructor(private readonly line: string) {}

  text(start: number, end: number): void {
    if (start >= end) return;
    const previous = this.list[this.list.length - 1];
    if (previous?.type === "text") {
      start = previous.span.start;
      this.list.pop();
    }
    const span = { start, end };
    const value = start === 0 && end === this.line.length ? this.line : this.line.slice(start, end);
    this.list.push({ type: "text", span, shown: span, value });
  }

  node(node: InlineNode): void {
    this.list.push(node);
  }
}

// Each stage reads only the text the earlier stages left:
//   1. explicit ruby over the whole line
//   2. tate-chu-yoko and bouten annotations between the rubies
//   3. each annotation becomes tcy, then bouten, when its target ends the text before it
//   4. implicit ruby (a kanji run and a reading) in the text still left
//   5. what remains is plain text
export function parseInline(line: string): InlineNode[] {
  const length = line.length;
  if (length === 0) return [];
  const hasReading = line.includes(READING_OPEN);
  const hasAnnotation = line.includes(ANNOTATION_OPEN);
  if (!hasReading && !hasAnnotation) {
    const span = { start: 0, end: length };
    return [{ type: "text", span, shown: span, value: line }];
  }
  const out = new Nodes(line);
  if (!hasReading) {
    readBetweenRubies(line, 0, length, out, false, true);
    return out.list;
  }

  let nextFull = line.indexOf(EXPLICIT_RUBY_MARK);
  let nextHalf = line.indexOf(EXPLICIT_RUBY_MARK_HALF);
  if (nextFull < 0 && nextHalf < 0) {
    readBetweenRubies(line, 0, length, out, true, hasAnnotation);
    return out.list;
  }

  let rest = 0;
  for (;;) {
    let i: number;
    if (nextFull >= 0 && (nextHalf < 0 || nextFull <= nextHalf)) i = nextFull;
    else if (nextHalf >= 0) i = nextHalf;
    else break;

    const ruby = readExplicitRuby(line, i);
    if (ruby === null) {
      if (nextFull === i) nextFull = line.indexOf(EXPLICIT_RUBY_MARK, i + 1);
      if (nextHalf === i) nextHalf = line.indexOf(EXPLICIT_RUBY_MARK_HALF, i + 1);
      continue;
    }
    readBetweenRubies(line, rest, i, out, true, hasAnnotation);
    out.node({
      type: "ruby",
      span: ruby.span,
      isExplicit: true,
      base: line.slice(ruby.base.start, ruby.base.end),
      readingText: line.slice(ruby.reading.start, ruby.reading.end),
      shown: ruby.base,
      reading: ruby.reading,
    });
    rest = ruby.span.end;
    if (nextFull >= 0 && nextFull < rest) nextFull = line.indexOf(EXPLICIT_RUBY_MARK, rest);
    if (nextHalf >= 0 && nextHalf < rest) nextHalf = line.indexOf(EXPLICIT_RUBY_MARK_HALF, rest);
  }
  readBetweenRubies(line, rest, length, out, true, hasAnnotation);
  return out.list;
}

function readBetweenRubies(
  line: string,
  start: number,
  end: number,
  out: Nodes,
  hasReading: boolean,
  hasAnnotation: boolean,
): void {
  if (start >= end) return;
  if (!hasAnnotation) {
    if (hasReading) readImplicitRuby(line, start, end, out);
    else out.text(start, end);
    return;
  }

  let tcy: AnnotationRead[] | null = null;
  let bouten: AnnotationRead[] | null = null;
  let at = line.indexOf(ANNOTATION_OPEN, start);
  while (at >= 0 && at < end) {
    const read = readAnnotation(line, at, end);
    if (read?.kind === "tcy") {
      (tcy ??= []).push(read);
      at = line.indexOf(ANNOTATION_OPEN, read.span.end);
    } else if (read?.kind === "bouten") {
      (bouten ??= []).push(read);
      at = line.indexOf(ANNOTATION_OPEN, read.span.end);
    } else {
      at = line.indexOf(ANNOTATION_OPEN, at + 2);
    }
  }
  if (tcy === null && bouten === null) {
    if (hasReading) readImplicitRuby(line, start, end, out);
    else out.text(start, end);
    return;
  }

  const nodes: AnnotatedNode[] = [];
  const cuts: number[] = [];
  let from = start;
  if (tcy !== null) {
    for (let i = 0; i < tcy.length; i++) {
      const annotation = tcy[i];
      const node = resolve(line, annotation, from);
      if (node) nodes.push(node);
      else cuts.push(annotation.span.end);
      from = annotation.span.end;
    }
  }
  if (bouten !== null) {
    const tcyCount = nodes.length;
    from = start;
    let tcyIndex = 0;
    const tcyLength = tcy === null ? 0 : tcy.length;
    for (let i = 0; i < bouten.length; i++) {
      const annotation = bouten[i];
      for (; tcyIndex < tcyLength && tcy![tcyIndex].span.end <= annotation.span.start; tcyIndex++) {
        from = Math.max(from, tcy![tcyIndex].span.end);
      }
      let isOverlapping = false;
      for (let k = 0; k < tcyCount; k++) {
        const node = nodes[k];
        if (node.span.start < annotation.span.end && annotation.span.start < node.span.end) {
          isOverlapping = true;
          break;
        }
      }
      if (isOverlapping) continue;
      const node = resolve(line, annotation, from);
      if (node) nodes.push(node);
      else cuts.push(annotation.span.end);
      from = annotation.span.end;
    }
    if (tcyCount > 0 && nodes.length > tcyCount) {
      nodes.sort((a, b) => a.span.start - b.span.start);
    }
    if (cuts.length > 1) cuts.sort((a, b) => a - b);
  }

  let position = start;
  let cutIndex = 0;
  const emitSpan = (fromPosition: number, toPosition: number): void => {
    if (fromPosition >= toPosition) return;
    if (hasReading) readImplicitRuby(line, fromPosition, toPosition, out);
    else out.text(fromPosition, toPosition);
  };
  const readUpTo = (to: number): void => {
    for (; cutIndex < cuts.length && cuts[cutIndex] <= to; cutIndex++) {
      if (cuts[cutIndex] <= position) continue;
      emitSpan(position, cuts[cutIndex]);
      position = cuts[cutIndex];
    }
    emitSpan(position, to);
  };
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    readUpTo(node.span.start);
    out.node(node);
    position = node.span.end;
  }
  readUpTo(end);
}

function resolve(line: string, annotation: AnnotationRead, from: number): AnnotatedNode | null {
  const targetLength = annotation.target.end - annotation.target.start;
  const contentStart = annotation.span.start - targetLength;
  if (contentStart < from) return null;
  for (let k = 0; k < targetLength; k++) {
    if (line.charCodeAt(contentStart + k) !== line.charCodeAt(annotation.target.start + k))
      return null;
  }
  const content = line.slice(annotation.target.start, annotation.target.end);
  return {
    type: annotation.kind === "tcy" ? "tcy" : "bouten",
    span: { start: contentStart, end: annotation.span.end },
    content,
    shown: { start: contentStart, end: annotation.span.start },
  };
}

function kanjiRunStartBefore(line: string, limit: number, position: number): number {
  let start = position;
  while (start > limit) {
    const code = line.charCodeAt(start - 1);
    if (code >= 0xdc00 && code <= 0xdfff) {
      if (start - 2 < limit) break;
      const high = line.charCodeAt(start - 2);
      if (high < 0xd800 || high > 0xdbff) break;
      const codePoint = (high - 0xd800) * 0x400 + (code - 0xdc00) + 0x10000;
      if (!isKanji(codePoint)) break;
      start -= 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      break;
    } else {
      if (!isKanji(code)) break;
      start -= 1;
    }
  }
  return start;
}

function readImplicitRuby(line: string, start: number, end: number, out: Nodes): void {
  let plain = start;
  let open = line.indexOf(READING_OPEN, start);
  while (open >= 0 && open < end) {
    const base = kanjiRunStartBefore(line, plain, open);
    if (base < open) {
      const reading = readReading(line, open, end);
      if (reading !== null) {
        out.text(plain, base);
        out.node({
          type: "ruby",
          span: { start: base, end: reading.end + 1 },
          isExplicit: false,
          base: line.slice(base, open),
          readingText: line.slice(reading.start, reading.end),
          shown: { start: base, end: open },
          reading,
        });
        plain = reading.end + 1;
        open = line.indexOf(READING_OPEN, plain);
        continue;
      }
    }
    open = line.indexOf(READING_OPEN, open + 1);
  }
  out.text(plain, end);
}

export interface LineNode {
  readonly type: "line";
  readonly source: string;
  readonly heading: { readonly level: HeadingLevel; readonly annotation: Span } | null;
  readonly body: Span;
  readonly hidden: readonly Span[];
  readonly children: readonly InlineNode[];
}

export function parseLine(source: string): LineNode {
  const length = source.length;
  if (length === 0) {
    return {
      type: "line",
      source,
      heading: null,
      body: { start: 0, end: 0 },
      hidden: EMPTY_SPANS,
      children: EMPTY_NODES,
    };
  }
  const heading = headingLine(source);
  if (heading) return heading;
  return {
    type: "line",
    source,
    heading: null,
    body: { start: 0, end: length },
    hidden: EMPTY_SPANS,
    children: parseInline(source),
  };
}

function holdsSeparator(text: string, end: number): boolean {
  for (let i = 0; i < end; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x0d || code === 0x2028 || code === 0x2029) return true;
  }
  return false;
}

// A heading line ends with a heading annotation, and the rest without surrounding spaces displays
// exactly its target.
function headingLine(source: string): LineNode | null {
  const annotation = readHeadingAtEnd(source);
  if (annotation === null) return null;
  if (holdsSeparator(source, annotation.span.start)) return null;
  const { start, end } = trimmedSpan(source, 0, annotation.span.start);
  if (start >= end) return null;
  const bodyText = source.slice(start, end);
  const children = shift(parseInline(bodyText), start);
  const target = trimSpaces(source.slice(annotation.target.start, annotation.target.end));
  if (viewText(children) !== target) return null;
  const hidden: Span[] =
    start > 0
      ? [
          { start: 0, end: start },
          { start: end, end: source.length },
        ]
      : [{ start: end, end: source.length }];
  return {
    type: "line",
    source,
    heading: { level: annotation.kind, annotation: annotation.span },
    body: { start, end },
    hidden,
    children,
  };
}

function shift(nodes: InlineNode[], by: number): InlineNode[] {
  if (by === 0) return nodes;
  const move = (span: Span): Span => ({ start: span.start + by, end: span.end + by });
  return nodes.map((inlineNode) =>
    inlineNode.type === "ruby"
      ? {
          ...inlineNode,
          span: move(inlineNode.span),
          shown: move(inlineNode.shown),
          reading: move(inlineNode.reading),
        }
      : { ...inlineNode, span: move(inlineNode.span), shown: move(inlineNode.shown) },
  );
}

export function viewText(nodes: readonly InlineNode[]): string {
  const length = nodes.length;
  if (length === 0) return "";
  if (length === 1) return nodeViewText(nodes[0]);
  let out = "";
  for (let i = 0; i < length; i++) out += nodeViewText(nodes[i]);
  return out;
}

export function nodeViewText(node: InlineNode): string {
  switch (node.type) {
    case "text":
      return node.value;
    case "ruby":
      return node.base;
    case "tcy":
    case "bouten":
      return node.content;
  }
}
