import {
  explicitRubyStartAt,
  lineSourceToView,
  lineViewToSource,
  shownEnd,
} from "../aozora/position";
import type { Manuscript } from "./manuscript";
import type { ModelPosition } from "./operations";
import { mayHoldNotation } from "../aozora/notation";
import { lineNodeOf, type Paragraph } from "./paragraph";

export function paragraphSourceToView(paragraph: Paragraph, sourceOffset: number): number {
  const local = Math.max(0, Math.min(sourceOffset, paragraph.source.length));
  if (!mayHoldNotation(paragraph.source)) return local;
  if (local >= paragraph.source.length) return paragraph.viewLength;
  return lineSourceToView(lineNodeOf(paragraph), local);
}

export function paragraphViewToSource(paragraph: Paragraph, view: number): number {
  const local = Math.max(0, Math.min(view, paragraph.viewLength));
  if (!mayHoldNotation(paragraph.source)) return local;
  const line = lineNodeOf(paragraph);
  if (local < paragraph.viewLength)
    return explicitRubyStartAt(line, local) ?? lineViewToSource(line, local);
  return paragraph.viewLength === 0 ? line.body.start : shownEnd(line);
}

export function toViewOffset(manuscript: Manuscript, position: ModelPosition): number {
  const i = manuscript.indexOf(position.id);
  if (i < 0) return 0;
  return (
    manuscript.viewStartOf(i) +
    paragraphSourceToView(manuscript.paragraphs[i], position.sourceOffset)
  );
}
