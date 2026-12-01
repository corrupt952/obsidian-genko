import process from "process";
import { build } from "vite";

const banner = `/* Genko: bundled by vite. The source is in the plugin's GitHub repository. */`;

const mode = process.argv[2];
const isProduction = mode === "production";
const isPerf = mode === "perf";

await build({
  configFile: false,
  publicDir: false,
  define: { GENKO_PERF: isPerf ? "true" : "false" },
  build: {
    target: "es2018",
    minify: false,
    sourcemap: isProduction ? false : "inline",
    reportCompressedSize: false,
    outDir: isPerf ? "build/perf" : ".",
    emptyOutDir: false,
    lib: { entry: "src/genko-plugin.ts", formats: ["cjs"], fileName: () => "main.js" },
    rolldownOptions: {
      external: ["obsidian"],
      output: { banner, exports: "default" },
    },
    watch: isProduction || isPerf ? null : {},
  },
});
