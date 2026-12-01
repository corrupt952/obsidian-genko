import { PluginSettingTab, type App, type Plugin, type SettingDefinitionItem } from "obsidian";
import type { PluginDataStore } from "../session/ports";
import type { PluginState } from "../session/plugin-state";
import { DEFAULT_SETTINGS, type GenkoSettings } from "../session/preferences";

const HEADING_SCALE = { min: 1, max: 3, step: 0.1 };

export class GenkoSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    plugin: Plugin,
    private readonly store: PluginDataStore,
    private readonly state: PluginState,
  ) {
    super(app, plugin);
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      {
        type: "group",
        heading: "Typesetting",
        items: [
          {
            name: "Font family",
            desc: "Fonts of the text, as a CSS font-family list. The first available one is used",
            control: {
              type: "text",
              key: "typesetting.fontFamily",
              placeholder: DEFAULT_SETTINGS.typesetting.fontFamily,
            },
          },
          {
            name: "Font size",
            desc: "Size of the text in px. Headings are sized in proportion to it",
            control: { type: "slider", key: "typesetting.fontSize", min: 12, max: 40, step: 1 },
          },
          {
            name: "Paper",
            desc: "What the text is written on. Manuscript paper has 20 lines of 20 characters to a sheet, and headings take their place in the cells",
            control: {
              type: "dropdown",
              key: "typesetting.paper",
              options: {
                plain: "Plain",
                manuscript: "Manuscript paper (20 × 20)",
              },
            },
          },
          {
            name: "Line breaking",
            desc: "How strictly characters are kept from starting a line (CSS line-break)",
            control: {
              type: "dropdown",
              key: "typesetting.lineBreak",
              options: {
                strict: "Strict (no small kana or long vowel mark at the start of a line)",
                normal: "Normal",
                loose: "Loose (favors filling lines)",
                anywhere: "Anywhere (no restriction)",
              },
            },
          },
        ],
      },
      {
        type: "group",
        heading: "Headings",
        items: [
          {
            name: "Large heading font",
            desc: "Fonts of large headings, as a CSS font-family list. Empty uses the font of the text",
            control: {
              type: "text",
              key: "headings.largeFontFamily",
              placeholder: "Same as the text",
            },
          },
          {
            name: "Large heading size",
            desc: "Size of large headings, as a multiple of the font size",
            control: { type: "slider", key: "headings.largeScale", ...HEADING_SCALE },
          },
          {
            name: "Mid heading font",
            desc: "Fonts of mid headings, as a CSS font-family list. Empty uses the font of the text",
            control: {
              type: "text",
              key: "headings.midFontFamily",
              placeholder: "Same as the text",
            },
          },
          {
            name: "Mid heading size",
            desc: "Size of mid headings, as a multiple of the font size",
            control: { type: "slider", key: "headings.midScale", ...HEADING_SCALE },
          },
          {
            name: "Small heading font",
            desc: "Fonts of small headings, as a CSS font-family list. Empty uses the font of the text",
            control: {
              type: "text",
              key: "headings.smallFontFamily",
              placeholder: "Same as the text",
            },
          },
          {
            name: "Small heading size",
            desc: "Size of small headings, as a multiple of the font size",
            control: { type: "slider", key: "headings.smallScale", ...HEADING_SCALE },
          },
        ],
      },
      {
        type: "group",
        heading: "Typing helpers",
        items: [
          {
            name: "Type full-width spaces",
            desc: "A typed half-width space becomes a full-width space",
            control: { type: "toggle", key: "inputRules.fullWidthSpace" },
          },
          {
            name: "Indent new paragraphs",
            desc: "Typing the first character of a paragraph puts one full-width space before it, except in headings",
            control: { type: "toggle", key: "inputRules.indentOnType" },
          },
          {
            name: "Carry the indent over",
            desc: "A paragraph started with Enter begins with the leading full-width spaces of the previous one",
            control: { type: "toggle", key: "inputRules.carryIndent" },
          },
          {
            name: "Unindent opening brackets",
            desc: "Typing a full-width opening bracket after only leading full-width spaces removes one of them",
            control: { type: "toggle", key: "inputRules.unindentBracket" },
          },
        ],
      },
      {
        type: "group",
        heading: "Editing notation in place",
        items: [
          {
            name: "Ruby",
            desc: "Show ruby as its source while the caret is inside it",
            control: { type: "toggle", key: "reveal.ruby" },
          },
          {
            name: "Tate-chu-yoko",
            desc: "Show tate-chu-yoko as its source while the caret is inside it",
            control: { type: "toggle", key: "reveal.tcy" },
          },
          {
            name: "Emphasis marks",
            desc: "Show emphasis marks as their source while the caret is inside them",
            control: { type: "toggle", key: "reveal.bouten" },
          },
        ],
      },
      {
        type: "group",
        heading: "Storage",
        items: [
          {
            name: "Remembered caret positions",
            desc: "How many manuscripts keep their caret position. The oldest are dropped first; 0 keeps none",
            control: {
              type: "number",
              key: "storage.maxCarets",
              defaultValue: DEFAULT_SETTINGS.storage.maxCarets,
              min: 0,
              step: 1,
              validate: (value) =>
                !Number.isInteger(value) || value < 0
                  ? "Enter a whole number, 0 or more"
                  : undefined,
            },
          },
        ],
      },
    ];
  }

  getControlValue(path: string): unknown {
    const [group, key] = splitPath(path);
    return (this.state.settings[group] as unknown as Record<string, unknown>)[key];
  }

  async setControlValue(path: string, value: unknown): Promise<void> {
    const [group, key] = splitPath(path);
    const current = this.state.settings;
    const settings: GenkoSettings = { ...current, [group]: { ...current[group], [key]: value } };
    await this.store.saveSettings(settings);
    this.state.setSettings(settings);
  }
}

function splitPath(path: string): [keyof GenkoSettings, string] {
  const dot = path.indexOf(".");
  return [path.slice(0, dot) as keyof GenkoSettings, path.slice(dot + 1)];
}
