import { isHeadingLevel } from "../aozora/heading";
import type { InlineNode, Span } from "../aozora/line";
import { mayHoldNotation, trimmedSpan } from "../aozora/notation";
import { annotationSource, headingLineSource, rubySource } from "../aozora/print";
import { lineNodeOf, type Paragraph } from "../model/paragraph";

export const PARAGRAPH_CLASS = "genko-p";
export const PARAGRAPH_ID_ATTRIBUTE = "data-pid";
export const HEADING_ATTRIBUTE = "data-heading";
export const REVEAL_CLASS = "genko-reveal";

const ZERO_WIDTH_SPACE_CHARACTER = "\u200B";
const ZERO_WIDTH_SPACES = /\u200B/g;

function stripZeroWidthSpaces(text: string): string {
  return text.includes(ZERO_WIDTH_SPACE_CHARACTER) ? text.replace(ZERO_WIDTH_SPACES, "") : text;
}

function elementText(element: HTMLElement): string {
  const first = element.firstChild;
  if (first === null) return "";
  if (first.nextSibling === null && first.nodeType === 3) return first.nodeValue ?? "";
  return element.textContent ?? "";
}

function hasClass(element: HTMLElement, name: string): boolean {
  const className = element.className;
  return className === name || (className.includes(" ") && element.classList.contains(name));
}

export function renderParagraph(
  paragraph: Paragraph,
  parent: HTMLElement,
  reveal: Span | null = null,
): HTMLDivElement {
  const div = (parent.win as unknown as { createDiv: typeof createDiv }).createDiv(PARAGRAPH_CLASS);
  fillParagraph(div, paragraph, reveal);
  return div;
}

export function fillParagraph(
  div: HTMLElement,
  paragraph: Paragraph,
  reveal: Span | null = null,
): void {
  div.setAttribute(PARAGRAPH_ID_ATTRIBUTE, String(paragraph.id));
  if (paragraph.heading) div.setAttribute(HEADING_ATTRIBUTE, paragraph.heading);
  else if (div.hasAttribute(HEADING_ATTRIBUTE)) div.removeAttribute(HEADING_ATTRIBUTE);

  if (reveal === null && !mayHoldNotation(paragraph.source)) {
    if (paragraph.source.length === 0) {
      div.empty();
      div.createEl("br");
    } else {
      div.textContent = paragraph.source;
    }
    return;
  }

  div.empty();
  const node = lineNodeOf(paragraph);
  const children = node.children;
  if (children.length === 0) {
    div.createEl("br");
    return;
  }
  for (let i = 0; i < children.length; i++) {
    const inlineNode = children[i];
    if (
      reveal &&
      inlineNode.type !== "text" &&
      inlineNode.span.start === reveal.start &&
      inlineNode.span.end === reveal.end
    ) {
      div.createSpan({
        cls: REVEAL_CLASS,
        text: paragraph.source.slice(inlineNode.span.start, inlineNode.span.end),
      });
    } else {
      renderInline(div, inlineNode);
    }
  }
}

function renderInline(div: HTMLElement, node: InlineNode): void {
  switch (node.type) {
    case "text":
      div.appendText(node.value);
      return;
    case "ruby":
      div.createEl("ruby", {
        cls: "genko-ruby",
        text: node.base,
        attr: { "data-reading": node.readingText, "data-explicit": String(node.isExplicit) },
      });
      return;
    case "tcy":
      div.createSpan({ cls: "genko-tcy", text: node.content });
      return;
    case "bouten":
      div.createSpan({ cls: "genko-bouten", text: node.content });
      return;
  }
}

export function paragraphIdOf(element: Element): number | null {
  const value = element.getAttribute(PARAGRAPH_ID_ATTRIBUTE);
  return value === null ? null : Number(value);
}

export function readParagraph(div: HTMLElement): string {
  const body = readChildren(div);
  const level = div.getAttribute(HEADING_ATTRIBUTE);
  return isHeadingLevel(level) ? headingLineSource(body, level) : body;
}

