import { build } from "esbuild";
import { spawnSync } from "node:child_process";
await build({
  entryPoints: ["tests/cloud-director-live.ts"],
  outfile: ".cache/tests/cloud-director-live.mjs",
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  packages: "external",
});
const result = spawnSync(
  process.execPath,
  [".cache/tests/cloud-director-live.mjs"],
  { stdio: "inherit", windowsHide: true },
);
process.exit(result.status ?? 1);
