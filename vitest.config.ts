import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    setupFiles: ["./src/test/obsidian-dom.ts"],
    benchmark: {
      suppressExportGetterWarnings: true,
    },
  },
  resolve: {
    alias: {
      obsidian: path.resolve(import.meta.dirname, "src/test/obsidian-module.ts"),
    },
  },
});
