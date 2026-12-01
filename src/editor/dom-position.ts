const ZERO_WIDTH_SPACE_CHARACTER = "\u200B";
const ZERO_WIDTH_SPACES = /\u200B/g;

function visibleLength(text: string): number {
  return text.includes(ZERO_WIDTH_SPACE_CHARACTER)
    ? text.replace(ZERO_WIDTH_SPACES, "").length
    : text.length;
}

function collectTextNodes(root: Node, out: Text[]): void {
  for (let childNode = root.firstChild; childNode !== null; childNode = childNode.nextSibling) {
    if (childNode.nodeType === 3) out.push(childNode as Text);
    else if (childNode.firstChild !== null) collectTextNodes(childNode, out);
  }
}

export function domPointToView(div: HTMLElement, node: Node, offset: number): number {
  if (node.nodeType === 3 && node.parentNode === div && node === div.firstChild) {
    const raw = node.nodeValue ?? "";
    return visibleLength(offset >= raw.length ? raw : raw.slice(0, offset));
  }
  if (!div.contains(node)) {
    const following = div.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING;
    return following ? visibleLength(div.textContent ?? "") : 0;
  }
  const range = div.ownerDocument.createRange();
  range.setStart(div, 0);
  range.setEnd(node, offset);
  return visibleLength(range.toString());
}

export function viewToDomPoint(div: HTMLElement, view: number): { node: Node; offset: number } {
  const first = div.firstChild;
  if (first === null) return { node: div, offset: 0 };
  if (first.nextSibling === null && first.nodeType === 3) {
    const text = first.nodeValue ?? "";
    const clamped = Math.max(0, view);
    return {
      node: first,
      offset: text.includes(ZERO_WIDTH_SPACE_CHARACTER)
        ? rawOffset(text, clamped)
        : Math.min(clamped, text.length),
    };
  }

  const texts: Text[] = [];
  collectTextNodes(div, texts);
  if (texts.length === 0) return { node: div, offset: 0 };
  let remaining = Math.max(0, view);
  for (let k = 0; k < texts.length; k++) {
    const textNode = texts[k];
    const text = textNode.nodeValue ?? "";
    const length = visibleLength(text);
    if (remaining < length) return { node: textNode, offset: rawOffset(text, remaining) };
    if (remaining === length || k === texts.length - 1) {
      if (textNode.parentNode === div) return { node: textNode, offset: text.length };
      const next = texts[k + 1];
      if (next && next.parentNode === div) return { node: next, offset: 0 };
      return afterElement(div, textNode);
    }
    remaining -= length;
  }
  return { node: div, offset: div.childNodes.length };
}

function afterElement(div: HTMLElement, textNode: Node): { node: Node; offset: number } {
  let element: Node = textNode;
  while (element.parentNode && element.parentNode !== div) element = element.parentNode;
  let index = 0;
  for (
    let childNode = div.firstChild;
    childNode !== null && childNode !== element;
    childNode = childNode.nextSibling
  )
    index++;
  return { node: div, offset: index + 1 };
}

function rawOffset(text: string, visible: number): number {
  if (!text.includes(ZERO_WIDTH_SPACE_CHARACTER)) return Math.min(visible, text.length);
  let seen = 0;
  for (let i = 0; i < text.length; i++) {
    if (seen === visible) return i;
    if (text.charCodeAt(i) !== 0x200b) seen++;
  }
  return text.length;
}
