import type { HeadingLevel } from "../aozora/heading";
import { HEADING_INDENT } from "../model/manuscript-paper";
import type { Paragraph } from "../model/paragraph";

export type LineBreak = "strict" | "normal" | "loose" | "anywhere";

export type PaperKind = "plain" | "manuscript";

export interface Typesetting {
  fontFamily: string;
  fontSize: number;
  lineBreak: LineBreak;
  paper: PaperKind;
}

export type HeadingTypesetting = Record<`${HeadingLevel}FontFamily`, string> &
  Record<`${HeadingLevel}Scale`, number>;

export const LINE_HEIGHT = 2;

export const PAGE_PADDING_PX = 32;

export const HEADING_SHAPE: Record<HeadingLevel, { lines: number; indent: number }> = {
  large: { lines: 4, indent: HEADING_INDENT.large },
  mid: { lines: 3, indent: HEADING_INDENT.mid },
  small: { lines: 2, indent: HEADING_INDENT.small },
};

export const DEFAULT_HEADINGS: HeadingTypesetting = {
  largeFontFamily: "",
  largeScale: 1.5,
  midFontFamily: "",
  midScale: 1.3,
  smallFontFamily: "",
  smallScale: 1.1,
};

export function typesettingProperties(
  typesetting: Typesetting,
  headings: HeadingTypesetting,
): Record<string, string> {
  const properties: Record<string, string> = {
    "--genko-font-family": typesetting.fontFamily,
    "--genko-font-size": `${typesetting.fontSize}px`,
    "--genko-line-break": typesetting.lineBreak,
    "--genko-line-height": String(LINE_HEIGHT),
    "--genko-page-padding": `${PAGE_PADDING_PX}px`,
  };
  for (const level of Object.keys(HEADING_SHAPE) as HeadingLevel[]) {
    const shape = HEADING_SHAPE[level];
    const fontFamily = headings[`${level}FontFamily`].trim();
    properties[`--genko-heading-${level}-font-family`] = fontFamily || typesetting.fontFamily;
    properties[`--genko-heading-${level}-scale`] = String(headings[`${level}Scale`]);
    properties[`--genko-heading-${level}-lines`] = String(shape.lines);
    properties[`--genko-heading-${level}-indent`] = String(shape.indent);
  }
  return properties;
}

export function estimateWidth(
  paragraph: Paragraph,
  viewHeight: number,
  fontSize: number,
  headings: HeadingTypesetting = DEFAULT_HEADINGS,
): number {
  const height = Math.max(fontSize, (viewHeight || 600) - 2 * PAGE_PADDING_PX);
  const level = paragraph.heading;
  const shape = level ? HEADING_SHAPE[level] : null;
  const characterSize = fontSize * (level ? headings[`${level}Scale`] : 1);
  const column = (shape?.lines ?? 1) * LINE_HEIGHT * fontSize;
  const usable = height - (shape ? shape.indent * fontSize : 0);
  const perColumn = Math.max(1, Math.floor(usable / characterSize));
  return Math.max(1, Math.ceil(paragraph.viewLength / perColumn)) * column;
}
