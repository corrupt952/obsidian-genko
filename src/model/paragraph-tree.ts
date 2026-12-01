import { paperLines } from "./manuscript-paper";
import type { Paragraph } from "./paragraph";

const MAX_ITEMS = 32;
const MIN_ITEMS = 8;
const BUILD_ITEMS = 24;

export class TreeNode {
  parent: TreeNode | null = null;
  children: TreeNode[] = [];
  paragraphs: Paragraph[] | null = null;
  count = 0;
  source = 0;
  view = 0;
  width = 0;
  lines = 0;
}

function leafOf(paragraphs: Paragraph[]): TreeNode {
  const leaf = new TreeNode();
  fillLeaf(leaf, paragraphs);
  return leaf;
}

function branchOf(children: TreeNode[]): TreeNode {
  const branch = new TreeNode();
  fillBranch(branch, children);
  return branch;
}

function fillLeaf(leaf: TreeNode, paragraphs: Paragraph[]): void {
  let source = 0;
  let view = 0;
  let width = 0;
  let lines = 0;
  for (let k = 0; k < paragraphs.length; k++) {
    const paragraph = paragraphs[k];
    paragraph.leaf = leaf;
    source += paragraph.source.length + 1;
    view += paragraph.viewLength;
    width += paragraph.layoutWidth;
    lines += paperLines(paragraph.viewLength, paragraph.heading);
  }
  leaf.paragraphs = paragraphs;
  leaf.count = paragraphs.length;
  leaf.source = source;
  leaf.view = view;
  leaf.width = width;
  leaf.lines = lines;
}

function fillBranch(branch: TreeNode, children: TreeNode[]): void {
  let count = 0;
  let source = 0;
  let view = 0;
  let width = 0;
  let lines = 0;
  for (let k = 0; k < children.length; k++) {
    const child = children[k];
    child.parent = branch;
    count += child.count;
    source += child.source;
    view += child.view;
    width += child.width;
    lines += child.lines;
  }
  branch.children = children;
  branch.count = count;
  branch.source = source;
  branch.view = view;
  branch.width = width;
  branch.lines = lines;
}

function fill(node: TreeNode, items: Paragraph[] | TreeNode[]): void {
  if (node.paragraphs !== null) fillLeaf(node, items as Paragraph[]);
  else fillBranch(node, items as TreeNode[]);
}

function itemsOf(node: TreeNode): Paragraph[] | TreeNode[] {
  return node.paragraphs ?? node.children;
}

function grouped<T>(items: readonly T[], nodeOf: (group: T[]) => TreeNode): TreeNode[] {
  const groupCount = Math.max(1, Math.ceil(items.length / BUILD_ITEMS));
  const nodes: TreeNode[] = [];
  for (let k = 0; k < groupCount; k++) {
    const from = Math.floor((k * items.length) / groupCount);
    const to = Math.floor(((k + 1) * items.length) / groupCount);
    nodes.push(nodeOf(items.slice(from, to)));
  }
  return nodes;
}

// B+ tree over the paragraphs in document order. Every node holds the sums of its subtree, and a
// paragraph points to its leaf, so starts, lookups, text edits, inserts and removals are O(log N).
// Building is O(N).
export class ParagraphTree {
  private root: TreeNode;

  // Sums before the leaf looked up last; they hold until something changes outside that leaf.
  private foundLeaf: TreeNode | null = null;
  private countBefore = 0;
  private sourceBefore = 0;
  private viewBefore = 0;
  private widthBefore = 0;

  constructor(paragraphs: readonly Paragraph[]) {
    let level = grouped(paragraphs, leafOf);
    while (level.length > 1) level = grouped(level, branchOf);
    this.root = level[0];
  }

  get totalSource(): number {
    return this.root.source;
  }

  get totalView(): number {
    return this.root.view;
  }

  get totalWidth(): number {
    return this.root.width;
  }

  get totalLines(): number {
    return this.root.lines;
  }

  indexOf(paragraph: Paragraph): number {
    const leaf = this.find(paragraph);
    return this.countBefore + leaf.paragraphs!.indexOf(paragraph);
  }

