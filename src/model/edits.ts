import type { HeadingLevel } from "../aozora/heading";
import { READING_CLOSE } from "../aozora/notation";
import { annotationSource, headingLineSource, rubySource } from "../aozora/print";
import type { Manuscript } from "./manuscript";
import type { ModelPosition, ModelSelection, Operation } from "./operations";
import { lineNodeOf, type Paragraph } from "./paragraph";

export function newId(manuscript: Manuscript): number {
  return manuscript.allocateId();
}

export function insertText(manuscript: Manuscript, at: ModelPosition, text: string): Operation[] {
  const lines = text.split("\n");
  if (lines.length === 1) {
    return text
      ? [
          {
            type: "replaceText",
            id: at.id,
            from: at.sourceOffset,
            to: at.sourceOffset,
            insert: text,
          },
        ]
      : [];
  }
  const tailId = newId(manuscript);
  const operations: Operation[] = [
    { type: "split", id: at.id, at: at.sourceOffset, newId: tailId },
  ];
  if (lines[0]) {
    operations.push({
      type: "replaceText",
      id: at.id,
      from: at.sourceOffset,
      to: at.sourceOffset,
      insert: lines[0],
    });
  }
  const middle = lines.slice(1, -1);
  if (middle.length > 0) {
    operations.push({
      type: "insertParagraphs",
      afterId: at.id,
      items: middle.map((source) => ({ id: newId(manuscript), source })),
    });
  }
  const last = lines[lines.length - 1];
  if (last) operations.push({ type: "replaceText", id: tailId, from: 0, to: 0, insert: last });
  return operations;
}

export function deleteRange(manuscript: Manuscript, selection: ModelSelection): Operation[] {
  const [start, end] = ordered(manuscript, selection.anchor, selection.head);
  if (start.id === end.id) {
    return start.sourceOffset === end.sourceOffset
      ? []
      : [
          {
            type: "replaceText",
            id: start.id,
            from: start.sourceOffset,
            to: end.sourceOffset,
            insert: "",
          },
        ];
  }
  const i = manuscript.indexOf(start.id);
  const j = manuscript.indexOf(end.id);
  const operations: Operation[] = [];
  const startLength = manuscript.paragraphs[i].source.length;
  if (start.sourceOffset < startLength)
    operations.push({
      type: "replaceText",
      id: start.id,
      from: start.sourceOffset,
      to: startLength,
      insert: "",
    });
  if (end.sourceOffset > 0)
    operations.push({ type: "replaceText", id: end.id, from: 0, to: end.sourceOffset, insert: "" });
  if (j - i > 1) {
    operations.push({
      type: "removeParagraphs",
      ids: manuscript.paragraphs.slice(i + 1, j).map((paragraph) => paragraph.id),
    });
  }
  operations.push({ type: "join", id: start.id, nextId: end.id });
  return operations;
}

export function setHeading(
  manuscript: Manuscript,
  id: number,
  level: HeadingLevel | null,
): Operation[] {
  const paragraph = manuscript.paragraphById(id);
  if (!paragraph) return [];
  const node = lineNodeOf(paragraph);
  const body = node.heading
    ? paragraph.source.slice(node.body.start, node.body.end)
    : paragraph.source;
  const line = level ? headingLineSource(body, level) : body;
  if (level && !line) return [];
  if (line === paragraph.source) return [];
  return [{ type: "replaceText", id, from: 0, to: paragraph.source.length, insert: line }];
}

export function toggleHeading(
  manuscript: Manuscript,
  id: number,
  level: HeadingLevel,
): Operation[] {
  const paragraph = manuscript.paragraphById(id);
  if (!paragraph) return [];
  return setHeading(manuscript, id, paragraph.heading === level ? null : level);
}

export type Notation = "ruby" | "tcy" | "bouten";

