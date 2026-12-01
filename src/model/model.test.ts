// @vitest-environment node
import { describe, it, expect } from "vitest";
import { parseInline, parseLine, viewText } from "../aozora/line";
import { Manuscript, ModelError, type AppliedTransaction, type Change } from "./manuscript";
import { History } from "./history";
import { annotate, deleteRange, insertText, removeNotation, setHeading } from "./edits";
import { mapPosition, type ModelPosition, type Operation } from "./operations";
import { lineNodeOf, viewTextOf } from "./paragraph";
import { paragraphViewToSource, toViewOffset } from "./position";

const FRAGMENTS = [
  "漢字",
  "東京",
  "ひらがな",
  "AB",
  "12",
  "\u3000",
  "｜",
  "|",
  "《",
  "》",
  "《かな》",
  "［＃「",
  "」は縦中横］",
  "」に傍点］",
  "AB［＃「AB」は縦中横］",
  "春［＃「春」に傍点］",
  '<&"',
];

function randomGenerator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function randomLine(next: () => number): string {
  const roll = next();
  if (roll < 0.15) return "";
  let line = "";
  const n = 1 + Math.floor(next() * 5);
  for (let k = 0; k < n; k++) line += FRAGMENTS[Math.floor(next() * FRAGMENTS.length)];
  if (roll < 0.35 && line.trim()) {
    const level = ["大", "中", "小"][Math.floor(next() * 3)];
    line = `${next() < 0.3 ? "\u3000" : ""}${line}［＃「${viewText(parseInline(line))}」は${level}見出し］`;
  }
  return line;
}

function corpus(lines: number, seed: number): string {
  const next = randomGenerator(seed);
  return Array.from({ length: lines }, () => randomLine(next)).join("\n");
}

const SAMPLES = [
  "",
  "\n",
  "\n\n\n",
  "末尾の改行\n",
  "吾輩《わがはい》は猫\n\n序章［＃「序章」は大見出し］\n\u3000本文",
];

function randomOperation(manuscript: Manuscript, next: () => number): Operation {
  const n = manuscript.length;
  const pick = () => manuscript.paragraphs[Math.floor(next() * n)];
  const roll = next();
  if (roll < 0.45) {
    const paragraph = pick();
    const from = Math.floor(next() * (paragraph.source.length + 1));
    const to = from + Math.floor(next() * (paragraph.source.length - from + 1));
    const insert = next() < 0.3 ? "" : FRAGMENTS[Math.floor(next() * FRAGMENTS.length)];
    return { type: "replaceText", id: paragraph.id, from, to, insert };
  }
  if (roll < 0.6) {
    const paragraph = pick();
    return {
      type: "split",
      id: paragraph.id,
      at: Math.floor(next() * (paragraph.source.length + 1)),
      newId: manuscript.allocateId(),
    };
  }
  if (roll < 0.72 && n > 1) {
    const i = Math.floor(next() * (n - 1));
    return {
      type: "join",
      id: manuscript.paragraphs[i].id,
      nextId: manuscript.paragraphs[i + 1].id,
    };
  }
  if (roll < 0.86) {
    const afterId = next() < 0.15 ? null : pick().id;
    const k = 1 + Math.floor(next() * 3);
    return {
      type: "insertParagraphs",
      afterId,
      items: Array.from({ length: k }, () => ({
        id: manuscript.allocateId(),
        source: randomLine(next),
      })),
    };
  }
  if (n > 1) {
    const i = Math.floor(next() * n);
    const k = 1 + Math.floor(next() * Math.min(3, n - 1));
    const ids = manuscript.paragraphs.slice(i, Math.min(n, i + k)).map((paragraph) => paragraph.id);
    if (ids.length < n) return { type: "removeParagraphs", ids };
  }
  const paragraph = pick();
  return { type: "replaceText", id: paragraph.id, from: 0, to: 0, insert: "x" };
}

