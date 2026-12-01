// @vitest-environment happy-dom
import { describe, it, expect, vi } from "vitest";
import type { SettingControl, SettingDefinitionItem } from "obsidian";
import { GenkoSettingTab } from "./genko-setting-tab";
import { PluginState } from "../session/plugin-state";
import { DEFAULT_SETTINGS, type GenkoSettings } from "../session/preferences";
import { FakeDataStore } from "../test/fakes";

vi.mock("obsidian", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  PluginSettingTab: class {
    constructor(
      public app: unknown,
      public plugin: unknown,
    ) {}
  },
}));

const GROUPS = ["typesetting", "headings", "inputRules", "reveal", "storage"] as const;

function setup() {
  const store = new FakeDataStore();
  const state = new PluginState(DEFAULT_SETTINGS);
  const tab = new GenkoSettingTab({} as never, {} as never, store, state);
  return { store, state, tab };
}

function settingPaths(settings: GenkoSettings): string[] {
  return GROUPS.flatMap((group) => Object.keys(settings[group]).map((key) => `${group}.${key}`));
}

type ControlItem = { name: string; desc?: unknown; control: SettingControl };
type Group = { type: "group"; heading?: string; items?: SettingDefinitionItem[] };

function groups(tab: GenkoSettingTab): { heading?: string; controls: ControlItem[] }[] {
  return (tab.getSettingDefinitions() as unknown as Group[])
    .filter((item) => item.type === "group")
    .map((group) => ({
      heading: group.heading,
      controls: (group.items ?? []).filter((item) => "control" in item) as unknown as ControlItem[],
    }));
}

function controls(tab: GenkoSettingTab): Map<string, ControlItem> {
  return new Map(
    groups(tab).flatMap((group) => group.controls.map((item) => [item.control.key, item] as const)),
  );
}

