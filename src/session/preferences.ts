import type { EditorOptions } from "../editor/genko-editor";
import { DEFAULT_HEADINGS, type HeadingTypesetting } from "../editor/typesetting";

export interface StorageSettings {
  maxCarets: number;
}

export interface GenkoSettings extends EditorOptions {
  storage: StorageSettings;
}

export const DEFAULT_SETTINGS: GenkoSettings = {
  typesetting: {
    fontFamily: '"Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", "Noto Serif CJK JP", serif',
    fontSize: 20,
    lineBreak: "strict",
    paper: "plain",
  },
  headings: DEFAULT_HEADINGS,
  inputRules: {
    fullWidthSpace: true,
    indentOnType: true,
    carryIndent: true,
    unindentBracket: true,
  },
  reveal: { ruby: true, tcy: true, bouten: true },
  storage: { maxCarets: 500 },
};

export interface StoredData {
  settings: GenkoSettings;
  caretSrcOffsets: Record<string, number>;
}

export function sanitizeMaxCarets(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return DEFAULT_SETTINGS.storage.maxCarets;
  }
  return Math.floor(value);
}

function sanitizeHeadings(saved: unknown): HeadingTypesetting {
  const values = group(DEFAULT_SETTINGS.headings, saved);
  for (const level of ["large", "mid", "small"] as const) {
    if (typeof values[`${level}FontFamily`] !== "string")
      values[`${level}FontFamily`] = DEFAULT_SETTINGS.headings[`${level}FontFamily`];
    const scale: unknown = values[`${level}Scale`];
    if (typeof scale !== "number" || !Number.isFinite(scale) || scale <= 0)
      values[`${level}Scale`] = DEFAULT_SETTINGS.headings[`${level}Scale`];
  }
  return values;
}

export function readStored(raw: unknown): StoredData {
  const data = isRecord(raw) ? raw : {};
  const saved = isRecord(data.settings) ? data.settings : {};
  const rawStorage = group(DEFAULT_SETTINGS.storage, saved.storage);
  const maxCarets = sanitizeMaxCarets(rawStorage.maxCarets);
  const rawCarets = isRecord(data.caretSrcOffsets) ? data.caretSrcOffsets : {};
  const entries = Object.entries(rawCarets).filter(
    (entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1]),
  );
  const kept = maxCarets === 0 ? [] : entries.slice(Math.max(0, entries.length - maxCarets));
  return {
    settings: {
      typesetting: group(DEFAULT_SETTINGS.typesetting, saved.typesetting),
      headings: sanitizeHeadings(saved.headings),
      inputRules: group(DEFAULT_SETTINGS.inputRules, saved.inputRules),
      reveal: group(DEFAULT_SETTINGS.reveal, saved.reveal),
      storage: { maxCarets },
    },
    caretSrcOffsets: Object.fromEntries(kept),
  };
}

export function toStored(
  settings: GenkoSettings,
  caretSrcOffsets: Record<string, number>,
): StoredData {
  return { settings, caretSrcOffsets };
}

function group<T extends object>(defaults: T, saved: unknown): T {
  const values = { ...defaults };
  if (!isRecord(saved)) return values;
  for (const key of Object.keys(defaults) as (keyof T & string)[]) {
    if (key in saved) values[key] = saved[key] as T[typeof key];
  }
  return values;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