function applyReference(lines: string[], ids: number[], operation: Operation): void {
  const at = (id: number) => ids.indexOf(id);
  switch (operation.type) {
    case "replaceText": {
      const i = at(operation.id);
      lines[i] =
        lines[i].slice(0, operation.from) + operation.insert + lines[i].slice(operation.to);
      return;
    }
    case "split": {
      const i = at(operation.id);
      lines.splice(i, 1, lines[i].slice(0, operation.at), lines[i].slice(operation.at));
      ids.splice(i + 1, 0, operation.newId);
      return;
    }
    case "join": {
      const i = at(operation.id);
      lines.splice(i, 2, lines[i] + lines[i + 1]);
      ids.splice(i + 1, 1);
      return;
    }
    case "insertParagraphs": {
      const i = operation.afterId === null ? 0 : at(operation.afterId) + 1;
      lines.splice(i, 0, ...operation.items.map((item) => item.source));
      ids.splice(i, 0, ...operation.items.map((item) => item.id));
      return;
    }
    case "removeParagraphs": {
      const i = at(operation.ids[0]);
      lines.splice(i, operation.ids.length);
      ids.splice(i, operation.ids.length);
      return;
    }
  }
}

function applyChanges(text: string, changes: readonly Change[]): string {
  for (const change of changes)
    text = text.slice(0, change.from) + change.insert + text.slice(change.to);
  return text;
}

const ids = (manuscript: Manuscript) => manuscript.paragraphs.map((paragraph) => paragraph.id);

describe("Manuscript: load and serialize", () => {
  it("round-trips samples and a generated corpus byte for byte", () => {
    for (const text of [...SAMPLES, corpus(5000, 20261005)]) {
      expect(Manuscript.load(text).serialize()).toBe(text);
    }
  });

  it("parses only lines that can hold notation, matching parseLine", () => {
    const manuscript = Manuscript.load("plain\n東京《とうきょう》\n序章［＃「序章」は大見出し］\n");
    expect(manuscript.paragraphs[0].node).toBeUndefined();
    expect(manuscript.paragraphs[1].node).toBeDefined();
    for (const paragraph of manuscript.paragraphs) {
      const line = parseLine(paragraph.source);
      expect(lineNodeOf(paragraph).source).toBe(paragraph.source);
      expect(paragraph.viewLength).toBe(viewText(line.children).length);
      expect(paragraph.heading).toBe(line.heading?.level ?? null);
    }
  });
});

const RANDOM_SEQUENCES = { timeout: 30_000 };

describe("Manuscript: random operation sequences against string[]", () => {
  it("keeps every derived view equal to a fresh computation", RANDOM_SEQUENCES, () => {
    const next = randomGenerator(7);
    for (let run = 0; run < 1000; run++) {
      const text = corpus(1 + Math.floor(next() * 8), 1000 + run);
      const manuscript = Manuscript.load(text);
      const lines = text.split("\n");
      const referenceIds = ids(manuscript);
      let position: ModelPosition = {
        id: manuscript.paragraphs[0].id,
        sourceOffset: 0,
        association: 1,
      };
      for (let step = 0; step < 50; step++) {
        const before = manuscript.serialize();
        const beforeIds = ids(manuscript);
        const operation = randomOperation(manuscript, next);
        const applied = manuscript.apply({ operations: [operation], origin: "input", time: step });
        applyReference(lines, referenceIds, operation);

        expect(manuscript.serialize()).toBe(lines.join("\n"));
        expect(ids(manuscript)).toEqual(referenceIds);
        expect(new Set(referenceIds).size).toBe(referenceIds.length);
        expect(applyChanges(before, applied.changes)).toBe(manuscript.serialize());
        position = mapPosition(position, applied.applied[0]);
        const paragraphIndex = manuscript.indexOf(position.id);
        expect(paragraphIndex).toBeGreaterThanOrEqual(0);
        expect(position.sourceOffset).toBeGreaterThanOrEqual(0);
        expect(position.sourceOffset).toBeLessThanOrEqual(
          manuscript.paragraphs[paragraphIndex].source.length,
        );

        if (step % 10 === 9) checkDerived(manuscript);

        const after = manuscript.serialize();
        manuscript.apply({ operations: applied.inverse, origin: "undo" });
        expect(manuscript.serialize()).toBe(before);
        expect(ids(manuscript)).toEqual(beforeIds);
        manuscript.apply({ operations: applied.specification.operations, origin: "redo" });
        expect(manuscript.serialize()).toBe(after);
      }
      checkDerived(manuscript);
    }
  });
});