  sourceStartOf(paragraph: Paragraph): number {
    const paragraphs = this.find(paragraph).paragraphs!;
    let start = this.sourceBefore;
    for (let k = 0; paragraphs[k] !== paragraph; k++) start += paragraphs[k].source.length + 1;
    return start;
  }

  viewStartOf(paragraph: Paragraph): number {
    const paragraphs = this.find(paragraph).paragraphs!;
    let start = this.viewBefore;
    for (let k = 0; paragraphs[k] !== paragraph; k++) start += paragraphs[k].viewLength;
    return start;
  }

  widthStartOf(paragraph: Paragraph): number {
    const paragraphs = this.find(paragraph).paragraphs!;
    let start = this.widthBefore;
    for (let k = 0; paragraphs[k] !== paragraph; k++) start += paragraphs[k].layoutWidth;
    return start;
  }

  indexAtSource(offset: number): number {
    let node = this.root;
    let index = 0;
    let accumulated = 0;
    while (node.paragraphs === null) {
      const children = node.children;
      const last = children.length - 1;
      let k = 0;
      for (; k < last && accumulated + children[k].source <= offset; k++) {
        accumulated += children[k].source;
        index += children[k].count;
      }
      node = children[k];
    }
    const paragraphs = node.paragraphs;
    const last = paragraphs.length - 1;
    for (let k = 0; k < last; k++) {
      accumulated += paragraphs[k].source.length + 1;
      if (accumulated > offset) return index + k;
    }
    return index + last;
  }

  // includesEnd: an offset on a boundary belongs to the paragraph that ends there.
  indexAtView(offset: number, includesEnd: boolean): number {
    const limit = includesEnd ? offset - 1 : offset;
    let node = this.root;
    let index = 0;
    let accumulated = 0;
    while (node.paragraphs === null) {
      const children = node.children;
      const last = children.length - 1;
      let k = 0;
      for (; k < last && accumulated + children[k].view <= limit; k++) {
        accumulated += children[k].view;
        index += children[k].count;
      }
      node = children[k];
    }
    const paragraphs = node.paragraphs;
    const last = paragraphs.length - 1;
    for (let k = 0; k < last; k++) {
      accumulated += paragraphs[k].viewLength;
      if (accumulated > limit) return index + k;
    }
    return index + last;
  }

  indexAtWidth(distance: number): number {
    let node = this.root;
    let index = 0;
    let accumulated = 0;
    while (node.paragraphs === null) {
      const children = node.children;
      const last = children.length - 1;
      let k = 0;
      for (; k < last && accumulated + children[k].width <= distance; k++) {
        accumulated += children[k].width;
        index += children[k].count;
      }
      node = children[k];
    }
    const paragraphs = node.paragraphs;
    const last = paragraphs.length - 1;
    for (let k = 0; k < last; k++) {
      accumulated += paragraphs[k].layoutWidth;
      if (accumulated > distance) return index + k;
    }
    return index + last;
  }

  didResize(
    paragraph: Paragraph,
    sourceDelta: number,
    viewDelta: number,
    linesDelta: number,
  ): void {
    const leaf = paragraph.leaf!;
    if (leaf !== this.foundLeaf) this.foundLeaf = null;
    for (let node: TreeNode | null = leaf; node !== null; node = node.parent) {
      node.source += sourceDelta;
      node.view += viewDelta;
      node.lines += linesDelta;
    }
  }

  setWidth(paragraph: Paragraph, width: number): void {
    const delta = width - paragraph.layoutWidth;
    if (delta === 0) return;
    const leaf = paragraph.leaf!;
    if (leaf !== this.foundLeaf) this.foundLeaf = null;
    paragraph.layoutWidth = width;
    for (let node: TreeNode | null = leaf; node !== null; node = node.parent) node.width += delta;
  }

  insertAfter(previous: Paragraph | null, paragraph: Paragraph): void {
    let leaf: TreeNode;
    let at = 0;
    if (previous !== null) {
      leaf = previous.leaf!;
      at = leaf.paragraphs!.indexOf(previous) + 1;
    } else {
      leaf = this.root;
      while (leaf.paragraphs === null) leaf = leaf.children[0];
    }
    leaf.paragraphs!.splice(at, 0, paragraph);
    paragraph.leaf = leaf;
    this.addToSums(leaf, paragraph, 1);
    if (leaf.paragraphs!.length > MAX_ITEMS) this.split(leaf);
  }

