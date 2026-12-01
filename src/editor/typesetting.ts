import type { HeadingLevel } from "../aozora/heading";
import type { Paragraph } from "../model/paragraph";

export type LineBreak = "strict" | "normal" | "loose" | "anywhere";

export interface Typesetting {
  fontFamily: string;
  fontSize: number;
  lineBreak: LineBreak;
}

export const LINE_HEIGHT = 2;

export const PAGE_PADDING_PX = 32;

export const HEADING_SHAPE: Record<HeadingLevel, { scale: number; lines: number; indent: number }> =
  {
    large: { scale: 1.5, lines: 4, indent: 3 },
    mid: { scale: 1.3, lines: 3, indent: 5 },
    small: { scale: 1.1, lines: 2, indent: 7 },
  };

export function typesettingProperties(typesetting: Typesetting): Record<string, string> {
  const properties: Record<string, string> = {
    "--genko-font-family": typesetting.fontFamily,
    "--genko-font-size": `${typesetting.fontSize}px`,
    "--genko-line-break": typesetting.lineBreak,
    "--genko-line-height": String(LINE_HEIGHT),
    "--genko-page-padding": `${PAGE_PADDING_PX}px`,
  };
  for (const [level, shape] of Object.entries(HEADING_SHAPE)) {
    properties[`--genko-heading-${level}-scale`] = String(shape.scale);
    properties[`--genko-heading-${level}-lines`] = String(shape.lines);
    properties[`--genko-heading-${level}-indent`] = String(shape.indent);
  }
  return properties;
}

export function estimateWidth(paragraph: Paragraph, viewHeight: number, fontSize: number): number {
  const height = Math.max(fontSize, (viewHeight || 600) - 2 * PAGE_PADDING_PX);
  const shape = paragraph.heading ? HEADING_SHAPE[paragraph.heading] : null;
  const characterSize = fontSize * (shape?.scale ?? 1);
  const column = (shape?.lines ?? 1) * LINE_HEIGHT * fontSize;
  const usable = height - (shape ? shape.indent * fontSize : 0);
  const perColumn = Math.max(1, Math.floor(usable / characterSize));
  return Math.max(1, Math.ceil(paragraph.viewLength / perColumn)) * column;
}