function checkDerived(manuscript: Manuscript): void {
  let sourceOffset = 0;
  let view = 0;
  manuscript.paragraphs.forEach((paragraph, i) => {
    const line = parseLine(paragraph.source);
    expect(paragraph.viewLength).toBe(viewText(line.children).length);
    expect(paragraph.heading).toBe(line.heading?.level ?? null);
    expect(manuscript.sourceStartOf(i)).toBe(sourceOffset);
    expect(manuscript.viewStartOf(i)).toBe(view);
    expect(viewTextOf(paragraph)).toBe(viewText(line.children));
    expect(manuscript.indexOf(paragraph.id)).toBe(i);
    sourceOffset += paragraph.source.length + 1;
    view += paragraph.viewLength;
  });
  const fresh: [number, string, string, number][] = [];
  let offset = 0;
  manuscript.paragraphs.forEach((paragraph, i) => {
    const line = parseLine(paragraph.source);
    if (line.heading) fresh.push([i, line.heading.level, viewText(line.children), offset]);
    offset += viewText(line.children).length;
  });
  expect(
    manuscript
      .headings()
      .map((heading) => [heading.index, heading.level, heading.text, heading.viewOffset]),
  ).toEqual(fresh);
}

describe("Manuscript: document offsets", () => {
  function referenceMaps(text: string) {
    const shownAt: number[] = [];
    let lineStart = 0;
    for (const source of text.split("\n")) {
      for (const node of parseLine(source).children) {
        const { start, end } = node.span;
        if (node.type === "text") {
          for (let k = start; k < end; k++) shownAt.push(lineStart + k);
        } else {
          const first = node.type === "ruby" && node.isExplicit ? start + 1 : start;
          const shown = node.type === "ruby" ? node.base.length : node.content.length;
          for (let k = 0; k < shown; k++) shownAt.push(lineStart + first + k);
        }
      }
      lineStart += source.length + 1;
    }
    const total = shownAt.length;
    return {
      total,
      sourceToView: (offset: number) =>
        offset < 0 || offset > text.length
          ? total
          : shownAt.filter((shown) => shown < offset).length,
      viewToSource: (offset: number) =>
        total > 0 && offset < total ? shownAt[Math.max(0, offset)] : text.length,
    };
  }

  function expectSameMaps(manuscript: Manuscript): void {
    const text = manuscript.serialize();
    const reference = referenceMaps(text);
    expect(manuscript.totalViewLength()).toBe(reference.total);
    let previous = 0;
    manuscript.paragraphs.forEach((paragraph, i) => {
      const start = manuscript.sourceStartOf(i);
      for (let sourceOffset = 0; sourceOffset <= paragraph.source.length; sourceOffset++) {
        const view = toViewOffset(manuscript, { id: paragraph.id, sourceOffset, association: 1 });
        if (view !== reference.sourceToView(start + sourceOffset) || view < previous)
          throw new Error(
            `toViewOffset ${paragraph.id}:${sourceOffset} in ${JSON.stringify(text)}`,
          );
        previous = view;
      }
      const viewStart = manuscript.viewStartOf(i);
      for (let viewOffset = 0; viewOffset <= paragraph.viewLength; viewOffset++) {
        const sourceOffset = paragraphViewToSource(paragraph, viewOffset);
        if (
          toViewOffset(manuscript, { id: paragraph.id, sourceOffset, association: 1 }) !==
          viewStart + viewOffset
        )
          throw new Error(
            `paragraphViewToSource ${paragraph.id}:${viewOffset} in ${JSON.stringify(text)}`,
          );
      }
    });
  }

  it("equal the character table's maps, before and after random edits", () => {
    for (const text of [...SAMPLES, corpus(300, 3), corpus(300, 4)])
      expectSameMaps(Manuscript.load(text));
    const next = randomGenerator(11);
    const manuscript = Manuscript.load(corpus(200, 5));
    for (let k = 0; k < 200; k++) {
      manuscript.apply({ operations: [randomOperation(manuscript, next)], origin: "input" });
      if (k % 20 === 0) expectSameMaps(manuscript);
    }
    expectSameMaps(manuscript);
  });

  it("finds paragraphs by offset like a linear scan", () => {
    const manuscript = Manuscript.load(corpus(200, 6));
    const text = manuscript.serialize();
    for (let offset = 0; offset <= text.length; offset++) {
      let i = 0;
      while (i + 1 < manuscript.length && manuscript.sourceStartOf(i + 1) <= offset) i++;
      expect(manuscript.paragraphAtSource(offset)).toBe(i);
    }
    const totalView = manuscript.totalViewLength();
    for (let viewOffset = 0; viewOffset <= totalView + 1; viewOffset++) {
      let startIndex = 0;
      while (
        startIndex + 1 < manuscript.length &&
        manuscript.viewStartOf(startIndex + 1) <= viewOffset
      )
        startIndex++;
      expect(manuscript.paragraphAtView(viewOffset, false)).toBe(startIndex);

      let endIndex = 0;
      while (endIndex + 1 < manuscript.length && manuscript.viewStartOf(endIndex + 1) < viewOffset)
        endIndex++;
      expect(manuscript.paragraphAtView(viewOffset, true)).toBe(endIndex);
    }
  });
});

