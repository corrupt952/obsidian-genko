import type { Manuscript } from "./manuscript";
import type { ModelPosition, Operation } from "./operations";
import { paragraphViewToSource } from "./position";
import { lineNodeOf, type Paragraph } from "./paragraph";
import type { HeadingLevel } from "../aozora/heading";
import { nodeViewText, parseInline, type InlineNode } from "../aozora/line";
import { mayHoldNotation } from "../aozora/notation";
import { headingLineSource } from "../aozora/print";

export interface SearchMatch {
  readonly from: number;
  readonly to: number;
}

export function foldCase(text: string): string {
  const length = text.length;
  for (let i = 0; i < length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x41) continue;
    if (code >= 0x3000 && code <= 0xa63f) continue;
    if (code >= 0x5b && code < 0xc0) continue;
    if (code >= 0x2000 && code <= 0x206f) continue;
    if (code >= 0xff00 && code <= 0xffef && (code < 0xff21 || code > 0xff3a)) continue;
    return foldCaseFrom(text, i);
  }
  return text;
}

function foldCaseFrom(text: string, first: number): string {
  const length = text.length;
  let out = "";
  let last = 0;
  for (let i = first; i < length;) {
    const code = text.charCodeAt(i);
    if (
      code < 0x41 ||
      (code >= 0x3000 && code <= 0xa63f) ||
      (code >= 0x5b && code < 0xc0) ||
      (code >= 0x2000 && code <= 0x206f) ||
      (code >= 0xff00 && code <= 0xffef && (code < 0xff21 || code > 0xff3a))
    ) {
      i++;
      continue;
    }
    if ((code >= 0x41 && code <= 0x5a) || (code >= 0xff21 && code <= 0xff3a)) {
      out += text.slice(last, i) + String.fromCharCode(code + 32);
      i++;
      last = i;
      continue;
    }
    let step = 1;
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < length) {
      const low = text.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) step = 2;
    }
    const character = step === 2 ? text.slice(i, i + 2) : text[i];
    const lower = character.toLowerCase();
    if (lower !== character && lower.length === step) {
      out += text.slice(last, i) + lower;
      last = i + step;
    }
    i += step;
  }
  if (last === 0) return text;
  return last < length ? out + text.slice(last) : out;
}

function isCaselessFolded(folded: string): boolean {
  for (let i = 0; i < folded.length; i++) {
    const code = folded.charCodeAt(i);
    if (code < 0x61) continue;
    if (code >= 0x3000 && code <= 0xa63f) continue;
    if (code >= 0x2000 && code <= 0x206f) continue;
    if (code >= 0x7b && code <= 0xde) continue;
    if (code >= 0xff00 && code <= 0xffef && (code < 0xff41 || code > 0xff5a)) continue;
    return false;
  }
  return true;
}

export function findMatches(manuscript: Manuscript, query: string): SearchMatch[] {
  if (!query) return [];
  const needle = foldCase(query);
  const needleLength = needle.length;
  const firstCode = needle.charCodeAt(0);
  const shouldFold = !isCaselessFolded(needle);
  const paragraphs = manuscript.paragraphs;
  const paragraphCount = paragraphs.length;
  const out: SearchMatch[] = [];

  let manuscriptOffset = 0;
  let consumedUntil = 0;

  for (let i = 0; i < paragraphCount; i++) {
    const raw = paragraphs[i].view;
    const viewLength = raw.length;
    if (viewLength === 0) continue;

    const startInParagraph =
      consumedUntil > manuscriptOffset ? consumedUntil - manuscriptOffset : 0;
    if (startInParagraph >= viewLength) {
      manuscriptOffset += viewLength;
      continue;
    }

    const foldedView = shouldFold ? foldCase(raw) : raw;
    let localPosition = startInParagraph;

    if (viewLength - localPosition >= needleLength) {
      let at = foldedView.indexOf(needle, localPosition);
      while (at >= 0) {
        const matchStart = manuscriptOffset + at;
        const matchEnd = matchStart + needleLength;
        out.push({ from: matchStart, to: matchEnd });
        localPosition = at + needleLength;
        consumedUntil = matchEnd;
        if (viewLength - localPosition < needleLength) break;
        at = foldedView.indexOf(needle, localPosition);
      }
    }

    if (needleLength > 1 && i + 1 < paragraphCount) {
      const tailStart = Math.max(localPosition, viewLength - (needleLength - 1));
      let tailAt = foldedView.indexOf(needle[0], tailStart);
      while (tailAt >= 0) {
        if (matchesAcross(paragraphs, i, tailAt, foldedView, needle, shouldFold, firstCode)) {
          const matchStart = manuscriptOffset + tailAt;
          const matchEnd = matchStart + needleLength;
          out.push({ from: matchStart, to: matchEnd });
          consumedUntil = matchEnd;
          break;
        }
        tailAt = foldedView.indexOf(needle[0], tailAt + 1);
      }
    }

    manuscriptOffset += viewLength;
  }

  return out;
}

