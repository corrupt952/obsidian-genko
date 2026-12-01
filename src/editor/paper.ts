import { COLUMN_CHARACTERS, PAGE_LINES } from "../model/manuscript-paper";
import { LINE_HEIGHT } from "./typesetting";

const CELL_SCALE = 1.35;
const SIDE_LINES = 2;
const DESK_LINES = 1;
const TOP_CELLS = 3.2;
const BOTTOM_CELLS = 2.2;
const LEAST_MARGIN_CELLS = 1.6;
const LEAST_FONT_SIZE = 8;
const FISH_TAIL_CELLS = 3.5;
const FOOT_CELLS = 13.5;

function cellSize(fontSize: number): number {
  return Math.round(fontSize * CELL_SCALE);
}

// A whole sheet is always in view: a low view narrows the margins first, then the characters.
function fittingFontSize(fontSize: number, viewHeight: number): number {
  let fitting = fontSize;
  while (
    fitting > LEAST_FONT_SIZE &&
    (COLUMN_CHARACTERS + LEAST_MARGIN_CELLS) * cellSize(fitting) > viewHeight
  )
    fitting--;
  return fitting;
}

// The manuscript paper in px. Text runs through ten lines, the spine, ten lines and the margins to
// the next sheet. A text distance counts the lines only; a sheet distance counts everything. Both
// run leftward from the right edge, and the bands between the lines are whole lines wide.
export class Paper {
  readonly fontSize: number;
  readonly line: number;
  readonly cell: number;
  readonly half: number;
  readonly spine: number;
  readonly side: number;
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly top: number;
  readonly bottom: number;
  readonly sheetWidth: number;
  readonly sheetHeight: number;
  readonly period: number;

  constructor(fontSize: number, viewHeight: number) {
    this.fontSize = viewHeight > 0 ? fittingFontSize(fontSize, viewHeight) : fontSize;
    const line = this.fontSize * LINE_HEIGHT;
    this.line = line;
    this.cell = cellSize(this.fontSize);
    this.half = (PAGE_LINES / 2) * line;
    this.spine = line;
    this.side = SIDE_LINES * line;
    this.frameWidth = this.half * 2 + this.spine;
    this.frameHeight = COLUMN_CHARACTERS * this.cell;
    const margins = (TOP_CELLS + BOTTOM_CELLS) * this.cell;
    const room = viewHeight > 0 ? viewHeight - this.frameHeight : margins;
    const share = Math.min(
      1,
      Math.max(room / margins, LEAST_MARGIN_CELLS / (TOP_CELLS + BOTTOM_CELLS)),
    );
    this.top = Math.floor(TOP_CELLS * this.cell * share);
    this.bottom = Math.floor(BOTTOM_CELLS * this.cell * share);
    this.sheetWidth = this.frameWidth + this.side * 2;
    this.sheetHeight = this.top + this.frameHeight + this.bottom;
    this.period = this.sheetWidth + DESK_LINES * line;
  }

  // A distance on the edge of two halves is where the earlier one ends.
  toSheet(text: number): number {
    if (text <= 0) return 0;
    const halves = Math.ceil(text / this.half) - 1;
    const page = halves >> 1;
    const start = halves % 2 === 0 ? this.side : this.side + this.half + this.spine;
    return page * this.period + start + (text - halves * this.half);
  }

  toText(sheet: number): number {
    if (sheet <= 0) return 0;
    const page = Math.floor(sheet / this.period);
    const inside = sheet - page * this.period - this.side;
    const first = Math.min(Math.max(inside, 0), this.half);
    const second = Math.min(Math.max(inside - this.half - this.spine, 0), this.half);
    return page * this.half * 2 + first + second;
  }

  pageOf(text: number): number {
    return Math.max(0, Math.ceil(text / (this.half * 2)) - 1);
  }

  sheetsWidth(pages: number): number {
    return Math.max(1, pages) * this.period - (this.period - this.sheetWidth);
  }

  // What the text has to run around on the pages, as a polygon in a box as wide as the pages from
  // the first to the last.
  bandsShape(pages: readonly number[]): string {
    const first = pages[0];
    const width = (pages[pages.length - 1] - first + 1) * this.period;
    const points: string[] = [];
    const band = (from: number, to: number): void => {
      const right = width - from;
      const left = width - to;
      points.push(`${right}px 0`, `${right}px 100%`, `${left}px 100%`, `${left}px 0`);
    };
    for (const page of pages) {
      const at = (page - first) * this.period;
      band(at, at + this.side);
      band(at + this.side + this.half, at + this.side + this.half + this.spine);
      band(at + this.side + this.frameWidth, at + this.period);
    }
    return `polygon(${points.join(", ")})`;
  }

  properties(): Record<string, string> {
    return {
      "--genko-paper-font-size": `${this.fontSize}px`,
      "--genko-paper-line": `${this.line}px`,
      "--genko-cell": `${this.cell}px`,
      "--genko-paper-top": `${this.top}px`,
      "--genko-paper-side": `${this.side}px`,
      "--genko-frame-width": `${this.frameWidth}px`,
      "--genko-frame-height": `${this.frameHeight}px`,
      "--genko-sheet-width": `${this.sheetWidth}px`,
      "--genko-sheet-height": `${this.sheetHeight}px`,
      "--genko-ruling": this.ruling(),
    };
  }

  // The printed lines of one sheet, as an SVG whose shapes mask a plain color.
  private ruling(): string {
    const { cell, half, spine, frameWidth, frameHeight, line } = this;
    const gutter = (line - cell) / 2;
    let cells = "";
    for (let k = 0; k < PAGE_LINES; k++) {
      const start = k * line + (k >= PAGE_LINES / 2 ? spine : 0) + gutter;
      cells += `M${start} 0V${frameHeight}M${start + cell} 0V${frameHeight}`;
      for (let c = 1; c < COLUMN_CHARACTERS; c++) cells += `M${start} ${c * cell}h${cell}`;
    }
    const spineLines = `M${half} 0V${frameHeight}M${half + spine} 0V${frameHeight}`;
    const width = cell * 0.8;
    const left = half + (spine - width) / 2;
    const tail = FISH_TAIL_CELLS * cell;
    const fishTail = `M${left} ${tail}h${width}v${cell * 0.28}q${-width / 2} ${-cell * 0.3} ${-width} 0z`;
    const foot = `M${left} ${FOOT_CELLS * cell}h${width}`;
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${frameWidth}" height="${frameHeight}">` +
      `<g fill="none" stroke="#000"><path stroke-width=".7" stroke-opacity=".62" d="${cells}${spineLines}"/>` +
      `<path stroke-width="1.6" d="${foot}"/>` +
      `<rect x=".8" y=".8" width="${frameWidth - 1.6}" height="${frameHeight - 1.6}" stroke-width="1.6"/></g>` +
      `<path d="${fishTail}"/></svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  }
}
