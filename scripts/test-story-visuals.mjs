import { build } from "esbuild";
import { spawnSync } from "node:child_process";
await build({ entryPoints: ["tests/sandbox/warm-story-live.ts", "tests/sandbox/warm-alignment-live.ts"], outdir: ".cache/tests", outExtension:{".js":".mjs"}, bundle: true, platform: "node", target: "node24", format: "esm", packages: "external" });
const result = spawnSync(process.execPath, ["--test", "--test-concurrency=1", ".cache/tests/warm-story-live.mjs", ".cache/tests/warm-alignment-live.mjs"], { stdio: "inherit", windowsHide: true });
process.exit(result.status ?? 1);