function matchesAcross(
  paragraphs: readonly Paragraph[],
  firstIndex: number,
  startOffset: number,
  firstView: string,
  needle: string,
  shouldFold: boolean,
  firstCode: number,
): boolean {
  if (firstView.charCodeAt(startOffset) !== firstCode) return false;
  const needleLength = needle.length;
  const firstRemainder = firstView.length - startOffset;
  for (let k = 1; k < firstRemainder; k++) {
    if (firstView.charCodeAt(startOffset + k) !== needle.charCodeAt(k)) return false;
  }
  let matched = firstRemainder;
  for (let j = firstIndex + 1; j < paragraphs.length && matched < needleLength; j++) {
    const raw = paragraphs[j].view;
    if (raw.length === 0) continue;
    const nextView = shouldFold ? foldCase(raw) : raw;
    const take = Math.min(nextView.length, needleLength - matched);
    for (let k = 0; k < take; k++) {
      if (nextView.charCodeAt(k) !== needle.charCodeAt(matched + k)) return false;
    }
    matched += take;
  }
  return matched === needleLength;
}

export function matchAtOrAfter(matches: readonly SearchMatch[], offset: number): number {
  let low = 0;
  let high = matches.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (matches[middle].from < offset) low = middle + 1;
    else high = middle;
  }
  return low < matches.length ? low : 0;
}

export function viewStarts(manuscript: Manuscript): number[] {
  const paragraphs = manuscript.paragraphs;
  const n = paragraphs.length;
  const starts: number[] = [];
  let viewOffset = 0;
  for (let i = 0; i < n; i++) {
    starts.push(viewOffset);
    viewOffset += paragraphs[i].viewLength;
  }
  starts.push(viewOffset);
  return starts;
}

function paragraphOf(
  starts: readonly number[],
  viewOffset: number,
  includesEnd: boolean,
  maxIndex = starts.length - 2,
): number {
  let low = 0;
  let high = maxIndex;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (includesEnd ? starts[middle + 1] >= viewOffset : starts[middle + 1] > viewOffset)
      high = middle;
    else low = middle + 1;
  }
  return low;
}

export function matchSelection(
  manuscript: Manuscript,
  starts: readonly number[],
  match: SearchMatch,
): { anchor: ModelPosition; head: ModelPosition } {
  const position = (viewOffset: number, includesEnd: boolean): ModelPosition => {
    const i = paragraphOf(starts, viewOffset, includesEnd);
    const paragraph = manuscript.paragraphs[i];
    return {
      id: paragraph.id,
      sourceOffset: paragraphViewToSource(paragraph, viewOffset - starts[i]),
      association: 1,
    };
  };
  return { anchor: position(match.from, false), head: position(match.to, true) };
}

export function matchPieces(
  starts: readonly number[],
  match: SearchMatch,
  maxIndex = starts.length - 2,
): { index: number; from: number; to: number }[] {
  const first = paragraphOf(starts, match.from, false, maxIndex);
  const last =
    match.to <= starts[first + 1]
      ? first
      : Math.max(first, paragraphOf(starts, match.to, true, maxIndex));
  if (first === last) {
    const from = match.from - starts[first];
    const to = match.to - starts[first];
    return to > from ? [{ index: first, from, to }] : [];
  }
  const out: { index: number; from: number; to: number }[] = [];
  for (let i = first; i <= last; i++) {
    const from = Math.max(match.from, starts[i]) - starts[i];
    const to = Math.min(match.to, starts[i + 1]) - starts[i];
    if (to > from) out.push({ index: i, from, to });
  }
  return out;
}

interface Line {
  readonly id: number;
  body: string;
  nodes: readonly InlineNode[] | null;
  heading: HeadingLevel | null;
}

function lineOf(manuscript: Manuscript, index: number): Line {
  const paragraph = manuscript.paragraphs[index];
  if (!mayHoldNotation(paragraph.source)) {
    return { id: paragraph.id, body: paragraph.source, nodes: null, heading: null };
  }
  const node = lineNodeOf(paragraph);
  const body =
    node.body.start === 0 && node.body.end === paragraph.source.length
      ? paragraph.source
      : paragraph.source.slice(node.body.start, node.body.end);
  return {
    id: paragraph.id,
    body,
    nodes: node.body.start === 0 ? node.children : null,
    heading: node.heading?.level ?? null,
  };
}

