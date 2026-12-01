// @vitest-environment node
import { describe, expect, it } from "vitest";
import { Manuscript, ModelError } from "./manuscript";
import { paperLines } from "./manuscript-paper";
import type { Operation } from "./operations";
import { makeParagraph, setSource, type Paragraph } from "./paragraph";
import { ParagraphTree, type TreeNode } from "./paragraph-tree";

const MIN_ITEMS = 8;
const MAX_ITEMS = 32;

function randomGenerator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function randomSource(next: () => number): string {
  const roll = next();
  if (roll < 0.2) return "";
  if (roll < 0.35) return "東京《とうきょう》へ";
  if (roll < 0.4) return "序章［＃「序章」は中見出し］";
  if (roll < 0.5) return "い".repeat(15 + Math.floor(next() * 60));
  return "あ".repeat(1 + Math.floor(next() * 12));
}

function load(count: number, next: () => number): Manuscript {
  return Manuscript.load(Array.from({ length: count }, () => randomSource(next)).join("\n"));
}

const widthOf = (paragraph: Paragraph): number => 10 + paragraph.viewLength * 3;

function expectSoundTree(manuscript: Manuscript): void {
  const leaves = new Set<TreeNode>();
  for (const paragraph of manuscript.paragraphs) leaves.add(paragraph.leaf!);
  expect([...leaves].flatMap((leaf) => leaf.paragraphs)).toEqual(manuscript.paragraphs);
  let level = [...leaves];
  while (true) {
    for (const node of level) {
      const items = node.paragraphs ?? node.children;
      expect(items.length).toBeLessThanOrEqual(MAX_ITEMS);
      expect(items.length).toBeGreaterThanOrEqual(node.parent === null ? 1 : MIN_ITEMS);
      const parts = node.paragraphs
        ? node.paragraphs.map((paragraph) => ({
            count: 1,
            source: paragraph.source.length + 1,
            view: paragraph.viewLength,
            width: paragraph.layoutWidth,
            lines: paperLines(paragraph.viewLength, paragraph.heading),
          }))
        : node.children;
      expect({
        count: node.count,
        source: node.source,
        view: node.view,
        width: node.width,
        lines: node.lines,
      }).toEqual({
        count: parts.reduce((sum, part) => sum + part.count, 0),
        source: parts.reduce((sum, part) => sum + part.source, 0),
        view: parts.reduce((sum, part) => sum + part.view, 0),
        width: parts.reduce((sum, part) => sum + part.width, 0),
        lines: parts.reduce((sum, part) => sum + part.lines, 0),
      });
    }
    if (level.length === 1) break;
    const parents = new Set(level.map((node) => node.parent!));
    expect([...parents].flatMap((parent) => parent.children)).toEqual(level);
    level = [...parents];
  }
  expect(level[0].parent).toBeNull();
}

function expectSameAsScan(manuscript: Manuscript): void {
  let source = 0;
  let view = 0;
  let width = 0;
  const viewEnds: number[] = [];
  const widthEnds: number[] = [];
  manuscript.paragraphs.forEach((paragraph, i) => {
    if (
      manuscript.indexOf(paragraph.id) !== i ||
      manuscript.paragraphById(paragraph.id) !== paragraph ||
      manuscript.sourceStartOf(i) !== source ||
      manuscript.viewStartOf(i) !== view ||
      manuscript.widthStartOf(i) !== width
    )
      throw new Error(`paragraph ${i} of ${manuscript.length}`);
    for (const offset of [source, source + paragraph.source.length]) {
      if (manuscript.paragraphAtSource(offset) !== i) throw new Error(`source offset ${offset}`);
    }
    source += paragraph.source.length + 1;
    view += paragraph.viewLength;
    width += paragraph.layoutWidth;
    viewEnds.push(view);
    widthEnds.push(width);
  });
  expect(manuscript.sourceLength).toBe(source - 1);
  expect(manuscript.totalViewLength()).toBe(view);
  expect(manuscript.totalWidth()).toBe(width);
  const last = manuscript.length - 1;
  const firstWhere = (ends: number[], isPast: (end: number) => boolean): number => {
    const i = ends.findIndex(isPast);
    return i < 0 ? last : i;
  };
  for (let offset = 0; offset < view; offset += 7) {
    expect(manuscript.paragraphAtView(offset)).toBe(firstWhere(viewEnds, (end) => end > offset));
    expect(manuscript.paragraphAtView(offset, true)).toBe(
      firstWhere(viewEnds, (end) => end >= offset),
    );
  }
  for (let distance = 0; distance <= width + 10; distance += 31) {
    expect(manuscript.paragraphAtWidth(distance)).toBe(
      firstWhere(widthEnds, (end) => end > distance),
    );
  }
}