describe("the settings screen", () => {
  it("has one group per group of the settings, in this order", () => {
    const { tab } = setup();
    const found = groups(tab).filter((group) => group.controls.length > 0);
    expect(
      found.map((group) => [
        ...new Set(group.controls.map((item) => item.control.key.split(".")[0])),
      ]),
    ).toEqual(GROUPS.map((group) => [group]));
    for (const group of found) expect(group.heading ?? "").not.toBe("");
  });

  it("has one control for every setting and none for anything else", () => {
    const { tab } = setup();
    const keys = groups(tab).flatMap((group) => group.controls.map((item) => item.control.key));
    expect(keys.slice().sort()).toEqual(settingPaths(DEFAULT_SETTINGS).sort());
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("names and describes every control", () => {
    const { tab } = setup();
    const items = [...controls(tab)];
    expect(items.filter(([, item]) => item.name === "").map(([key]) => key)).toEqual([]);
    const undescribed = items.filter(
      ([, item]) => typeof item.desc !== "string" || item.desc === "",
    );
    expect(undescribed.map(([key]) => key)).toEqual([]);
  });

  it("uses a text box for the font, a slider for its size and a list for line breaking", () => {
    const { tab } = setup();
    const controlItems = controls(tab);
    expect(controlItems.get("typesetting.fontFamily")?.control.type).toBe("text");
    expect(controlItems.get("typesetting.fontSize")?.control).toMatchObject({
      type: "slider",
      min: 12,
      max: 40,
      step: 1,
    });
    const lineBreak = controlItems.get("typesetting.lineBreak")?.control;
    expect(lineBreak?.type).toBe("dropdown");
    expect(Object.keys((lineBreak as { options: Record<string, string> }).options)).toEqual([
      "strict",
      "normal",
      "loose",
      "anywhere",
    ]);
  });

  it("offers plain and manuscript paper", () => {
    const { tab } = setup();
    const paper = controls(tab).get("typesetting.paper")?.control;
    expect(paper?.type).toBe("dropdown");
    expect(Object.keys((paper as { options: Record<string, string> }).options)).toEqual([
      "plain",
      "manuscript",
    ]);
  });

  it("uses a text box for the font of each heading level and a slider for its size", () => {
    const { tab } = setup();
    const controlItems = controls(tab);
    for (const level of ["large", "mid", "small"]) {
      expect(controlItems.get(`headings.${level}FontFamily`)?.control.type).toBe("text");
      expect(controlItems.get(`headings.${level}Scale`)?.control).toMatchObject({
        type: "slider",
        min: 1,
        max: 3,
        step: 0.1,
      });
    }
  });

  it("uses a toggle for every typing rule and every kind of reveal", () => {
    const { tab } = setup();
    const controlItems = controls(tab);
    const toggles = settingPaths(DEFAULT_SETTINGS).filter(
      (path) => path.startsWith("inputRules.") || path.startsWith("reveal."),
    );
    expect(toggles).toHaveLength(7);
    expect(toggles.filter((path) => controlItems.get(path)?.control.type !== "toggle")).toEqual([]);
  });

  it("uses a validated number control for the stored caret limit", () => {
    const { tab } = setup();
    const maxCarets = controls(tab).get("storage.maxCarets")?.control as
      | {
          type: string;
          defaultValue?: number;
          min?: number;
          step?: number;
          validate?: (value: number) => string | undefined;
        }
      | undefined;
    expect(maxCarets).toMatchObject({
      type: "number",
      defaultValue: 500,
      min: 0,
      step: 1,
    });
    expect(maxCarets?.validate?.(0)).toBeUndefined();
    expect(maxCarets?.validate?.(500)).toBeUndefined();
    expect(maxCarets?.validate?.(-1)).toBeTruthy();
    expect(maxCarets?.validate?.(1.5)).toBeTruthy();
  });

  it("shows the value of each setting", () => {
    const { tab, state } = setup();
    state.setSettings({
      typesetting: { ...DEFAULT_SETTINGS.typesetting, fontSize: 31 },
      headings: { ...DEFAULT_SETTINGS.headings, midScale: 1.8 },
      inputRules: { ...DEFAULT_SETTINGS.inputRules, unindentBracket: false },
      reveal: { ...DEFAULT_SETTINGS.reveal, bouten: false },
      storage: { maxCarets: 120 },
    });
    const paths = settingPaths(DEFAULT_SETTINGS);
    const expected = paths.map((path) => {
      const [group, key] = path.split(".") as [(typeof GROUPS)[number], string];
      return [path, (state.settings[group] as unknown as Record<string, unknown>)[key]];
    });
    expect(paths.map((path) => [path, tab.getControlValue(path)])).toEqual(expected);
    expect(tab.getControlValue("typesetting.fontSize")).toBe(31);
    expect(tab.getControlValue("inputRules.unindentBracket")).toBe(false);
    expect(tab.getControlValue("reveal.bouten")).toBe(false);
    expect(tab.getControlValue("storage.maxCarets")).toBe(120);
  });

  it("saves a change to that one setting, then tells the plugin state", async () => {
    const { tab, store, state } = setup();
    const heard: string[] = [];
    state.subscribe((event) => heard.push(event));
    await tab.setControlValue("inputRules.carryIndent", false);
    const expected = {
      ...DEFAULT_SETTINGS,
      inputRules: { ...DEFAULT_SETTINGS.inputRules, carryIndent: false },
    };
    expect(store.savedSettings).toEqual([expected]);
    expect(state.settings).toEqual(expected);
    expect(heard).toEqual(["settings"]);
    expect(DEFAULT_SETTINGS.inputRules.carryIndent).toBe(true);
  });

  it("keeps earlier changes when another setting changes", async () => {
    const { tab, state } = setup();
    await tab.setControlValue("typesetting.fontSize", 28);
    await tab.setControlValue("reveal.tcy", false);
    await tab.setControlValue("typesetting.lineBreak", "anywhere");
    expect(state.settings).toEqual({
      ...DEFAULT_SETTINGS,
      typesetting: { ...DEFAULT_SETTINGS.typesetting, fontSize: 28, lineBreak: "anywhere" },
      reveal: { ...DEFAULT_SETTINGS.reveal, tcy: false },
    });
  });
});
