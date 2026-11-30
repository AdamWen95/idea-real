import { readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
export async function runtimeHash(root = process.cwd()) {
  const hash = createHash("sha256");
  hash.update(await readFile(join(root, "sandbox/Dockerfile")));
  for (const name of (await readdir(join(root, "sandbox/runtime")))
    .filter((n) => n.endsWith(".mjs"))
    .sort()) {
    hash.update(name);
    hash.update(await readFile(join(root, `sandbox/runtime/${name}`)));
  }
  return hash.digest("hex");
}
