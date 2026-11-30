import type { FastifyInstance } from "fastify";
import type { Store } from "./store.js";
import { CreationDefaults } from "../shared/creation-defaults.js";
import { getSettings } from "./settings.js";
import { AppError } from "./errors.js";
export function creationDefaults(store: Store) {
  return CreationDefaults.parse(store.setting("creation.defaults") ?? {});
}
export function saveCreationDefaults(store: Store, input: unknown) {
  const value = CreationDefaults.parse(input),
    speech = getSettings(store).speech;
  if (
    value.speechMode === "cloud" &&
    (!speech.enabled ||
      !speech.model ||
      !speech.voice ||
      !store.setting("key.speech"))
  )
    throw new AppError(400, "请先配置并启用云端配音服务，再设为默认。");
  store.setSetting("creation.defaults", value);
  return value;
}
export function creationDefaultRoutes(app: FastifyInstance, store: Store) {
  app.get("/api/creation-defaults", async () => creationDefaults(store));
  app.put("/api/creation-defaults", async (req) =>
    saveCreationDefaults(store, req.body),
  );
}
