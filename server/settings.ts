import { resolve } from "node:path";
import { z } from "zod";
import {
  ProviderSchema,
  SpeechProviderSchema,
  type Settings,
} from "../shared/schema.js";
import type { Store } from "./store.js";
import { runProcess } from "./processes.js";
import { endpoint } from "./providers.js";
import { AppError } from "./errors.js";
let shellPromise: Promise<string> | undefined;
async function shell() {
  if (process.env.IDEAREEL_POWERSHELL) return process.env.IDEAREEL_POWERSHELL;
  shellPromise ??= (async () => {
    try {
      await runProcess(
        "pwsh.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "$PSVersionTable.PSVersion.Major",
        ],
        { timeout: 10000 },
      );
      return "pwsh.exe";
    } catch {
      return "powershell.exe";
    }
  })();
  return shellPromise;
}
export async function windows(payload: unknown, signal?: AbortSignal) {
  return runProcess(
    await shell(),
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      resolve("scripts/windows-helper.ps1"),
    ],
    { stdin: JSON.stringify(payload), signal },
  );
}
export function getSettings(store: Store): Settings {
  const saved = store.setting<Settings>("providers");
  return {
    text: saved?.text ?? ProviderSchema.parse({}),
    speech: SpeechProviderSchema.parse(saved?.speech ?? {}),
  };
}
export function publicSettings(store: Store) {
  const s = getSettings(store);
  return {
    text: { ...s.text, hasKey: !!store.setting("key.text") },
    speech: { ...s.speech, hasKey: !!store.setting("key.speech") },
  };
}
export async function saveSettings(store: Store, input: unknown) {
  const schema = z
    .object({
      text: ProviderSchema.extend({
        apiKey: z.string().max(10000).optional(),
        clearKey: z.boolean().optional(),
      }),
      speech: SpeechProviderSchema.extend({
        apiKey: z.string().max(10000).optional(),
        clearKey: z.boolean().optional(),
      }),
    })
    .strict();
  const parsed = schema.parse(input);
  const settings = {} as Settings;
  const encrypted: Record<string, string | undefined> = {};
  for (const kind of ["text", "speech"] as const) {
    const { apiKey, clearKey, ...config } = parsed[kind];
    if (config.enabled) {
      endpoint(config, kind === "text" ? "chat/completions" : "audio/speech");
      if (!config.model.trim() || (kind === "speech" && !config.voice.trim()))
        throw new AppError(400, "启用服务前请填写模型；云端配音还需填写音色。");
    }
    if (kind === "text") settings.text = config;
    else settings.speech = SpeechProviderSchema.parse(config);
    if (clearKey) encrypted[kind] = "";
    else if (apiKey)
      encrypted[kind] = await windows({ action: "protect", value: apiKey });
  }
  store.db.exec("BEGIN");
  try {
    store.setSetting("providers", settings);
    for (const k of ["text", "speech"])
      if (encrypted[k] !== undefined)
        store.setSetting(`key.${k}`, encrypted[k]);
    store.db.exec("COMMIT");
  } catch (e) {
    store.db.exec("ROLLBACK");
    throw e;
  }
  return publicSettings(store);
}
export async function getKey(store: Store, kind: "text" | "speech") {
  const encrypted = store.setting<string>(`key.${kind}`);
  return encrypted ? windows({ action: "unprotect", value: encrypted }) : "";
}
export async function voices(): Promise<{ name: string; culture: string }[]> {
  if (process.platform !== "win32") return [];
  return JSON.parse(await windows({ action: "voices" }));
}
