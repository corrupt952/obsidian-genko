export const VIEW_TYPE_VERTICAL = "genko-vertical-writing";
export const VIEW_TYPE_OUTLINE = "genko-outline";

export const MANUSCRIPT_EXTENSION = "txt";

export function isManuscript(file: { extension: string }): boolean {
  return file.extension === MANUSCRIPT_EXTENSION;
}

export const COMMAND_IDS = {
  openView: "open-vertical-view",
  openOutline: "show-outline",
  search: "find",
  replace: "find-and-replace",
  ruby: "insert-ruby",
  tcy: "insert-tcy",
  bouten: "insert-bouten",
  headingLarge: "toggle-heading-large",
  headingMid: "toggle-heading-mid",
  headingSmall: "toggle-heading-small",
  removeNotation: "remove-notation",
} as const;

export const PERF_COMMAND_IDS = {
  summary: "perf-summary",
  reset: "perf-reset",
} as const;