function randomOperation(manuscript: Manuscript, next: () => number, growth: number): Operation {
  const n = manuscript.length;
  const i = Math.floor(next() * n);
  const paragraph = manuscript.paragraphs[i];
  const roll = next();
  if (roll < 0.2) {
    return {
      type: "replaceText",
      id: paragraph.id,
      from: 0,
      to: paragraph.source.length,
      insert: randomSource(next),
    };
  }
  if (roll < 0.2 + 0.8 * growth) {
    if (next() < 0.5) {
      const at = Math.floor(next() * (paragraph.source.length + 1));
      return { type: "split", id: paragraph.id, at, newId: manuscript.allocateId() };
    }
    return {
      type: "insertParagraphs",
      afterId: next() < 0.1 ? null : paragraph.id,
      items: Array.from({ length: 1 + Math.floor(next() * 40) }, () => ({
        id: manuscript.allocateId(),
        source: randomSource(next),
      })),
    };
  }
  if (i + 1 < n && next() < 0.5)
    return { type: "join", id: paragraph.id, nextId: manuscript.paragraphs[i + 1].id };
  const ids = manuscript.paragraphs
    .slice(i, i + 1 + Math.floor(next() * 40))
    .map((removed) => removed.id);
  if (ids.length < n) return { type: "removeParagraphs", ids };
  return { type: "replaceText", id: paragraph.id, from: 0, to: 0, insert: "x" };
}

