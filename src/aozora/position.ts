import type { LineNode } from "./line";

export function lineSourceToView(line: LineNode, sourceOffset: number): number {
  if (sourceOffset <= line.body.start) return 0;
  const children = line.children;
  let view = 0;
  for (let i = 0; i < children.length; i++) {
    const inlineNode = children[i];
    const shown = inlineNode.shown.end - inlineNode.shown.start;
    if (sourceOffset < inlineNode.span.end) {
      const distance = sourceOffset - inlineNode.shown.start;
      return distance <= 0 ? view : view + (distance < shown ? distance : shown);
    }
    view += shown;
  }
  return view;
}

export function lineViewToSource(line: LineNode, view: number): number {
  const children = line.children;
  let accumulated = 0;
  for (let i = 0; i < children.length; i++) {
    const inlineNode = children[i];
    const shown = inlineNode.shown.end - inlineNode.shown.start;
    if (view < accumulated + shown) {
      return view <= accumulated
        ? inlineNode.shown.start
        : inlineNode.shown.start + (view - accumulated);
    }
    accumulated += shown;
  }
  return line.source.length;
}

export function explicitRubyStartAt(line: LineNode, view: number): number | null {
  if (view < 0) return null;
  const children = line.children;
  let accumulated = 0;
  for (let i = 0; i < children.length; i++) {
    const inlineNode = children[i];
    if (accumulated > view) return null;
    if (accumulated === view && inlineNode.type === "ruby" && inlineNode.isExplicit)
      return inlineNode.span.start;
    accumulated += inlineNode.shown.end - inlineNode.shown.start;
  }
  return null;
}

export function shownEnd(line: LineNode): number {
  const children = line.children;
  return children.length > 0 ? children[children.length - 1].span.end : 0;
}
