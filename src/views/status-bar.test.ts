// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../session/preferences";
import { PluginState } from "../session/plugin-state";
import type { ManuscriptSession } from "../session/manuscript-session";
import { Manuscript } from "../model/manuscript";
import { showCharacterCount } from "./status-bar";

function shown(text: string, selected: number | null = null) {
  const manuscript = Manuscript.load(text);
  const counts = {
    count: manuscript.totalViewLength(),
    selected,
    paper: manuscript.paperLength(),
  };
  const state = new PluginState(DEFAULT_SETTINGS);
  const item = document.createElement("div");
  showCharacterCount(item, state);
  state.activate({ counts: () => counts } as unknown as ManuscriptSession);
  return { text: item.textContent, hint: item.getAttribute("aria-label") };
}

describe("the count in the status bar", () => {
  it("shows the characters and the manuscript pages", () => {
    expect(shown("あ".repeat(401)).text).toBe("401 characters, 2 manuscript pages");
    expect(shown("あ").text).toBe("1 characters, 1 manuscript page");
    expect(shown("").text).toBe("0 characters, 0 manuscript pages");
  });

  it("shows the selected characters beside the total", () => {
    expect(shown("あいう", 2).text).toBe("3 (2) characters, 1 manuscript page");
  });

  it("says how far the last page is filled", () => {
    const filled = [1, 400, 401].map((length) => shown("あ".repeat(length)).hint);
    expect(filled.map((hint) => /has (\d+) of 20 lines/.exec(hint ?? "")?.[1])).toEqual([
      "1",
      "20",
      "1",
    ]);
  });
});