describe("Manuscript: atomicity", () => {
  it("rolls back a transaction whose operation fails, leaving text and ids unchanged", () => {
    const manuscript = Manuscript.load("あ\nい\nう");
    const before = manuscript.serialize();
    const [firstId, secondId] = ids(manuscript);
    expect(() =>
      manuscript.apply({
        origin: "input",
        operations: [
          { type: "replaceText", id: firstId, from: 0, to: 1, insert: "X" },
          { type: "split", id: secondId, at: 0, newId: manuscript.allocateId() },
          { type: "replaceText", id: secondId, from: 5, to: 9, insert: "" },
        ],
      }),
    ).toThrow(ModelError);
    expect(manuscript.serialize()).toBe(before);
    expect(ids(manuscript)).toEqual([0, 1, 2]);
    expect(manuscript.sourceStartOf(2)).toBe(4);
  });

  it("rejects operations that break invariants", () => {
    const manuscript = Manuscript.load("あ\nい");
    const bad: Operation[] = [
      { type: "replaceText", id: 0, from: 0, to: 0, insert: "\n" },
      { type: "split", id: 0, at: 0, newId: 1 },
      { type: "join", id: 1, nextId: 0 },
      { type: "removeParagraphs", ids: [0, 1] },
      { type: "insertParagraphs", afterId: 0, items: [] },
      { type: "replaceText", id: 99, from: 0, to: 0, insert: "" },
    ];
    for (const operation of bad)
      expect(() => manuscript.apply({ operations: [operation], origin: "input" })).toThrow(
        ModelError,
      );
    expect(manuscript.serialize()).toBe("あ\nい");
  });
});