export function domPointToSource(div: HTMLElement, node: Node, offset: number): number | null {
  const headingAttribute = div.getAttribute(HEADING_ATTRIBUTE);
  const isHeading = isHeadingLevel(headingAttribute);
  if (!isHeading && node.nodeType === 3 && node.parentNode === div && node === div.firstChild) {
    const raw = node.nodeValue ?? "";
    const slice = offset >= raw.length ? raw : raw.slice(0, offset);
    return stripZeroWidthSpaces(slice).length;
  }

  let child: Node | null;
  let inside = 0;
  if (node === div) {
    child = div.childNodes[offset] ?? null;
  } else if (node.nodeType === 3 && node.parentNode === div) {
    child = node;
    inside = stripZeroWidthSpaces((node.nodeValue ?? "").slice(0, offset)).length;
  } else if (isRevealText(node, div)) {
    child = node.parentNode;
    inside = stripZeroWidthSpaces((node.nodeValue ?? "").slice(0, offset)).length;
  } else return null;

  let sourceOffset = 0;
  for (
    let childNode = div.firstChild;
    childNode !== null && childNode !== child;
    childNode = childNode.nextSibling
  ) {
    sourceOffset += readNode(childNode).length;
  }
  sourceOffset += inside;
  if (!isHeading) return sourceOffset;
  const body = readChildren(div);
  const { start: lead, end: trimEnd } = trimmedSpan(body);
  const trimmedLength = Math.max(0, trimEnd - lead);
  return Math.max(0, Math.min(sourceOffset - lead, trimmedLength));
}

export function sourceToDomPoint(
  div: HTMLElement,
  sourceOffset: number,
): { node: Node; offset: number } | null {
  let at = 0;
  let k = 0;
  for (let childNode = div.firstChild; childNode !== null; childNode = childNode.nextSibling, k++) {
    const length = readNode(childNode).length;
    const text = childNode.nodeType === 3 ? childNode : revealTextOf(childNode);
    if (text && sourceOffset <= at + length) {
      return { node: text, offset: rawOffset(text.nodeValue ?? "", sourceOffset - at) };
    }
    if (sourceOffset === at) return { node: div, offset: k };
    if (sourceOffset < at + length) return null;
    at += length;
  }
  return { node: div, offset: k };
}

function isRevealText(node: Node, div: HTMLElement): boolean {
  const parent = node.parentNode;
  return (
    node.nodeType === 3 &&
    parent !== null &&
    parent.parentNode === div &&
    (parent as HTMLElement).classList?.contains(REVEAL_CLASS)
  );
}

function revealTextOf(node: Node): Node | null {
  if (!(node as HTMLElement).classList?.contains(REVEAL_CLASS)) return null;
  return node.firstChild?.nodeType === 3 ? node.firstChild : null;
}

function rawOffset(text: string, count: number): number {
  if (!text.includes(ZERO_WIDTH_SPACE_CHARACTER)) return Math.min(Math.max(0, count), text.length);
  let seen = 0;
  for (let i = 0; i < text.length; i++) {
    if (seen === count) return i;
    if (text.charCodeAt(i) !== 0x200b) seen++;
  }
  return text.length;
}

function readChildren(element: Node): string {
  const first = element.firstChild;
  if (first === null) return "";
  if (first.nextSibling === null && first.nodeType === 3) {
    return stripZeroWidthSpaces(first.nodeValue ?? "");
  }
  let out = "";
  for (let child: Node | null = first; child !== null; child = child.nextSibling) {
    out += readNode(child);
  }
  return out;
}

