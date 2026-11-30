import { build } from "esbuild";
import { spawnSync } from "node:child_process";
await build({
  entryPoints: ["tests/sandbox/phase4-live.ts"],
  outfile: ".cache/tests/phase4-live.mjs",
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  packages: "external",
});
const r = spawnSync(
  process.execPath,
  ["--test", ".cache/tests/phase4-live.mjs"],
  { stdio: "inherit", windowsHide: true },
);
process.exit(r.status ?? 1);