describe("mapPosition", () => {
  it("follows each operation, honoring the association at the edit boundary", () => {
    const manuscript = Manuscript.load("abcd\nef");
    const transaction = manuscript.apply({
      operations: [{ type: "replaceText", id: 0, from: 1, to: 3, insert: "XYZ" }],
      origin: "input",
    });
    const mapped = (sourceOffset: number, association: -1 | 1) =>
      mapPosition({ id: 0, sourceOffset, association }, transaction.applied[0]);
    expect(mapped(0, 1).sourceOffset).toBe(0);
    expect(mapped(2, -1).sourceOffset).toBe(1);
    expect(mapped(2, 1).sourceOffset).toBe(4);
    expect(mapped(4, 1).sourceOffset).toBe(5);

    const split = manuscript.apply({
      operations: [{ type: "split", id: 0, at: 2, newId: 5 }],
      origin: "input",
    });
    expect(mapPosition({ id: 0, sourceOffset: 2, association: -1 }, split.applied[0])).toEqual({
      id: 0,
      sourceOffset: 2,
      association: -1,
    });
    expect(mapPosition({ id: 0, sourceOffset: 2, association: 1 }, split.applied[0])).toEqual({
      id: 5,
      sourceOffset: 0,
      association: 1,
    });

    const joined = manuscript.apply({
      operations: [{ type: "join", id: 0, nextId: 5 }],
      origin: "input",
    });
    expect(mapPosition({ id: 5, sourceOffset: 1, association: 1 }, joined.applied[0])).toEqual({
      id: 0,
      sourceOffset: 3,
      association: 1,
    });

    const removal = manuscript.apply({
      operations: [{ type: "removeParagraphs", ids: [1] }],
      origin: "input",
    });
    expect(mapPosition({ id: 1, sourceOffset: 1, association: 1 }, removal.applied[0])).toEqual({
      id: 0,
      sourceOffset: 5,
      association: 1,
    });
  });
});

describe("History", () => {
  function typing(
    manuscript: Manuscript,
    history: History,
    id: number,
    at: number,
    character: string,
    time: number,
  ): void {
    history.record(
      manuscript.apply({
        operations: [{ type: "replaceText", id, from: at, to: at, insert: character }],
        origin: "input",
        time,
      }),
    );
  }

  it("undoes everything back to the start and redoes to the end, restoring ids", () => {
    const next = randomGenerator(21);
    const manuscript = Manuscript.load(corpus(20, 22));
    const history = new History({ groupDelayMs: 0 });
    const start = manuscript.serialize();
    const startIds = ids(manuscript);
    for (let k = 0; k < 100; k++)
      history.record(
        manuscript.apply({
          operations: [randomOperation(manuscript, next)],
          origin: "command",
          time: k,
        }),
      );
    const end = manuscript.serialize();
    const endIds = ids(manuscript);
    while (history.canUndo) history.undo(manuscript);
    expect(manuscript.serialize()).toBe(start);
    expect(ids(manuscript)).toEqual(startIds);
    while (history.canRedo) history.redo(manuscript);
    expect(manuscript.serialize()).toBe(end);
    expect(ids(manuscript)).toEqual(endIds);
    for (let k = 0; k < 10; k++) {
      history.undo(manuscript);
      history.redo(manuscript);
    }
    expect(manuscript.serialize()).toBe(end);
  });

  it("groups consecutive typing within the delay and splits otherwise", () => {
    const manuscript = Manuscript.load("\n");
    const history = new History();
    typing(manuscript, history, 0, 0, "あ", 0);
    typing(manuscript, history, 0, 1, "い", 100);
    typing(manuscript, history, 0, 2, "う", 200);
    typing(manuscript, history, 0, 3, "え", 1000);
    typing(manuscript, history, 1, 0, "お", 1100);
    history.record(
      manuscript.apply({
        operations: [{ type: "replaceText", id: 1, from: 1, to: 1, insert: "か" }],
        origin: "ime",
        time: 1150,
      }),
    );
    history.record(
      manuscript.apply({
        operations: [{ type: "split", id: 1, at: 2, newId: manuscript.allocateId() }],
        origin: "input",
        time: 1200,
      }),
    );
    expect(manuscript.serialize()).toBe("あいうえ\nおか\n");
    const steps: string[] = [];
    while (history.canUndo) {
      history.undo(manuscript);
      steps.push(manuscript.serialize());
    }
    expect(steps).toEqual(["あいうえ\nおか", "あいうえ\nお", "あいうえ\n", "あいう\n", "\n"]);
  });

  it("keeps typing apart from an entry with a structural operation (an indented Enter)", () => {
    const manuscript = Manuscript.load("　本文");
    const history = new History();
    const newId = manuscript.allocateId();
    history.record(
      manuscript.apply({
        operations: [
          { type: "split", id: 0, at: 3, newId },
          { type: "replaceText", id: newId, from: 0, to: 0, insert: "　" },
        ],
        origin: "input",
        time: 0,
      }),
    );
    typing(manuscript, history, newId, 1, "次", 100);
    history.undo(manuscript);
    expect(manuscript.serialize()).toBe("　本文\n　");
  });

  it("returns the selection before the edit and clears on external edits", () => {
    const manuscript = Manuscript.load("あ");
    const history = new History();
    const selectionBefore = {
      anchor: { id: 0, sourceOffset: 1, association: 1 as const },
      head: { id: 0, sourceOffset: 1, association: 1 as const },
    };
    history.record(
      manuscript.apply({
        operations: [{ type: "replaceText", id: 0, from: 1, to: 1, insert: "い" }],
        origin: "input",
        selectionBefore,
      }),
    );
    expect(history.undo(manuscript)?.selection).toEqual(selectionBefore);
    history.redo(manuscript);
    history.record(
      manuscript.apply({
        operations: [{ type: "replaceText", id: 0, from: 0, to: 0, insert: "外" }],
        origin: "external",
      }),
    );
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(false);
  });
});

