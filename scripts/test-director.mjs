import { build } from "esbuild";
import { spawnSync } from "node:child_process";
await build({
  entryPoints: ["tests/agent/browser.ts"],
  outfile: ".cache/tests/director-browser.mjs",
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  packages: "external",
});
const result = spawnSync(
  process.execPath,
  [".cache/tests/director-browser.mjs"],
  { stdio: "inherit", windowsHide: true },
);
process.exit(result.status ?? 1);
