import { describe, it, expect } from "vitest";
import { boundaryKey, shortcutKey } from "./input";

function key(
  keyName: string,
  modifiers: {
    isMetaPressed?: boolean;
    isCtrlPressed?: boolean;
    isAltPressed?: boolean;
    isShiftPressed?: boolean;
  } = {},
) {
  return {
    key: keyName,
    metaKey: modifiers.isMetaPressed ?? false,
    ctrlKey: modifiers.isCtrlPressed ?? false,
    altKey: modifiers.isAltPressed ?? false,
    shiftKey: modifiers.isShiftPressed ?? false,
  } as KeyboardEvent;
}

describe("boundaryKey", () => {
  const cases: [string, KeyboardEvent, boolean, ReturnType<typeof boundaryKey>][] = [
    [
      "Cmd+Up is the paragraph start",
      key("ArrowUp", { isMetaPressed: true }),
      true,
      "paragraphStart",
    ],
    [
      "Cmd+Down is the paragraph end",
      key("ArrowDown", { isMetaPressed: true }),
      true,
      "paragraphEnd",
    ],
    [
      "Cmd+Right is the document start",
      key("ArrowRight", { isMetaPressed: true }),
      true,
      "documentStart",
    ],
    [
      "Cmd+Left is the document end",
      key("ArrowLeft", { isMetaPressed: true }),
      true,
      "documentEnd",
    ],
    [
      "Ctrl+A on macOS is the paragraph start",
      key("a", { isCtrlPressed: true }),
      true,
      "paragraphStart",
    ],
    [
      "Ctrl+E on macOS is the paragraph end",
      key("e", { isCtrlPressed: true }),
      true,
      "paragraphEnd",
    ],
    ["Ctrl+A off macOS is not a boundary key", key("a", { isCtrlPressed: true }), false, null],
    ["Home is the paragraph start", key("Home"), false, "paragraphStart"],
    ["End is the paragraph end", key("End"), false, "paragraphEnd"],
    [
      "Ctrl+Home is the document start",
      key("Home", { isCtrlPressed: true }),
      false,
      "documentStart",
    ],
    ["Ctrl+End is the document end", key("End", { isCtrlPressed: true }), false, "documentEnd"],
    [
      "an arrow with Alt held is not a boundary key",
      key("ArrowUp", { isMetaPressed: true, isAltPressed: true }),
      true,
      null,
    ],
    [
      "an arrow with both Cmd and Ctrl held is not a boundary key",
      key("ArrowUp", { isMetaPressed: true, isCtrlPressed: true }),
      true,
      null,
    ],
    [
      "Cmd with any other character is not a boundary key",
      key("a", { isMetaPressed: true }),
      true,
      null,
    ],
    ["an arrow without a modifier is not a boundary key", key("ArrowUp"), true, null],
  ];
  for (const [name, event, isMac, want] of cases) {
    it(name, () => {
      expect(boundaryKey(event, isMac)).toBe(want);
    });
  }
});

describe("shortcutKey", () => {
  it("distinguishes macOS Cmd shortcuts from Windows/Linux Ctrl shortcuts", () => {
    expect(shortcutKey(key("a", { isMetaPressed: true }), true)).toBe("selectAll");
    expect(shortcutKey(key("a", { isCtrlPressed: true }), true)).toBeNull();
    expect(shortcutKey(key("z", { isMetaPressed: true }), true)).toBe("undo");
    expect(shortcutKey(key("z", { isMetaPressed: true, isShiftPressed: true }), true)).toBe("redo");
    expect(shortcutKey(key("z", { isCtrlPressed: true }), true)).toBeNull();

    expect(shortcutKey(key("a", { isCtrlPressed: true }), false)).toBe("selectAll");
    expect(shortcutKey(key("z", { isCtrlPressed: true }), false)).toBe("undo");
    expect(shortcutKey(key("z", { isCtrlPressed: true, isShiftPressed: true }), false)).toBe(
      "redo",
    );
    expect(shortcutKey(key("y", { isCtrlPressed: true }), false)).toBe("redo");
  });
});