describe("paragraph caches: version, width and parse", () => {
  it("an edit bumps only that paragraph's version and forgets its measured width", () => {
    const manuscript = Manuscript.load("あ\nい\nう");
    for (const paragraph of manuscript.paragraphs) paragraph.width = 40;
    const versions = manuscript.paragraphs.map((paragraph) => paragraph.version);
    manuscript.apply({
      operations: [{ type: "replaceText", id: 1, from: 0, to: 0, insert: "x" }],
      origin: "input",
    });
    expect(manuscript.paragraphs.map((paragraph) => paragraph.version)).toEqual([
      versions[0],
      versions[1] + 1,
      versions[2],
    ]);
    expect(manuscript.paragraphs.map((paragraph) => paragraph.width)).toEqual([40, NaN, 40]);
  });

  it("re-parses a paragraph only when its source changed", () => {
    const manuscript = Manuscript.load("東京《とうきょう》");
    const paragraph = manuscript.paragraphs[0];
    const node = lineNodeOf(paragraph);
    expect(lineNodeOf(paragraph)).toBe(node);
    manuscript.apply({
      operations: [{ type: "replaceText", id: paragraph.id, from: 0, to: 0, insert: "前" }],
      origin: "input",
    });
    expect(lineNodeOf(paragraph)).not.toBe(node);
    expect(lineNodeOf(paragraph).source).toBe(paragraph.source);
  });
});

