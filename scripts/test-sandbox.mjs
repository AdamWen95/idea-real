import { build } from "esbuild";
import { spawnSync } from "node:child_process";
await build({
  entryPoints: ["tests/sandbox/live.ts"],
  outfile: ".cache/tests/sandbox-live.mjs",
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  packages: "external",
});
const r = spawnSync(
  process.execPath,
  ["--test", "--test-concurrency=1", ".cache/tests/sandbox-live.mjs"],
  { stdio: "inherit", windowsHide: true },
);
process.exit(r.status ?? 1);
