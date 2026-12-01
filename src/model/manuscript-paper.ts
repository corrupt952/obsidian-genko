import type { HeadingLevel } from "../aozora/heading";

export const COLUMN_CHARACTERS = 20;

export const PAGE_LINES = 20;

export const HEADING_INDENT: Record<HeadingLevel, number> = { large: 3, mid: 5, small: 7 };

export function paperLines(viewLength: number, heading: HeadingLevel | null): number {
  const characters = COLUMN_CHARACTERS - (heading ? HEADING_INDENT[heading] : 0);
  return Math.max(1, Math.ceil(viewLength / characters));
}

export interface PaperLength {
  readonly pages: number;
  readonly lines: number;
}

export function paperLength(lines: number): PaperLength {
  return { pages: Math.ceil(lines / PAGE_LINES), lines };
}