function nodesOfLine(line: Line): readonly InlineNode[] {
  if (line.nodes === null) line.nodes = parseInline(line.body);
  return line.nodes;
}

function cutPrefix(line: Line, viewOffset: number): string {
  const body = line.body;
  if (viewOffset <= 0) return "";
  if (!mayHoldNotation(body)) return body.slice(0, viewOffset);
  const nodes = nodesOfLine(line);
  let accumulated = 0;
  for (let i = 0; i < nodes.length; i++) {
    const inlineNode = nodes[i];
    const length = inlineNode.shown.end - inlineNode.shown.start;
    const end = accumulated + length;
    if (end <= viewOffset) {
      accumulated = end;
      continue;
    }
    if (accumulated >= viewOffset) return body.slice(0, inlineNode.span.start);
    if (inlineNode.type === "text")
      return body.slice(0, inlineNode.span.start + (viewOffset - accumulated));
    return (
      body.slice(0, inlineNode.span.start) +
      nodeViewText(inlineNode).slice(0, viewOffset - accumulated)
    );
  }
  return body;
}

function cutSuffix(line: Line, viewOffset: number): string {
  const body = line.body;
  if (!mayHoldNotation(body)) return body.slice(viewOffset);
  const nodes = nodesOfLine(line);
  let accumulated = 0;
  for (let i = 0; i < nodes.length; i++) {
    const inlineNode = nodes[i];
    const length = inlineNode.shown.end - inlineNode.shown.start;
    const end = accumulated + length;
    if (end <= viewOffset) {
      accumulated = end;
      continue;
    }
    if (accumulated >= viewOffset) return body.slice(inlineNode.span.start);
    if (inlineNode.type === "text")
      return body.slice(inlineNode.span.start + (viewOffset - accumulated));
    return (
      nodeViewText(inlineNode).slice(viewOffset - accumulated) + body.slice(inlineNode.span.end)
    );
  }
  return "";
}

function lineSource(line: Line): string {
  return line.heading ? headingLineSource(line.body, line.heading) : line.body;
}

export function replaceOperations(
  manuscript: Manuscript,
  matches: readonly SearchMatch[],
  insert: string,
): Operation[] {
  if (matches.length === 0) return [];
  const starts = viewStarts(manuscript);
  const lines = new Map<number, Line>();
  const removedIndices: number[] = [];
  const get = (i: number): Line => {
    let line = lines.get(i);
    if (!line) lines.set(i, (line = lineOf(manuscript, i)));
    return line;
  };
  let searchBound = manuscript.paragraphs.length - 1;
  for (let k = matches.length - 1; k >= 0; k--) {
    const pieces = matchPieces(starts, matches[k], searchBound);
    if (pieces.length === 0) continue;
    const first = pieces[0];
    const last = pieces[pieces.length - 1];
    searchBound = last.index;
    const head = get(first.index);
    const tail = first.index === last.index ? head : get(last.index);
    const suffix = cutSuffix(tail, last.to);
    const prefix = cutPrefix(head, first.from);
    head.body = prefix + insert + suffix;
    head.nodes = null;
    for (let i = first.index + 1; i <= last.index; i++) {
      removedIndices.push(i);
      lines.delete(i);
    }
  }
  const operations: Operation[] = [];
  const indices = [...lines.keys()].sort((a, b) => a - b);
  for (let k = 0; k < indices.length; k++) {
    const i = indices[k];
    const line = lines.get(i)!;
    const paragraph = manuscript.paragraphs[i];
    const source = lineSource(line);
    if (source !== paragraph.source) {
      operations.push({
        type: "replaceText",
        id: paragraph.id,
        from: 0,
        to: paragraph.source.length,
        insert: source,
      });
    }
  }
  if (removedIndices.length > 0) {
    removedIndices.sort((a, b) => a - b);
    let runStart = 0;
    for (let k = 1; k <= removedIndices.length; k++) {
      if (k < removedIndices.length && removedIndices[k] === removedIndices[k - 1] + 1) continue;
      const ids: number[] = [];
      for (let at = runStart; at < k; at++) ids.push(manuscript.paragraphs[removedIndices[at]].id);
      operations.push({ type: "removeParagraphs", ids });
      runStart = k;
    }
  }
  return operations;
}
