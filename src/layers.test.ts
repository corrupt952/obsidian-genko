import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(__dirname, "..");
const OXLINT = join(ROOT, "node_modules", ".bin", "oxlint");

type Case = { layer: string; specifier: string };

const FORBIDDEN: Case[] = [
  { layer: "aozora", specifier: "obsidian" },
  { layer: "aozora", specifier: "../model/manuscript" },
  { layer: "aozora", specifier: "../editor/genko-editor" },
  { layer: "model", specifier: "obsidian" },
  { layer: "model", specifier: "../editor/genko-editor" },
  { layer: "model", specifier: "../editor" },
  { layer: "model", specifier: "../session/preferences" },
  { layer: "model", specifier: "../views/manuscript-view" },
  { layer: "model", specifier: "../adapters/vault-file" },
  { layer: "model", specifier: "../commands" },
  { layer: "model", specifier: "../perf" },
  { layer: "editor", specifier: "obsidian" },
  { layer: "editor", specifier: "../session/ports" },
  { layer: "editor", specifier: "../session" },
  { layer: "editor", specifier: "../views/find-panel" },
  { layer: "editor", specifier: "../adapters/vault-file" },
  { layer: "editor", specifier: "../commands" },
  { layer: "editor", specifier: "../genko-plugin" },
  { layer: "session", specifier: "obsidian" },
  { layer: "session", specifier: "../views/manuscript-view" },
  { layer: "session", specifier: "../adapters/vault-file" },
  { layer: "session", specifier: "../adapters" },
  { layer: "session", specifier: "../commands" },
  { layer: "session", specifier: "../genko-plugin" },
];

const ALLOWED: Case[] = [
  { layer: "aozora", specifier: "./line" },
  { layer: "model", specifier: "../aozora/line" },
  { layer: "model", specifier: "./manuscript" },
  { layer: "editor", specifier: "../model/manuscript" },
  { layer: "editor", specifier: "../aozora/line" },
  { layer: "editor", specifier: "../perf" },
  { layer: "session", specifier: "../editor/genko-editor" },
  { layer: "session", specifier: "../model/manuscript" },
  { layer: "session", specifier: "../aozora/heading" },
  { layer: "session", specifier: "../perf" },
  { layer: "views", specifier: "obsidian" },
  { layer: "views", specifier: "../session/manuscript-session" },
  { layer: "adapters", specifier: "obsidian" },
  { layer: "adapters", specifier: "../session/ports" },
];

let dir = "";
const flagged = new Map<string, string[]>();

function probePath(probe: Case, i: number, kind: string): string {
  return `src/${probe.layer}/probe_${kind}_${i}.ts`;
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "genko-layers-"));
  copyFileSync(join(ROOT, ".oxlintrc.json"), join(dir, ".oxlintrc.json"));
  const write = (probe: Case, i: number, kind: string) => {
    const path = probePath(probe, i, kind);
    mkdirSync(join(dir, "src", probe.layer), { recursive: true });
    writeFileSync(join(dir, path), `import "${probe.specifier}";\n`);
  };
  FORBIDDEN.forEach((probe, i) => write(probe, i, "no"));
  ALLOWED.forEach((probe, i) => write(probe, i, "ok"));
  let out: string;
  try {
    out = execFileSync(OXLINT, ["--format", "json", "src"], { cwd: dir, encoding: "utf-8" });
  } catch (error) {
    out = (error as { stdout: string }).stdout;
  }
  const report = JSON.parse(out) as { diagnostics: { code: string; filename: string }[] };
  for (const diagnostic of report.diagnostics) {
    const list = flagged.get(diagnostic.filename) ?? [];
    list.push(diagnostic.code);
    flagged.set(diagnostic.filename, list);
  }
});

afterAll(() => {
  if (dir) rmSync(dir, { recursive: true });
});

describe("layer rule lint", () => {
  FORBIDDEN.forEach((probe, i) => {
    it(`lint fails when ${probe.layer}/ imports "${probe.specifier}"`, () => {
      expect(flagged.get(probePath(probe, i, "no")) ?? []).toContain(
        "eslint(no-restricted-imports)",
      );
    });
  });

  ALLOWED.forEach((probe, i) => {
    it(`lint passes when ${probe.layer}/ imports "${probe.specifier}"`, () => {
      expect(flagged.get(probePath(probe, i, "ok")) ?? []).not.toContain(
        "eslint(no-restricted-imports)",
      );
    });
  });
});
