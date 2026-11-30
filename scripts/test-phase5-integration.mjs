import { build } from "esbuild";
import { spawnSync } from "node:child_process";
await build({
  entryPoints: ["tests/quality-live.ts"],
  outfile: ".cache/tests/quality-live.mjs",
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  packages: "external",
});
const r = spawnSync(process.execPath, [".cache/tests/quality-live.mjs"], {
  stdio: "inherit",
  windowsHide: true,
});
process.exit(r.status ?? 1);
