import { build } from "esbuild";
import { readdir, mkdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
await mkdir(".cache/tests", { recursive: true });
const filters = process.argv.slice(2);
const tests = (await readdir("tests")).filter(
  (n) =>
    n.endsWith(".test.ts") &&
    (!filters.length || filters.some((f) => n === `${f}.test.ts`)),
);
if (!tests.length) throw new Error("No matching tests");
await build({
  entryPoints: tests.map((n) => `tests/${n}`),
  outdir: ".cache/tests",
  outExtension: { ".js": ".mjs" },
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  packages: "external",
  sourcemap: true,
});
const result = spawnSync(
  process.execPath,
  ["--test", ...tests.map((n) => `.cache/tests/${n.replace(".ts", ".mjs")}`)],
  { stdio: "inherit" },
);
process.exit(result.status ?? 1);
