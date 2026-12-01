export interface ReplaceText {
  readonly type: "replaceText";
  readonly id: number;
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}
export interface Split {
  readonly type: "split";
  readonly id: number;
  readonly at: number;
  readonly newId: number;
}
export interface Join {
  readonly type: "join";
  readonly id: number;
  readonly nextId: number;
}
export interface InsertParagraphs {
  readonly type: "insertParagraphs";
  readonly afterId: number | null;
  readonly items: readonly { readonly id: number; readonly source: string }[];
}
export interface RemoveParagraphs {
  readonly type: "removeParagraphs";
  readonly ids: readonly number[];
}

export type Operation = ReplaceText | Split | Join | InsertParagraphs | RemoveParagraphs;

export interface ModelPosition {
  readonly id: number;
  readonly sourceOffset: number;
  readonly association: -1 | 1;
}

export interface ModelSelection {
  readonly anchor: ModelPosition;
  readonly head: ModelPosition;
}

export type AppliedOperation =
  | { readonly operation: ReplaceText }
  | { readonly operation: Split }
  | { readonly operation: Join; readonly joinedAt: number }
  | { readonly operation: InsertParagraphs }
  | { readonly operation: RemoveParagraphs; readonly landing: ModelPosition };

export function mapPosition(position: ModelPosition, applied: AppliedOperation): ModelPosition {
  const { operation } = applied;
  switch (operation.type) {
    case "replaceText": {
      if (position.id !== operation.id || position.sourceOffset < operation.from) return position;
      if (position.sourceOffset > operation.to)
        return {
          ...position,
          sourceOffset:
            position.sourceOffset + operation.insert.length - (operation.to - operation.from),
        };
      return {
        ...position,
        sourceOffset:
          position.association < 0 ? operation.from : operation.from + operation.insert.length,
      };
    }
    case "split": {
      if (position.id !== operation.id) return position;
      if (
        position.sourceOffset > operation.at ||
        (position.sourceOffset === operation.at && position.association > 0)
      ) {
        return {
          id: operation.newId,
          sourceOffset: position.sourceOffset - operation.at,
          association: position.association,
        };
      }
      return position;
    }
    case "join": {
      if (position.id !== operation.nextId) return position;
      return {
        id: operation.id,
        sourceOffset: (applied as { joinedAt: number }).joinedAt + position.sourceOffset,
        association: position.association,
      };
    }
    case "insertParagraphs":
      return position;
    case "removeParagraphs":
      return operation.ids.includes(position.id)
        ? { ...(applied as { landing: ModelPosition }).landing, association: position.association }
        : position;
  }
}

export function mapSelection(
  selection: ModelSelection,
  applied: readonly AppliedOperation[],
): ModelSelection {
  let { anchor, head } = selection;
  for (const appliedOperation of applied) {
    anchor = mapPosition(anchor, appliedOperation);
    head = mapPosition(head, appliedOperation);
  }
  return { anchor, head };
}