export function annotate(
  manuscript: Manuscript,
  selection: ModelSelection,
  kind: Notation,
  readingText = "",
): { operations: Operation[]; end: ModelPosition } | { error: "empty" | "multiple" | "notation" } {
  const [start, end] = ordered(manuscript, selection.anchor, selection.head);
  if (start.id !== end.id) return { error: "multiple" };
  if (start.sourceOffset === end.sourceOffset) return { error: "empty" };
  const paragraph = manuscript.paragraphById(start.id);
  if (!paragraph) return { error: "empty" };
  const node = lineNodeOf(paragraph);
  if (start.sourceOffset < node.body.start || end.sourceOffset > node.body.end)
    return { error: "notation" };
  for (const inlineNode of node.children) {
    if (
      inlineNode.type !== "text" &&
      inlineNode.span.start < end.sourceOffset &&
      inlineNode.span.end > start.sourceOffset
    )
      return { error: "notation" };
  }
  const text = paragraph.source.slice(start.sourceOffset, end.sourceOffset);
  const insert = kind === "ruby" ? rubySource(text, readingText) : annotationSource(text, kind);
  return {
    operations: [
      { type: "replaceText", id: start.id, from: start.sourceOffset, to: end.sourceOffset, insert },
    ],
    end: { id: start.id, sourceOffset: start.sourceOffset + insert.length, association: 1 },
  };
}

export function removeNotation(manuscript: Manuscript, selection: ModelSelection): Operation[] {
  const [start, end] = ordered(manuscript, selection.anchor, selection.head);
  const i = manuscript.indexOf(start.id);
  const j = manuscript.indexOf(end.id);
  const operations: Operation[] = [];
  for (let k = i; k <= j; k++) {
    const paragraph = manuscript.paragraphs[k];
    const from = k === i ? start.sourceOffset : 0;
    const to = k === j ? end.sourceOffset : paragraph.source.length;
    const touched = lineNodeOf(paragraph)
      .children.filter(
        (inlineNode) =>
          inlineNode.type !== "text" &&
          (from === to
            ? inlineNode.span.start <= from && from <= inlineNode.span.end
            : inlineNode.span.start < to && inlineNode.span.end > from),
      )
      .reverse();
    for (const inlineNode of touched) {
      const text =
        inlineNode.type === "ruby"
          ? inlineNode.base
          : inlineNode.type === "text"
            ? inlineNode.value
            : inlineNode.content;
      operations.push({
        type: "replaceText",
        id: paragraph.id,
        from: inlineNode.span.start,
        to: inlineNode.span.end,
        insert: text,
      });
    }
  }
  return operations;
}

function ordered(
  manuscript: Manuscript,
  first: ModelPosition,
  second: ModelPosition,
): [ModelPosition, ModelPosition] {
  const firstIndex = manuscript.indexOf(first.id);
  const secondIndex = manuscript.indexOf(second.id);
  return firstIndex < secondIndex ||
    (firstIndex === secondIndex && first.sourceOffset <= second.sourceOffset)
    ? [first, second]
    : [second, first];
}

export function textDiff(id: number, before: string, after: string): Operation {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let beforeEnd = before.length;
  let afterEnd = after.length;
  while (beforeEnd > start && afterEnd > start && before[beforeEnd - 1] === after[afterEnd - 1]) {
    beforeEnd--;
    afterEnd--;
  }
  return {
    type: "replaceText",
    id,
    from: start,
    to: beforeEnd,
    insert: after.slice(start, afterEnd),
  };
}

export function emptyRubyJustClosed(
  manuscript: Manuscript,
  operations: Operation[],
  selection: ModelSelection,
): ModelPosition | null {
  if (
    selection.anchor.id !== selection.head.id ||
    selection.anchor.sourceOffset !== selection.head.sourceOffset
  )
    return null;
  const head = selection.head;
  const isTyped = operations.some(
    (operation) =>
      operation.type === "replaceText" &&
      operation.id === head.id &&
      operation.insert.endsWith(READING_CLOSE) &&
      operation.from + operation.insert.length === head.sourceOffset,
  );
  const paragraph = isTyped ? manuscript.paragraphById(head.id) : undefined;
  if (!paragraph) return null;
  for (const inlineNode of lineNodeOf(paragraph).children) {
    if (
      inlineNode.type === "ruby" &&
      inlineNode.readingText === "" &&
      inlineNode.span.end === head.sourceOffset
    ) {
      return { ...head, sourceOffset: inlineNode.reading.start };
    }
  }
  return null;
}

