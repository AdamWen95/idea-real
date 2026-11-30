import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
const violations = [];
async function check(folder) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) await check(path);
    else if (/\.(ts|tsx|mjs|css|ps1)$/.test(path)) {
      const lines = (await readFile(path, "utf8")).trimEnd().split("\n").length;
      if (lines > 500) violations.push(`${path}: ${lines} lines`);
    }
  }
}
for (const root of [
  "server",
  "shared",
  "web/src",
  "tests",
  "scripts",
  "sandbox/runtime",
])
  await check(root);
if (violations.length) throw Error(violations.join("\n"));
console.log("All hand-written source files are within 500 lines.");
