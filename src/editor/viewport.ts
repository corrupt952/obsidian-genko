import type { Manuscript } from "../model/manuscript";
import type { Paragraph } from "../model/paragraph";
import { perfSpan } from "../perf";
import type { Span } from "../aozora/line";
import { fillParagraph, renderParagraph } from "./render";

export const GAP_CLASS = "genko-gap";

const NEED_PX = 300;
const EXTEND_PX = 800;
const SHRINK_PX = 2000;

const MAX_WINDOW = 300;

export interface ViewportMetrics {
  estimate(paragraph: Paragraph, height: number): number;
}

interface Rendered {
  div: HTMLDivElement;
  version: number;
  paragraph: Paragraph;
  reveal: string;
}

function revealKey(reveal: Span | null): string {
  return reveal ? `${reveal.start}:${reveal.end}` : "";
}

function addToWidthTree(tree: Float64Array, treeIndex: number, delta: number): void {
  const n = tree.length - 1;
  for (let i = treeIndex; i <= n; i += i & -i) tree[i] += delta;
}

function sumOfWidthTree(tree: Float64Array, count: number): number {
  let sum = 0;
  for (let i = count; i > 0; i -= i & -i) sum += tree[i];
  return sum;
}

export class Viewport {
  private manuscript: Manuscript | null = null;
  private readonly rendered = new Map<number, Rendered>();
  private readonly idOfDiv = new WeakMap<Element, number>();
  private readonly gaps: HTMLDivElement[] = [];
  private pinned = new Set<number>();
  private focusId: number | null = null;
  private low = 0;
  private high = -1;
  private lowId = -1;
  private highId = -1;
  frozen = new Set<number>();
  didRender: (() => void) | null = null;
  revealOf: ((paragraph: Paragraph) => Span | null) | null = null;
  private renderedIndices: number[] = [];
  private anchor: { id: number; offset: number } | null = null;
  private writtenScrollLeft: number | null = null;
  private padLeft = 0;
  private padRight = 0;
  private viewWidth = 0;
  private viewHeight = 0;
  private readonly paragraphObserver: ResizeObserver | null;
  private readonly areaObserver: ResizeObserver | null;

  // Fenwick tree of paragraph widths: a scroll step and a one-paragraph edit are O(log N).
  private widthTree = new Float64Array(0);
  private cachedWidths = new Float64Array(0);
  private cachedVersions = new Int32Array(0);
  private totalWidth = 0;
  private treeHighestPower = 0;
  private syncedVersion = -1;
  private syncedStructureVersion = -1;
  private needsWidths = true;

  constructor(
    private readonly editorElement: HTMLElement,
    private readonly scrollArea: HTMLElement,
    private readonly metrics: ViewportMetrics,
  ) {
    const ResizeObserverClass = typeof ResizeObserver === "undefined" ? null : ResizeObserver;
    this.paragraphObserver = ResizeObserverClass
      ? new ResizeObserverClass((entries) => this.didResize(entries))
      : null;
    this.areaObserver = ResizeObserverClass
      ? new ResizeObserverClass((entries) => {
          const { width, height } = entries[entries.length - 1].contentRect;
          const previousWidth = this.viewWidth;
          this.viewWidth = width;
          if (height !== this.viewHeight) {
            this.viewHeight = height;
            this.typesettingChanged();
          } else if (width !== previousWidth && width > 0) {
            this.applyAnchor();
          }
        })
      : null;
    this.areaObserver?.observe(scrollArea);
  }

  destroy(): void {
    this.paragraphObserver?.disconnect();
    this.areaObserver?.disconnect();
  }

  load(manuscript: Manuscript, center: number, half = 50): void {
    this.manuscript = manuscript;
    for (const rendered of this.rendered.values()) this.drop(rendered.div);
    this.rendered.clear();
    this.pinned.clear();
    this.anchor = null;
    const style = getComputedStyle(this.editorElement);
    this.padLeft = parseFloat(style.paddingLeft) || 0;
    this.padRight = parseFloat(style.paddingRight) || 0;
    this.viewWidth = this.scrollArea.clientWidth;
    this.viewHeight = this.scrollArea.clientHeight;
    this.needsWidths = true;
    this.setWindow(center - half, center + half);
    this.ensureWidths();
    this.reconcile();
    if (manuscript.length > 0) {
      const index = Math.max(0, Math.min(center, manuscript.length - 1));
      this.anchor = { id: manuscript.paragraphs[index].id, offset: -this.padRight };
      this.applyAnchor();
    }
  }

