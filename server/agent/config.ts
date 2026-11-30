import { createHash } from "node:crypto";
import { DirectorRoles } from "../../shared/director.js";
import type { Store } from "../store.js";
import { getSettings } from "../settings.js";
export const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function directorConfig(store: Store) {
  const provider = getSettings(store).text;
  const roles = DirectorRoles.parse(store.setting("director.roles") ?? {});
  for (const role of ["director", "author", "reviewer"] as const)
    roles[role].model ||= provider.model;
  // Existing persisted Chat runs used these fields before protocol selection existed.
  const { protocol, ...legacyRoles } = roles;
  return {
    provider,
    roles,
    configHash: hash({
      provider,
      roles: protocol === "responses" ? roles : legacyRoles,
      key: store.setting("key.text") ?? null,
    }),
  };
}
