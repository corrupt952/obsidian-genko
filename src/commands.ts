import { COMMAND_IDS, PERF_COMMAND_IDS } from "./identifiers";
import { IS_PERF_ENABLED, perfReset, perfSummary } from "./perf";
import type { HeadingLevel } from "./aozora/heading";
import type { ManuscriptSession, NotationError } from "./session/manuscript-session";

export interface CommandView {
  readonly session: ManuscriptSession;
  openSearch(shouldShowReplace: boolean): void;
}

export interface CommandPlugin {
  openView(): void;
  openOutline(): void;
}

export type Command =
  | { id: string; name: string; when: "activeView"; run(view: CommandView, notify: Notify): void }
  | {
      id: string;
      name: string;
      when: "noActiveView" | "anyView" | "always";
      run(plugin: CommandPlugin, notify: Notify): void;
    };

type Notify = (message: string) => void;

const NOTATION_ERRORS: Record<NotationError, string> = {
  empty: "Select the text to annotate",
  multiple: "The selection spans several paragraphs. Select text inside one paragraph",
  notation: "The selection already contains notation",
  none: "There is no notation to remove",
};

function notation(run: (session: ManuscriptSession) => NotationError | null) {
  return (view: CommandView, notify: Notify) => {
    const error = run(view.session);
    if (error) notify(NOTATION_ERRORS[error]);
  };
}

function heading(level: HeadingLevel) {
  return (view: CommandView) => view.session.toggleHeading(level);
}

export function commandTable(isPerf = IS_PERF_ENABLED): Command[] {
  const commands: Command[] = [
    {
      id: COMMAND_IDS.openView,
      name: "Open in vertical view",
      when: "noActiveView",
      run: (plugin) => plugin.openView(),
    },
    {
      id: COMMAND_IDS.search,
      name: "Find",
      when: "activeView",
      run: (view) => view.openSearch(false),
    },
    {
      id: COMMAND_IDS.replace,
      name: "Find and replace",
      when: "activeView",
      run: (view) => view.openSearch(true),
    },
    {
      id: COMMAND_IDS.ruby,
      name: "Add ruby",
      when: "activeView",
      run: notation((session) => session.addRuby()),
    },
    {
      id: COMMAND_IDS.tcy,
      name: "Set as tate-chu-yoko",
      when: "activeView",
      run: notation((session) => session.annotate("tcy")),
    },
    {
      id: COMMAND_IDS.bouten,
      name: "Add emphasis marks",
      when: "activeView",
      run: notation((session) => session.annotate("bouten")),
    },
    {
      id: COMMAND_IDS.headingLarge,
      name: "Toggle large heading",
      when: "activeView",
      run: heading("large"),
    },
    {
      id: COMMAND_IDS.headingMid,
      name: "Toggle mid heading",
      when: "activeView",
      run: heading("mid"),
    },
    {
      id: COMMAND_IDS.headingSmall,
      name: "Toggle small heading",
      when: "activeView",
      run: heading("small"),
    },
    {
      id: COMMAND_IDS.removeNotation,
      name: "Remove notation",
      when: "activeView",
      run: notation((session) => session.removeNotation()),
    },
    {
      id: COMMAND_IDS.openOutline,
      name: "Open outline",
      when: "anyView",
      run: (plugin) => plugin.openOutline(),
    },
  ];
  if (isPerf) commands.push(...perfCommands());
  return commands;
}

function perfCommands(): Command[] {
  return [
    {
      id: PERF_COMMAND_IDS.summary,
      name: "Copy performance summary",
      when: "always",
      run: (_plugin, notify) => {
        const rows = perfSummary();
        const table = [
          "| name | count | mean ms | p95 ms | max ms | total ms |",
          "|---|---:|---:|---:|---:|---:|",
          ...rows.map(
            (row) =>
              `| ${row.name} | ${row.count} | ${row.meanMs} | ${row.p95Ms} | ${row.maxMs} | ${row.totalMs} |`,
          ),
        ].join("\n");
        void navigator.clipboard.writeText(table).then(
          () => notify(`Genko: copied ${rows.length} measurements to the clipboard`),
          () => notify("Genko: could not copy to the clipboard"),
        );
      },
    },
    {
      id: PERF_COMMAND_IDS.reset,
      name: "Reset performance measurements",
      when: "always",
      run: (_plugin, notify) => {
        perfReset();
        notify("Genko: performance measurements reset");
      },
    },
  ];
}

export const NOTATION_MENU: readonly ({ title: string; icon: string; id: string } | "separator")[] =
  [
    { title: "Ruby", icon: "languages", id: COMMAND_IDS.ruby },
    { title: "Tate-chu-yoko", icon: "columns-2", id: COMMAND_IDS.tcy },
    { title: "Emphasis marks", icon: "dot", id: COMMAND_IDS.bouten },
    "separator",
    { title: "Large heading", icon: "heading-1", id: COMMAND_IDS.headingLarge },
    { title: "Mid heading", icon: "heading-2", id: COMMAND_IDS.headingMid },
    { title: "Small heading", icon: "heading-3", id: COMMAND_IDS.headingSmall },
    "separator",
    { title: "Remove notation", icon: "eraser", id: COMMAND_IDS.removeNotation },
  ];
