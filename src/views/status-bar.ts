import { setIcon } from "obsidian";
import { PAGE_LINES, type PaperLength } from "../model/manuscript-paper";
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
  let lastLines = -1;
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
    const { count, selected, paper } = counts;
    if (
      !isVisible ||
      count !== lastCount ||
      selected !== lastSelected ||
      paper.lines !== lastLines
    ) {
      lastCount = count;
      lastSelected = selected;
      lastLines = paper.lines;
      text.setText(`${label(count, selected)}, ${pagesLabel(paper)}`);
      item.setAttribute("aria-label", pagesHint(paper));
    }
    if (!isVisible) {
      item.show();
      isVisible = true;
    }
  });
}

function pagesLabel({ pages }: PaperLength): string {
  return `${NUMBER_FORMAT.format(pages)} manuscript ${pages === 1 ? "page" : "pages"}`;
}

function pagesHint({ pages, lines }: PaperLength): string {
  const used = pages === 0 ? 0 : lines - (pages - 1) * PAGE_LINES;
  return `Pages of 20 × 20 characters, line ends and blank lines included. The last page has ${used} of ${PAGE_LINES} lines`;
}

function label(count: number, selected: number | null): string {
  const total = NUMBER_FORMAT.format(count);
  return selected === null
    ? `${total} characters`
    : `${total} (${NUMBER_FORMAT.format(selected)}) characters`;
}