  typesettingChanged(): void {
    const manuscript = this.manuscript;
    if (!manuscript) return;
    for (const paragraph of manuscript.paragraphs)
      if (!this.rendered.has(paragraph.id)) paragraph.width = NaN;
    this.needsWidths = true;
    this.ensureWidths();
    this.layoutGaps();
    this.applyAnchor();
  }

  divOf(id: number): HTMLDivElement | null {
    return this.rendered.get(id)?.div ?? null;
  }

  setPinned(ids: Iterable<number>): void {
    const list = [...ids];
    this.pinned = new Set(list);
    this.focusId = list.length > 0 ? list[list.length - 1] : null;
  }

  acceptDom(id: number): void {
    const rendered = this.rendered.get(id);
    if (rendered) rendered.version = rendered.paragraph.version;
  }

  sync(): void {
    perfSpan("viewport.sync", () => {
      this.ensureWidths();
      this.reconcile();
      this.applyAnchor();
    });
  }

  thaw(): boolean {
    const isStale = [...this.frozen].some((id) => {
      const rendered = this.rendered.get(id);
      return !rendered || rendered.version !== rendered.paragraph.version;
    });
    this.frozen.clear();
    return isStale;
  }

  didScroll(): void {
    perfSpan("viewport.scroll", () => {
      const manuscript = this.manuscript;
      if (!manuscript) return;
      this.ensureWidths();
      const left = this.scrollArea.scrollLeft;
      if (this.writtenScrollLeft === null || Math.abs(left - this.writtenScrollLeft) > 0.5) {
        this.recordAnchor(left);
      }
      this.writtenScrollLeft = null;
      const [needLow, needHigh] = this.windowFor(left, NEED_PX);
      const [maxLow, maxHigh] = this.windowFor(left, SHRINK_PX);
      const isCovering = this.low <= needLow && this.high >= needHigh;
      const isTooWide = this.low < maxLow || this.high > maxHigh;
      if (isCovering && !isTooWide) return;
      const [low, high] = this.windowFor(left, EXTEND_PX);
      this.setWindow(low, high);
      this.reconcile();
      this.applyAnchor();
    });
  }

  get windowRange(): { low: number; high: number } {
    return { low: this.low, high: this.high };
  }

  ensureRendered(index: number, half = 50): void {
    const manuscript = this.manuscript;
    if (!manuscript) return;
    if (index >= this.low && index <= this.high) return;
    this.ensureWidths();
    this.setWindow(index - half, index + half);
    this.reconcile();
  }

  ensureAround(index: number, margin = 5, half = 50): void {
    const manuscript = this.manuscript;
    if (!manuscript || manuscript.length === 0 || index < 0) return;
    const isNearLow = index - this.low < margin && this.low > 0;
    const isNearHigh = this.high - index < margin && this.high < manuscript.length - 1;
    if (!isNearLow && !isNearHigh) return;
    this.ensureWidths();
    this.setWindow(index - half, index + half);
    this.reconcile();
    this.applyAnchor();
  }

  scrollIntoView(id: number, targetRect?: DOMRect | null): void {
    const div = this.divOf(id);
    if (!div) return;
    this.ensureWidths();
    const area = this.scrollArea.getBoundingClientRect();
    if (area.width <= 0) return;
    const rect =
      targetRect && (targetRect.width > 0 || targetRect.height > 0)
        ? targetRect
        : div.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    let left = this.scrollArea.scrollLeft;
    const margin = Math.min(40, area.width * 0.25);
    if (rect.right > area.right) left += rect.right - area.right + margin;
    else if (rect.left < area.left) left -= area.left - rect.left + margin;
    else {
      this.recordAnchor(left);
      return;
    }
    this.writeScrollLeft(left);
    this.recordAnchor(left);
  }

