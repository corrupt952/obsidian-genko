import type { HeadingLevel } from "../aozora/heading";
import { parseLine, viewText, type LineNode } from "../aozora/line";
import { mayHoldNotation } from "../aozora/notation";
import type { TreeNode } from "./paragraph-tree";

export interface Paragraph {
  readonly id: number;
  source: string;
  version: number;
  view: string;
  viewLength: number;
  heading: HeadingLevel | null;
  width: number;
  layoutWidth: number;
  leaf: TreeNode | null;
  node?: LineNode;
}

export function makeParagraph(id: number, source: string): Paragraph {
  const paragraph: Paragraph = {
    id,
    source,
    version: 0,
    view: source,
    viewLength: 0,
    heading: null,
    width: NaN,
    layoutWidth: 0,
    leaf: null,
  };
  derive(paragraph);
  return paragraph;
}

export function setSource(paragraph: Paragraph, source: string): void {
  paragraph.source = source;
  paragraph.version++;
  paragraph.width = NaN;
  derive(paragraph);
}

function derive(paragraph: Paragraph): void {
  if (!mayHoldNotation(paragraph.source)) {
    paragraph.view = paragraph.source;
    paragraph.viewLength = paragraph.source.length;
    paragraph.heading = null;
    paragraph.node = undefined;
    return;
  }
  const node = parseLine(paragraph.source);
  const view = viewText(node.children);
  paragraph.node = node;
  paragraph.view = view;
  paragraph.viewLength = view.length;
  paragraph.heading = node.heading?.level ?? null;
}

export function lineNodeOf(paragraph: Paragraph): LineNode {
  if (paragraph.node?.source !== paragraph.source) paragraph.node = parseLine(paragraph.source);
  return paragraph.node;
}

export function viewTextOf(paragraph: Paragraph): string {
  return paragraph.view;
}
