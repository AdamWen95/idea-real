import { createHash } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
export function workspaceIdentity(root) {
  const canonical = existsSync(root) ? realpathSync(root) : resolve(root);
  return createHash("sha256").update(canonical.toLowerCase()).digest("hex");
}
