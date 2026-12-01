export interface InputRuleSettings {
  fullWidthSpace: boolean;
  indentOnType: boolean;
  carryIndent: boolean;
  unindentBracket: boolean;
}

export const IDEOGRAPHIC_SPACE = "\u3000";

const OPENING_BRACKETS = new Set("「『【〔（［｛〈《〖〘〚");

export function isOpenBracket(character: string): boolean {
  return OPENING_BRACKETS.has(character);
}

export function typedText(
  before: string,
  data: string,
  isHeading: boolean,
  settings: InputRuleSettings,
): { removeLeading: number; insert: string } | null {
  const text = settings.fullWidthSpace ? data.replace(/ /g, IDEOGRAPHIC_SPACE) : data;
  const first = text[0] ?? "";
  if (before === "" && first && first !== IDEOGRAPHIC_SPACE) {
    let indent = settings.indentOnType && !isHeading ? 1 : 0;
    if (settings.unindentBracket && isOpenBracket(first)) indent = Math.max(0, indent - 1);
    if (indent > 0 || text !== data) {
      return { removeLeading: 0, insert: IDEOGRAPHIC_SPACE.repeat(indent) + text };
    }
    return null;
  }
  if (settings.unindentBracket && isOpenBracket(first) && /^\u3000+$/.test(before)) {
    return { removeLeading: 1, insert: text };
  }
  return text !== data ? { removeLeading: 0, insert: text } : null;
}

export function indentBeforeComposition(
  before: string,
  isHeading: boolean,
  settings: InputRuleSettings,
): boolean {
  return before === "" && settings.indentOnType && !isHeading;
}

export function deindentAfterComposition(
  before: string,
  data: string,
  settings: InputRuleSettings,
): boolean {
  return settings.unindentBracket && isOpenBracket(data[0] ?? "") && /^\u3000+$/.test(before);
}

export function indentForNewParagraph(
  before: string,
  isHeading: boolean,
  settings: InputRuleSettings,
): string {
  if (!settings.carryIndent || isHeading) return "";
  return before.match(/^\u3000*/)![0];
}