export function splitOperations(
  manuscript: Manuscript,
  position: ModelPosition,
  newId: number,
): Operation[] {
  const paragraph = manuscript.paragraphById(position.id)!;
  if (!paragraph.heading)
    return [{ type: "split", id: paragraph.id, at: position.sourceOffset, newId }];
  const node = lineNodeOf(paragraph);
  const body = paragraph.source.slice(node.body.start, node.body.end);
  const at = Math.max(0, Math.min(position.sourceOffset - node.body.start, body.length));
  if (at === 0) return [{ type: "split", id: paragraph.id, at: 0, newId }];
  const head = headingLineSource(body.slice(0, at), paragraph.heading);
  return [
    { type: "replaceText", id: paragraph.id, from: 0, to: paragraph.source.length, insert: head },
    {
      type: "insertParagraphs",
      afterId: paragraph.id,
      items: [{ id: newId, source: body.slice(at) }],
    },
  ];
}

export function joinOperations(previous: Paragraph, next: Paragraph): Operation[] {
  if (!previous.heading && !next.heading)
    return [{ type: "join", id: previous.id, nextId: next.id }];
  const body = (paragraph: Paragraph) => {
    if (!paragraph.heading) return paragraph.source;
    const node = lineNodeOf(paragraph);
    return paragraph.source.slice(node.body.start, node.body.end);
  };
  const joined = body(previous) + body(next);
  const merged = previous.heading ? headingLineSource(joined, previous.heading) : joined;
  return [
    { type: "replaceText", id: previous.id, from: 0, to: previous.source.length, insert: merged },
    { type: "removeParagraphs", ids: [next.id] },
  ];
}

export function lineDiffOperations(manuscript: Manuscript, lines: string[]): Operation[] {
  const old = manuscript.paragraphs;
  let prefixLength = 0;
  while (
    prefixLength < old.length &&
    prefixLength < lines.length &&
    old[prefixLength].source === lines[prefixLength]
  )
    prefixLength++;
  let suffixLength = 0;
  while (
    suffixLength < old.length - prefixLength &&
    suffixLength < lines.length - prefixLength &&
    old[old.length - 1 - suffixLength].source === lines[lines.length - 1 - suffixLength]
  ) {
    suffixLength++;
  }
  const removedCount = old.length - prefixLength - suffixLength;
  const insertedCount = lines.length - prefixLength - suffixLength;
  const operations: Operation[] = [];
  const common = Math.min(removedCount, insertedCount);
  for (let j = 0; j < common; j++) {
    const paragraph = old[prefixLength + j];
    if (paragraph.source === lines[prefixLength + j]) continue;
    operations.push({
      type: "replaceText",
      id: paragraph.id,
      from: 0,
      to: paragraph.source.length,
      insert: lines[prefixLength + j],
    });
  }
  if (insertedCount > removedCount) {
    const afterId =
      prefixLength + removedCount - 1 >= 0 ? old[prefixLength + removedCount - 1].id : null;
    operations.push({
      type: "insertParagraphs",
      afterId,
      items: lines
        .slice(prefixLength + removedCount, prefixLength + insertedCount)
        .map((source) => ({ id: manuscript.allocateId(), source })),
    });
  } else if (removedCount > insertedCount) {
    operations.push({
      type: "removeParagraphs",
      ids: old
        .slice(prefixLength + insertedCount, prefixLength + removedCount)
        .map((paragraph) => paragraph.id),
    });
  }
  return operations;
}
