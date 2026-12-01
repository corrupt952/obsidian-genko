import esbuild from "esbuild";
import process from "process";

const banner = `/* Genko: bundled by esbuild. The source is in the plugin's GitHub repository. */\n`;

const mode = process.argv[2];
const isProduction = mode === "production";
const isPerf = mode === "perf";

const context = await esbuild.context({
  banner: {
    js: banner,
  },
  entryPoints: ["src/genko-plugin.ts"],
  bundle: true,
  external: ["obsidian"],
  format: "cjs",
  target: "es2018",
  logLevel: "info",
  sourcemap: isProduction ? false : "inline",
  treeShaking: true,
  define: { GENKO_PERF: isPerf ? "true" : "false" },
  outfile: isPerf ? "build/perf/main.js" : "main.js",
});

if (isProduction || isPerf) {
  await context.rebuild();
  process.exit(0);
} else {
  await context.watch();
}
