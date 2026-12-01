import { setIcon } from "obsidian";
import type { PluginState } from "../session/plugin-state";

const NUMBER_FORMAT = new Intl.NumberFormat();

export function showCharacterCount(item: HTMLElement, state: PluginState): () => void {
  item.hide();
  const icon = item.createSpan({ cls: "genko-count-mark" });
  setIcon(icon, "scroll-text");
  const text = item.createSpan();
  let isVisible = false;
  let lastCount = -1;
  let lastSelected: number | null = null;
  return state.subscribe((event) => {
    if (event === "settings" || event === "headings") return;
    const counts = state.isFocused ? state.current?.counts() : null;
    if (!counts) {
      if (isVisible) {
        item.hide();
        isVisible = false;
      }
      return;
    }
    if (!isVisible || counts.count !== lastCount || counts.selected !== lastSelected) {
      lastCount = counts.count;
      lastSelected = counts.selected;
      text.setText(label(counts.count, counts.selected));
    }
    if (!isVisible) {
      item.show();
      isVisible = true;
    }
  });
}

function label(count: number, selected: number | null): string {
  const total = NUMBER_FORMAT.format(count);
  return selected === null
    ? `${total} characters`
    : `${total} (${NUMBER_FORMAT.format(selected)}) characters`;
}