  private ensureWidths(): void {
    const manuscript = this.manuscript;
    if (!manuscript) return;
    const paragraphs = manuscript.paragraphs;
    const n = paragraphs.length;
    if (
      !this.needsWidths &&
      manuscript.structureVersion === this.syncedStructureVersion &&
      this.cachedWidths.length === n
    ) {
      if (manuscript.version === this.syncedVersion) return;
      if (
        manuscript.version === this.syncedVersion + 1 &&
        manuscript.lastEditedAtVersion === manuscript.version
      ) {
        const i = manuscript.lastEditedIndex;
        const paragraph = paragraphs[i];
        this.updateWidthAt(i, this.widthOf(paragraph), paragraph.version);
        this.syncedVersion = manuscript.version;
        return;
      }
      for (let i = 0; i < n; i++) {
        const paragraph = paragraphs[i];
        if (paragraph.version !== this.cachedVersions[i]) {
          this.updateWidthAt(i, this.widthOf(paragraph), paragraph.version);
        }
      }
      this.syncedVersion = manuscript.version;
      return;
    }

    if (this.widthTree.length !== n + 1) {
      this.widthTree = new Float64Array(n + 1);
      this.cachedWidths = new Float64Array(n);
      this.cachedVersions = new Int32Array(n);
    } else {
      this.widthTree.fill(0);
    }
    const tree = this.widthTree;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const paragraph = paragraphs[i];
      const width = this.widthOf(paragraph);
      this.cachedWidths[i] = width;
      this.cachedVersions[i] = paragraph.version;
      sum += width;
      const treeIndex = i + 1;
      tree[treeIndex] += width;
      const parent = treeIndex + (treeIndex & -treeIndex);
      if (parent <= n) tree[parent] += tree[treeIndex];
    }
    this.totalWidth = sum;
    let power = 1;
    while (power * 2 <= n) power *= 2;
    this.treeHighestPower = n > 0 ? power : 0;
    this.syncedVersion = manuscript.version;
    this.syncedStructureVersion = manuscript.structureVersion;
    this.needsWidths = false;
  }

  private updateWidthAt(index: number, newWidth: number, version: number): void {
    this.cachedVersions[index] = version;
    const oldWidth = this.cachedWidths[index];
    const delta = newWidth - oldWidth;
    if (delta === 0) return;
    this.cachedWidths[index] = newWidth;
    this.totalWidth += delta;
    addToWidthTree(this.widthTree, index + 1, delta);
  }

  private prefixAt(index: number): number {
    if (index <= 0) return 0;
    if (index >= this.cachedWidths.length) return this.totalWidth;
    return sumOfWidthTree(this.widthTree, index);
  }

  private widthOf(paragraph: Paragraph): number {
    return Number.isNaN(paragraph.width)
      ? this.metrics.estimate(paragraph, this.viewHeight)
      : paragraph.width;
  }

  private editorWidth(): number {
    return Math.max(this.viewWidth, this.padLeft + this.padRight + this.totalWidth);
  }

  private indexAtDistance(distance: number): number {
    const n = this.cachedWidths.length;
    if (n <= 1 || distance < 0) return 0;
    const tree = this.widthTree;
    let index = 0;
    let accumulated = 0;
    for (let step = this.treeHighestPower; step > 0; step >>= 1) {
      const next = index + step;
      if (next <= n && accumulated + tree[next] <= distance) {
        index = next;
        accumulated += tree[next];
      }
    }
    return index < n ? index : n - 1;
  }

  private windowFor(left: number, margin: number): [number, number] {
    const rightEdge = this.editorWidth() - this.padRight;
    const near = rightEdge - (left + this.viewWidth) - margin;
    const far = rightEdge - left + margin;
    const low = this.indexAtDistance(Math.max(0, near));
    const high = this.indexAtDistance(Math.max(0, far));
    return [low, Math.max(low, high)];
  }

  private recordAnchor(left: number): void {
    const manuscript = this.manuscript;
    if (!manuscript || manuscript.length === 0) return;
    this.ensureWidths();
    const rightEdge = this.editorWidth() - this.padRight;
    const viewRight = left + this.viewWidth;
    const k = this.indexAtDistance(Math.max(0, rightEdge - viewRight));
    this.anchor = {
      id: manuscript.paragraphs[k].id,
      offset: rightEdge - this.prefixAt(k) - viewRight,
    };
  }

  private applyAnchor(): void {
    const manuscript = this.manuscript;
    const anchor = this.anchor;
    if (!manuscript || !anchor) return;
    const k = manuscript.indexOf(anchor.id);
    if (k < 0) {
      this.anchor = null;
      return;
    }
    const rightEdge = this.editorWidth() - this.padRight;
    const left = rightEdge - this.prefixAt(k) - anchor.offset - this.viewWidth;
    this.writeScrollLeft(left);
  }

  private writeScrollLeft(left: number): void {
    const target = Math.max(0, Math.round(left));
    if (this.writtenScrollLeft === target) return;
    this.writtenScrollLeft = target;
    this.scrollArea.scrollLeft = target;
  }

  private didResize(entries: ResizeObserverEntry[]): void {
    perfSpan("viewport.resize", () => {
      const manuscript = this.manuscript;
      if (!manuscript) return;
      this.ensureWidths();
      let hasChanged = false;
      for (const entry of entries) {
        const id = this.idOfDiv.get(entry.target);
        const paragraph = id === undefined ? undefined : this.rendered.get(id)?.paragraph;
        if (!paragraph) continue;
        const width = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.width;
        if (width > 0 && width !== paragraph.width) {
          paragraph.width = width;
          const index = manuscript.indexOf(paragraph.id);
          if (index >= 0) this.updateWidthAt(index, width, paragraph.version);
          hasChanged = true;
        }
      }
      if (!hasChanged) return;
      this.layoutGaps();
      this.applyAnchor();
    });
  }

  private wantedIndices(): number[] {
    const manuscript = this.manuscript!;
    const low = Math.max(0, this.low);
    const high = Math.min(this.high, manuscript.length - 1);
    const out: number[] = [];
    for (let i = low; i <= high; i++) out.push(i);
    if (this.pinned.size === 0 && this.frozen.size === 0) return out;

    const extra: number[] = [];
    for (const id of this.pinned) {
      const i = manuscript.indexOf(id);
      if (i >= 0 && (i < low || i > high)) extra.push(i);
    }
    for (const id of this.frozen) {
      const i = manuscript.indexOf(id);
      if (i >= 0 && (i < low || i > high) && !extra.includes(i)) extra.push(i);
    }
    if (extra.length === 0) return out;
    out.push(...extra);
    out.sort((x, y) => x - y);
    return out;
  }

  private add(paragraph: Paragraph, reveal: Span | null): HTMLDivElement {
    const div = renderParagraph(paragraph, this.editorElement, reveal);
    this.idOfDiv.set(div, paragraph.id);
    this.paragraphObserver?.observe(div);
    return div;
  }

  private drop(div: HTMLDivElement): void {
    this.paragraphObserver?.unobserve(div);
    div.remove();
  }

  private reconcile(): void {
    const manuscript = this.manuscript;
    if (!manuscript) return;
    this.resolveWindow();
    if (this.high - this.low > MAX_WINDOW && this.focusId !== null) {
      const i = manuscript.indexOf(this.focusId);
      if (i >= 0) this.setWindow(i - 50, i + 50);
    }
    const indices = this.wantedIndices();
    this.renderedIndices = indices;
    const wantedIds = new Set<number>();
    for (let k = 0; k < indices.length; k++) wantedIds.add(manuscript.paragraphs[indices[k]].id);

    for (const [id, rendered] of this.rendered) {
      if (!wantedIds.has(id) && !this.frozen.has(id)) {
        this.drop(rendered.div);
        this.rendered.delete(id);
      }
    }
    for (let k = 0; k < indices.length; k++) {
      const paragraph = manuscript.paragraphs[indices[k]];
      const rendered = this.rendered.get(paragraph.id);
      const reveal = this.revealOf?.(paragraph) ?? null;
      const key = revealKey(reveal);
      if (!rendered) {
        const div = this.add(paragraph, reveal);
        this.rendered.set(paragraph.id, {
          div,
          version: paragraph.version,
          paragraph,
          reveal: key,
        });
        continue;
      }
      rendered.paragraph = paragraph;
      if (
        (rendered.version !== paragraph.version || rendered.reveal !== key) &&
        !this.frozen.has(paragraph.id)
      ) {
        fillParagraph(rendered.div, paragraph, reveal);
        rendered.version = paragraph.version;
        rendered.reveal = key;
      }
    }

    const nodes: HTMLElement[] = [];
    let gapCount = 0;
    const nextGap = (): HTMLDivElement => {
      let gap = this.gaps[gapCount];
      if (!gap) {
        gap = this.editorElement.createDiv({ cls: GAP_CLASS, attr: { contenteditable: "false" } });
        gap.remove();
        this.gaps.push(gap);
      }
      gapCount++;
      return gap;
    };
    let previous = -1;
    for (let k = 0; k < indices.length; k++) {
      const i = indices[k];
      if (i > previous + 1) nodes.push(this.withRange(nextGap(), previous + 1, i));
      nodes.push(this.rendered.get(manuscript.paragraphs[i].id)!.div);
      previous = i;
    }
    if (previous < manuscript.length - 1)
      nodes.push(this.withRange(nextGap(), previous + 1, manuscript.length));
    for (let k = gapCount; k < this.gaps.length; k++) this.gaps[k].remove();

    const childNodes = this.editorElement.childNodes;
    let isSameOrder = childNodes.length === nodes.length;
    if (isSameOrder) {
      for (let k = 0; k < nodes.length; k++) {
        if (childNodes[k] !== nodes[k]) {
          isSameOrder = false;
          break;
        }
      }
    }
    if (!isSameOrder) {
      const keep = new Set<Node>(nodes);
      for (const child of Array.from(childNodes)) {
        if (!keep.has(child)) child.remove();
      }
      for (let k = 0; k < nodes.length; k++) {
        const at = childNodes[k] ?? null;
        if (at !== nodes[k]) this.editorElement.insertBefore(nodes[k], at);
      }
    }
    this.layoutGaps();
    this.didRender?.();
  }

  renderedParagraphs(): { index: number; div: HTMLDivElement }[] {
    const manuscript = this.manuscript;
    if (!manuscript) return [];
    const out: { index: number; div: HTMLDivElement }[] = [];
    for (const index of this.renderedIndices) {
      const div = this.rendered.get(manuscript.paragraphs[index]?.id)?.div;
      if (div) out.push({ index, div });
    }
    return out;
  }

  centerRect(rect: DOMRect, cover?: DOMRect): void {
    const area = this.scrollArea.getBoundingClientRect();
    let center = area.left + area.width / 2;
    if (cover && rect.top < cover.bottom && rect.bottom > cover.top && cover.left > area.left) {
      center = area.left + (cover.left - area.left) / 2;
    }
    const left = this.scrollArea.scrollLeft + (rect.left + rect.width / 2) - center;
    this.writeScrollLeft(left);
    this.recordAnchor(Math.max(0, Math.round(left)));
  }

  private setWindow(low: number, high: number): void {
    const manuscript = this.manuscript!;
    this.low = Math.max(0, Math.min(low, manuscript.length - 1));
    this.high = Math.max(this.low, Math.min(high, manuscript.length - 1));
    this.lowId = manuscript.paragraphs[this.low].id;
    this.highId = manuscript.paragraphs[this.high].id;
  }

  private resolveWindow(): void {
    const manuscript = this.manuscript!;
    const low = manuscript.indexOf(this.lowId);
    const high = manuscript.indexOf(this.highId);
    this.setWindow(low >= 0 ? low : this.low, high >= 0 ? high : this.high);
  }

  private withRange(gap: HTMLDivElement, from: number, to: number): HTMLDivElement {
    gap.dataset.from = String(from);
    gap.dataset.to = String(to);
    return gap;
  }

  private layoutGaps(): void {
    const manuscript = this.manuscript;
    if (!manuscript) return;
    for (let k = 0; k < this.gaps.length; k++) {
      const gap = this.gaps[k];
      if (!gap.isConnected) continue;
      const from = Number(gap.dataset.from);
      const to = Math.min(Number(gap.dataset.to), manuscript.length);
      gap.style.setProperty(
        "--genko-gap-width",
        `${Math.max(0, this.prefixAt(to) - this.prefixAt(from))}px`,
      );
    }
  }
}