  remove(paragraph: Paragraph): void {
    const leaf = paragraph.leaf!;
    leaf.paragraphs!.splice(leaf.paragraphs!.indexOf(paragraph), 1);
    paragraph.leaf = null;
    this.addToSums(leaf, paragraph, -1);
    if (leaf.paragraphs!.length < MIN_ITEMS) this.rebalance(leaf);
  }

  private find(paragraph: Paragraph): TreeNode {
    const leaf = paragraph.leaf!;
    if (leaf === this.foundLeaf) return leaf;
    let count = 0;
    let source = 0;
    let view = 0;
    let width = 0;
    let node = leaf;
    for (let parent = node.parent; parent !== null; parent = node.parent) {
      const children = parent.children;
      for (let k = 0; children[k] !== node; k++) {
        const child = children[k];
        count += child.count;
        source += child.source;
        view += child.view;
        width += child.width;
      }
      node = parent;
    }
    this.foundLeaf = leaf;
    this.countBefore = count;
    this.sourceBefore = source;
    this.viewBefore = view;
    this.widthBefore = width;
    return leaf;
  }

  private addToSums(leaf: TreeNode, paragraph: Paragraph, sign: 1 | -1): void {
    if (leaf !== this.foundLeaf) this.foundLeaf = null;
    const source = sign * (paragraph.source.length + 1);
    const view = sign * paragraph.viewLength;
    const width = sign * paragraph.layoutWidth;
    const lines = sign * paperLines(paragraph.viewLength, paragraph.heading);
    for (let node: TreeNode | null = leaf; node !== null; node = node.parent) {
      node.count += sign;
      node.source += source;
      node.view += view;
      node.width += width;
      node.lines += lines;
    }
  }

  private split(node: TreeNode): void {
    for (let full: TreeNode = node; itemsOf(full).length > MAX_ITEMS;) {
      const items = itemsOf(full);
      const half = items.length >> 1;
      const right = new TreeNode();
      if (full.paragraphs !== null) right.paragraphs = [];
      fill(right, items.slice(half) as typeof items);
      fill(full, items.slice(0, half) as typeof items);
      const parent = full.parent;
      if (parent === null) {
        this.root = branchOf([full, right]);
        return;
      }
      right.parent = parent;
      parent.children.splice(parent.children.indexOf(full) + 1, 0, right);
      full = parent;
    }
  }

  private rebalance(node: TreeNode): void {
    this.foundLeaf = null;
    for (let small: TreeNode = node; itemsOf(small).length < MIN_ITEMS;) {
      const parent = small.parent;
      if (parent === null) break;
      const at = parent.children.indexOf(small);
      const left = at > 0 ? parent.children[at - 1] : small;
      const right = at > 0 ? small : parent.children[at + 1];
      const items = [...itemsOf(left), ...itemsOf(right)] as Paragraph[] | TreeNode[];
      if (items.length > MAX_ITEMS) {
        const half = items.length >> 1;
        fill(left, items.slice(0, half) as typeof items);
        fill(right, items.slice(half) as typeof items);
        break;
      }
      fill(left, items);
      parent.children.splice(parent.children.indexOf(right), 1);
      small = parent;
    }
    while (this.root.paragraphs === null && this.root.children.length === 1) {
      this.root = this.root.children[0];
      this.root.parent = null;
    }
  }

  didMeasureAll(): void {
    this.foundLeaf = null;
    const sumWidths = (node: TreeNode): number => {
      let width = 0;
      if (node.paragraphs !== null) {
        for (let k = 0; k < node.paragraphs.length; k++) width += node.paragraphs[k].layoutWidth;
      } else {
        for (let k = 0; k < node.children.length; k++) width += sumWidths(node.children[k]);
      }
      node.width = width;
      return width;
    };
    sumWidths(this.root);
  }
}