function readNode(node: Node): string {
  if (node.nodeType === 3) return stripZeroWidthSpaces(node.nodeValue ?? "");
  if (node.nodeType !== 1) return "";
  const element = node as HTMLElement;
  switch (element.tagName) {
    case "BR":
      return "";
    case "RUBY": {
      const base = readChildren(element);
      if (!base) return "";
      const isExplicit = element.getAttribute("data-explicit") !== "false";
      const readingText = element.getAttribute("data-reading") ?? "";
      return rubySource(base, readingText, isExplicit);
    }
    case "SPAN": {
      const content = readChildren(element);
      if (hasClass(element, "genko-tcy")) return content ? annotationSource(content, "tcy") : "";
      if (hasClass(element, "genko-bouten"))
        return content ? annotationSource(content, "bouten") : "";
      return content;
    }
    default:
      return readChildren(element);
  }
}

export function domMatches(div: HTMLElement, paragraph: Paragraph): boolean {
  if ((div.getAttribute(HEADING_ATTRIBUTE) ?? null) !== paragraph.heading) return false;

  if (!mayHoldNotation(paragraph.source)) {
    const first = div.firstChild;
    if (paragraph.source.length === 0) {
      for (let childNode = first; childNode !== null; childNode = childNode.nextSibling) {
        if (childNode.nodeType === 3) {
          if (stripZeroWidthSpaces(childNode.nodeValue ?? "") !== "") return false;
        } else if (childNode.nodeType === 1 && (childNode as HTMLElement).tagName !== "BR") {
          return false;
        }
      }
      return true;
    }
    if (first !== null && first.nextSibling === null && first.nodeType === 3) {
      return stripZeroWidthSpaces(first.nodeValue ?? "") === paragraph.source;
    }
    let accumulated = "";
    for (let childNode = first; childNode !== null; childNode = childNode.nextSibling) {
      if (childNode.nodeType === 3) accumulated += stripZeroWidthSpaces(childNode.nodeValue ?? "");
      else if (childNode.nodeType === 1 && (childNode as HTMLElement).tagName !== "BR")
        return false;
    }
    return accumulated === paragraph.source;
  }

  const children = lineNodeOf(paragraph).children;
  let wantedIndex = 0;
  let childNode = div.firstChild;
  while (childNode !== null) {
    if (childNode.nodeType === 3) {
      let text = stripZeroWidthSpaces(childNode.nodeValue ?? "");
      childNode = childNode.nextSibling;
      while (childNode !== null) {
        if (childNode.nodeType === 3) {
          text += stripZeroWidthSpaces(childNode.nodeValue ?? "");
          childNode = childNode.nextSibling;
        } else if (childNode.nodeType === 1 && (childNode as HTMLElement).tagName === "BR") {
          childNode = childNode.nextSibling;
        } else {
          break;
        }
      }
      if (text === "") continue;
      if (wantedIndex >= children.length) return false;
      const want = children[wantedIndex];
      if (want.type !== "text" || want.value !== text) return false;
      wantedIndex++;
      continue;
    }
    if (childNode.nodeType === 1) {
      const element = childNode as HTMLElement;
      const tag = element.tagName;
      if (tag === "BR") {
        childNode = childNode.nextSibling;
        continue;
      }
      if (wantedIndex >= children.length) return false;
      const want = children[wantedIndex];
      if (tag === "RUBY") {
        if (element.firstElementChild !== null && element.querySelector(`.${REVEAL_CLASS}`))
          return false;
        if (
          want.type !== "ruby" ||
          elementText(element) !== want.base ||
          (element.getAttribute("data-reading") ?? "") !== want.readingText
        ) {
          return false;
        }
      } else if (hasClass(element, "genko-tcy")) {
        if (element.firstElementChild !== null && element.querySelector(`.${REVEAL_CLASS}`))
          return false;
        if (want.type !== "tcy" || elementText(element) !== want.content) return false;
      } else if (hasClass(element, "genko-bouten")) {
        if (element.firstElementChild !== null && element.querySelector(`.${REVEAL_CLASS}`))
          return false;
        if (want.type !== "bouten" || elementText(element) !== want.content) return false;
      } else {
        return false;
      }
      wantedIndex++;
    }
    childNode = childNode.nextSibling;
  }
  return wantedIndex === children.length;
}
