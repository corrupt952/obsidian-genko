import { parseInline, viewText, type InlineNode } from "./line";
import {
  ANNOTATION_CLOSE,
  ANNOTATION_OPEN,
  ANNOTATION_SUFFIX,
  EXPLICIT_RUBY_MARK,
  READING_CLOSE,
  READING_OPEN,
  TARGET_CLOSE,
  TARGET_OPEN,
  trimSpaces,
  type AnnotationKind,
  type HeadingLevel,
} from "./notation";

export function rubySource(base: string, readingText: string, isExplicit = true): string {
  return `${isExplicit ? EXPLICIT_RUBY_MARK : ""}${base}${READING_OPEN}${readingText}${READING_CLOSE}`;
}

function annotation(target: string, kind: AnnotationKind): string {
  return `${ANNOTATION_OPEN}${TARGET_OPEN}${target}${TARGET_CLOSE}${ANNOTATION_SUFFIX[kind]}${ANNOTATION_CLOSE}`;
}

export function annotationSource(content: string, kind: "tcy" | "bouten"): string {
  return content + annotation(content, kind);
}

export function printNode(node: InlineNode): string {
  switch (node.type) {
    case "text":
      return node.value;
    case "ruby":
      return rubySource(node.base, node.readingText, node.isExplicit);
    case "tcy":
    case "bouten":
      return annotationSource(node.content, node.type);
  }
}

export function printInline(nodes: readonly InlineNode[]): string {
  return nodes.map(printNode).join("");
}

export function headingLineSource(body: string, level: HeadingLevel): string {
  const trimmed = trimSpaces(body);
  if (!trimmed) return "";
  return trimmed + annotation(viewText(parseInline(trimmed)), level);
}
