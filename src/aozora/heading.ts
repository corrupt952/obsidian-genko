import type { HeadingLevel } from "./notation";

export type { HeadingLevel };

export function isHeadingLevel(value: string | null): value is HeadingLevel {
  return value === "large" || value === "mid" || value === "small";
}
