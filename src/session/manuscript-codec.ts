export type LineEnding = "\n" | "\r\n" | "\r";

export function decode(content: string): { text: string; lineEnding: LineEnding } {
  const lineEnding: LineEnding = content.includes("\r\n")
    ? "\r\n"
    : content.includes("\r")
      ? "\r"
      : "\n";
  return { text: content.replace(/\r\n?/g, "\n"), lineEnding };
}

export function encode(text: string, lineEnding: LineEnding): string {
  return lineEnding === "\n" ? text : text.replace(/\n/g, lineEnding);
}
