import { z } from "zod";
import { OutputRate } from "./output-pace.js";
export const CreationDefaults = z
  .object({
    speechMode: z.enum(["local", "cloud"]).default("local"),
    playbackRate: OutputRate,
  })
  .strict();
export type CreationDefaultsValue = z.infer<typeof CreationDefaults>;
