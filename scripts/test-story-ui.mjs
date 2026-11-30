import { build } from "esbuild";
import { spawnSync } from "node:child_process";
await build({ entryPoints: ["tests/story-beats-ui.ts"], outfile: ".cache/tests/story-beats-ui.mjs", bundle: true, platform: "node", target: "node24", format: "esm", packages: "external" });
const result = spawnSync(process.execPath, [".cache/tests/story-beats-ui.mjs"], { stdio: "inherit", windowsHide: true });
process.exit(result.status ?? 1);
