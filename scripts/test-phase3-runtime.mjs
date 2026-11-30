import { build } from "esbuild";
import { spawnSync } from "node:child_process";
await build({
  entryPoints: [
    "tests/sandbox/phase3-live.ts",
    "tests/sandbox/phase3-media.ts",
  ],
  outdir: ".cache/tests",
  outExtension: { ".js": ".mjs" },
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  packages: "external",
});
const result = spawnSync(
  process.execPath,
  [
    "--test",
    "--test-concurrency=1",
    ".cache/tests/phase3-live.mjs",
    ".cache/tests/phase3-media.mjs",
  ],
  { stdio: "inherit", windowsHide: true },
);
process.exit(result.status ?? 1);