describe("ParagraphTree", () => {
  it("loads manuscripts of every size around a node's capacity", () => {
    for (const count of [1, 2, 7, 8, 23, 24, 25, 32, 33, 48, 49, 575, 576, 577, 2000]) {
      const manuscript = load(count, randomGenerator(count));
      manuscript.measureAll(widthOf);
      expectSoundTree(manuscript);
      expectSameAsScan(manuscript);
    }
  });

  it("stays equal to a scan while the manuscript grows and shrinks", { timeout: 30_000 }, () => {
    const next = randomGenerator(20261201);
    const manuscript = load(600, next);
    manuscript.measureAll(widthOf);
    for (const growth of [0.8, 0.2, 0.5]) {
      for (let step = 0; step < 400; step++) {
        const before = manuscript.serialize();
        const operation = randomOperation(manuscript, next, growth);
        const transaction = manuscript.apply({ operations: [operation], origin: "input" });
        if (step % 5 === 0) {
          manuscript.apply({ operations: transaction.inverse, origin: "undo" });
          if (manuscript.serialize() !== before) throw new Error(`undo at step ${step}`);
          manuscript.apply({ operations: [operation], origin: "redo" });
        }
        if (step % 3 === 0) manuscript.measureChanged(widthOf);
        if (step % 25 === 0) {
          manuscript.measureChanged(widthOf);
          expectSoundTree(manuscript);
          expectSameAsScan(manuscript);
        }
      }
    }
    manuscript.measureChanged(widthOf);
    expectSoundTree(manuscript);
    expectSameAsScan(manuscript);
  });

  it("keeps lookups right when an edit lies before the paragraph looked up last", () => {
    const manuscript = load(500, randomGenerator(3));
    manuscript.measureAll(widthOf);
    const late = manuscript.paragraphs[450];
    for (const index of [0, 100, 449, 450, 451, 499]) {
      manuscript.sourceStartOf(450);
      const id = manuscript.paragraphs[index].id;
      manuscript.apply({
        operations: [{ type: "replaceText", id, from: 0, to: 0, insert: "追加" }],
        origin: "input",
      });
      manuscript.measureChanged(widthOf);
      expectSameAsScan(manuscript);
      manuscript.widthStartOf(450);
      manuscript.setWidth(manuscript.paragraphs[index], 77);
      expectSameAsScan(manuscript);
    }
    expect(manuscript.indexOf(late.id)).toBe(450);
  });

  describe("answers for the paragraph looked up last after a change elsewhere", () => {
    function setup() {
      const next = randomGenerator(17);
      const paragraphs = Array.from({ length: 400 }, (_, id) =>
        makeParagraph(id, randomSource(next)),
      );
      for (const paragraph of paragraphs) paragraph.layoutWidth = widthOf(paragraph);
      const tree = new ParagraphTree(paragraphs);
      const lookUp = (paragraph: Paragraph) => ({
        index: tree.indexOf(paragraph),
        source: tree.sourceStartOf(paragraph),
        view: tree.viewStartOf(paragraph),
        width: tree.widthStartOf(paragraph),
      });
      const scan = (paragraph: Paragraph) => {
        const before = paragraphs.slice(0, paragraphs.indexOf(paragraph));
        return {
          index: before.length,
          source: before.reduce((sum, each) => sum + each.source.length + 1, 0),
          view: before.reduce((sum, each) => sum + each.viewLength, 0),
          width: before.reduce((sum, each) => sum + each.layoutWidth, 0),
        };
      };
      return { paragraphs, tree, lookUp, scan };
    }

    it("a text edit", () => {
      const { paragraphs, tree, lookUp, scan } = setup();
      lookUp(paragraphs[300]);
      const edited = paragraphs[20];
      const oldLength = edited.source.length;
      const oldViewLength = edited.viewLength;
      setSource(edited, "長くなった段落");
      tree.didResize(
        edited,
        edited.source.length - oldLength,
        edited.viewLength - oldViewLength,
        0,
      );
      expect(lookUp(paragraphs[300])).toEqual(scan(paragraphs[300]));
    });

    it("a width", () => {
      const { paragraphs, tree, lookUp, scan } = setup();
      lookUp(paragraphs[300]);
      tree.setWidth(paragraphs[20], 999);
      expect(lookUp(paragraphs[300])).toEqual(scan(paragraphs[300]));
    });

    it("every width", () => {
      const { paragraphs, tree, lookUp, scan } = setup();
      lookUp(paragraphs[300]);
      for (const paragraph of paragraphs) paragraph.layoutWidth = 5;
      tree.didMeasureAll();
      expect(lookUp(paragraphs[300])).toEqual(scan(paragraphs[300]));
    });

    it("an insert", () => {
      const { paragraphs, tree, lookUp, scan } = setup();
      lookUp(paragraphs[300]);
      const added = makeParagraph(1000, "追加");
      tree.insertAfter(paragraphs[20], added);
      paragraphs.splice(21, 0, added);
      expect(lookUp(paragraphs[301])).toEqual(scan(paragraphs[301]));
    });

    it("a removal", () => {
      const { paragraphs, tree, lookUp, scan } = setup();
      lookUp(paragraphs[300]);
      tree.remove(paragraphs[20]);
      paragraphs.splice(20, 1);
      expect(lookUp(paragraphs[299])).toEqual(scan(paragraphs[299]));
    });

    it("inserts that split its own leaf", () => {
      const { paragraphs, tree, lookUp, scan } = setup();
      for (let k = 0; k < 100; k++) {
        lookUp(paragraphs[300]);
        const added = makeParagraph(1000 + k, "追加");
        tree.insertAfter(paragraphs[300], added);
        paragraphs.splice(301, 0, added);
        for (const i of [300, 301, 310]) expect(lookUp(paragraphs[i])).toEqual(scan(paragraphs[i]));
      }
    });

    it("removals after which its leaf takes paragraphs from the one before", () => {
      const { paragraphs, tree, lookUp, scan } = setup();
      const last = paragraphs[300].leaf!.paragraphs!.at(-1)!;
      const before = paragraphs[paragraphs.indexOf(last.leaf!.paragraphs![0]) - 3];
      for (let k = 0; before.leaf!.paragraphs!.length < MAX_ITEMS; k++) {
        const added = makeParagraph(1000 + k, "追加");
        tree.insertAfter(before, added);
        paragraphs.splice(paragraphs.indexOf(before) + 1, 0, added);
      }
      while (last.leaf!.paragraphs!.length >= MIN_ITEMS && last.leaf !== before.leaf) {
        lookUp(last);
        const lengthBefore = last.leaf!.paragraphs!.length;
        const removed = last.leaf!.paragraphs![0];
        tree.remove(removed);
        paragraphs.splice(paragraphs.indexOf(removed), 1);
        expect(lookUp(last)).toEqual(scan(last));
        if (last.leaf!.paragraphs!.length > lengthBefore) return;
      }
      throw new Error("the leaf never took paragraphs from the one before");
    });

    it("removals that rebalance its own leaf", () => {
      const { paragraphs, tree, lookUp, scan } = setup();
      for (let k = 0; k < 90; k++) {
        lookUp(paragraphs[300 - k]);
        tree.remove(paragraphs[300 - k]);
        paragraphs.splice(300 - k, 1);
        const same = paragraphs[300 - k];
        expect(lookUp(same)).toEqual(scan(same));
      }
    });
  });

  it("shrinks to a single paragraph one removal at a time", () => {
    const next = randomGenerator(21);
    const manuscript = load(700, next);
    manuscript.measureAll(widthOf);
    while (manuscript.length > 1) {
      const i = Math.floor(next() * manuscript.length);
      const ids = [manuscript.paragraphs[i].id];
      manuscript.apply({ operations: [{ type: "removeParagraphs", ids }], origin: "input" });
      if (manuscript.length % 20 === 1) expectSoundTree(manuscript);
    }
    expectSameAsScan(manuscript);
  });

  it("does not measure paragraphs that are gone", () => {
    const manuscript = load(100, randomGenerator(23));
    manuscript.measureAll(widthOf);
    const id = manuscript.paragraphs[50].id;
    manuscript.apply({
      operations: [
        { type: "replaceText", id, from: 0, to: 0, insert: "x" },
        { type: "removeParagraphs", ids: [id] },
      ],
      origin: "input",
    });
    const measured: number[] = [];
    manuscript.measureChanged((paragraph) => {
      measured.push(paragraph.id);
      return widthOf(paragraph);
    });
    expect(measured).toEqual([]);
  });

  it("rebuilds when most paragraphs are pasted or removed", () => {
    const next = randomGenerator(5);
    const manuscript = load(30, next);
    manuscript.measureAll(widthOf);
    const items = Array.from({ length: 3000 }, () => ({
      id: manuscript.allocateId(),
      source: randomSource(next),
    }));
    const afterId = manuscript.paragraphs[12].id;
    const pasted = manuscript.apply({
      operations: [{ type: "insertParagraphs", afterId, items }],
      origin: "paste",
    });
    manuscript.measureChanged(widthOf);
    expectSoundTree(manuscript);
    expectSameAsScan(manuscript);
    manuscript.apply({ operations: pasted.inverse, origin: "undo" });
    expect(manuscript.length).toBe(30);
    expectSoundTree(manuscript);
    expectSameAsScan(manuscript);
  });

  it("restores every sum when a transaction fails half way", () => {
    const manuscript = load(200, randomGenerator(9));
    manuscript.measureAll(widthOf);
    const before = manuscript.serialize();
    const id = manuscript.paragraphs[90].id;
    expect(() =>
      manuscript.apply({
        operations: [
          { type: "split", id, at: 0, newId: manuscript.allocateId() },
          { type: "removeParagraphs", ids: manuscript.paragraphs.slice(20, 60).map((p) => p.id) },
          { type: "join", id, nextId: id },
        ],
        origin: "input",
      }),
    ).toThrow(ModelError);
    manuscript.measureChanged(widthOf);
    expect(manuscript.serialize()).toBe(before);
    expectSoundTree(manuscript);
    expectSameAsScan(manuscript);
  });

  it("measures only the paragraphs changed since the last call", () => {
    const manuscript = load(300, randomGenerator(13));
    manuscript.measureAll(widthOf);
    const measured: number[] = [];
    const recordWidth = (paragraph: Paragraph): number => {
      measured.push(paragraph.id);
      return widthOf(paragraph);
    };
    const id = manuscript.paragraphs[150].id;
    const newId = manuscript.allocateId();
    manuscript.apply({ operations: [{ type: "split", id, at: 0, newId }], origin: "input" });
    manuscript.measureChanged(recordWidth);
    expect(measured.toSorted((a, b) => a - b)).toEqual([id, newId]);
    manuscript.measureChanged(recordWidth);
    expect(measured.length).toBe(2);
  });
});