describe("notation builders", () => {
  const selection = (id: number, from: number, to: number) => ({
    anchor: { id, sourceOffset: from, association: 1 as const },
    head: { id, sourceOffset: to, association: 1 as const },
  });

  it("annotate wraps plain text in ruby, tate-chu-yoko or bouten", () => {
    const manuscript = Manuscript.load("東京へ行く\n12月");
    const ruby = annotate(manuscript, selection(0, 0, 2), "ruby", "とうきょう");
    if ("error" in ruby) throw new Error(ruby.error);
    manuscript.apply({ operations: ruby.operations, origin: "command" });
    expect(manuscript.paragraphs[0].source).toBe("｜東京《とうきょう》へ行く");
    expect(ruby.end.sourceOffset).toBe("｜東京《とうきょう》".length);
    const tcy = annotate(manuscript, selection(1, 0, 2), "tcy");
    if ("error" in tcy) throw new Error(tcy.error);
    manuscript.apply({ operations: tcy.operations, origin: "command" });
    expect(manuscript.paragraphs[1].source).toBe("12［＃「12」は縦中横］月");
    const bouten = annotate(manuscript, selection(0, 11, 13), "bouten");
    if ("error" in bouten) throw new Error(bouten.error);
    manuscript.apply({ operations: bouten.operations, origin: "command" });
    expect(manuscript.paragraphs[0].source).toBe("｜東京《とうきょう》へ行く［＃「行く」に傍点］");
  });

  it("annotate refuses empty, multi-paragraph and notation-overlapping selections", () => {
    const manuscript = Manuscript.load("｜東京《とうきょう》へ\n次");
    expect(annotate(manuscript, selection(0, 1, 1), "tcy")).toEqual({ error: "empty" });
    expect(
      annotate(
        manuscript,
        {
          anchor: { id: 0, sourceOffset: 0, association: 1 },
          head: { id: 1, sourceOffset: 1, association: 1 },
        },
        "tcy",
      ),
    ).toEqual({
      error: "multiple",
    });
    expect(annotate(manuscript, selection(0, 1, 11), "bouten")).toEqual({ error: "notation" });
  });

  it("removeNotation replaces touched notation with its visible text", () => {
    const manuscript = Manuscript.load(
      "｜東京《とうきょう》とAB［＃「AB」は縦中横］\n強調［＃「強調」に傍点］",
    );
    manuscript.apply({
      operations: removeNotation(manuscript, {
        anchor: { id: 0, sourceOffset: 0, association: 1 },
        head: { id: 1, sourceOffset: 1, association: 1 },
      }),
      origin: "command",
    });
    expect(manuscript.serialize()).toBe("東京とAB\n強調");
    const secondManuscript = Manuscript.load("前｜東京《とうきょう》後");
    secondManuscript.apply({
      operations: removeNotation(secondManuscript, selection(0, 3, 3)),
      origin: "command",
    });
    expect(secondManuscript.serialize()).toBe("前東京後");
    expect(removeNotation(secondManuscript, selection(0, 0, 4))).toEqual([]);
  });
});

describe("builders", () => {
  it("insertText splits on newlines; deleteRange joins across paragraphs", () => {
    const manuscript = Manuscript.load("あいう\nえお");
    const at: ModelPosition = { id: 0, sourceOffset: 1, association: 1 };
    manuscript.apply({ operations: insertText(manuscript, at, "X\nY\nZ"), origin: "paste" });
    expect(manuscript.serialize()).toBe("あX\nY\nZいう\nえお");
    const first = manuscript.paragraphs[0];
    const last = manuscript.paragraphs[3];
    manuscript.apply({
      operations: deleteRange(manuscript, {
        anchor: { id: last.id, sourceOffset: 1, association: 1 },
        head: { id: first.id, sourceOffset: 1, association: 1 },
      }),
      origin: "cut",
    });
    expect(manuscript.serialize()).toBe("あお");
  });

  it("setHeading builds the annotated line and removes it again", () => {
    const manuscript = Manuscript.load("\u3000第一章");
    manuscript.apply({ operations: setHeading(manuscript, 0, "mid"), origin: "command" });
    expect(manuscript.serialize()).toBe("第一章［＃「第一章」は中見出し］");
    expect(manuscript.paragraphs[0].heading).toBe("mid");
    manuscript.apply({ operations: setHeading(manuscript, 0, "large"), origin: "command" });
    expect(manuscript.serialize()).toBe("第一章［＃「第一章」は大見出し］");
    manuscript.apply({ operations: setHeading(manuscript, 0, null), origin: "command" });
    expect(manuscript.serialize()).toBe("第一章");
    expect(setHeading(manuscript, 0, null)).toEqual([]);
  });
});

export type _Applied = AppliedTransaction;
