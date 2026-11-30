import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
const root = fileURLToPath(new URL("../", import.meta.url));
// Invoke JS entrypoints directly: npm's Windows .cmd shims can split paths containing &.
for (const [entry, ...args] of [
  ["node_modules/typescript/bin/tsc", "--noEmit"],
  ["node_modules/vite/bin/vite.js", "build"],
  ["scripts/build-server.mjs"],
]) {
  execFileSync(process.execPath, [join(root, entry), ...args], {
    cwd: root,
    stdio: "inherit",
    windowsHide: true,
  });
}
