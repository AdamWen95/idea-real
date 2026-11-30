import { z } from "zod";
import { StoryBeats } from "./storyboard.js";
export const Id = z.string().uuid();
export const SourceSchema = z
  .object({ assetId: Id, page: z.number().int().positive().optional() })
  .strict();
export const SceneSchema = z
  .object({
    id: Id,
    kind: z.enum([
      "title",
      "points",
      "comparison",
      "flow",
      "timeline",
      "chart",
      "image",
    ]),
    title: z.string().trim().min(1).max(35),
    goal: z.string().max(100).default(""),
    narration: z.string().max(5000).default(""),
    beats: StoryBeats.optional(),
    items: z
      .array(
        z
          .object({
            label: z.string().max(20),
            detail: z.string().max(55).default(""),
            value: z.number().finite().min(0).max(1e12).optional(),
          })
          .strict(),
      )
      .max(6)
      .default([]),
    imageId: Id.optional(),
    sources: z.array(SourceSchema).max(30).default([]),
    dataConfirmed: z.boolean().default(false),
    durationHint: z.number().min(2).max(90).default(12),
    audio: z
      .object({
        hash: z.string(),
        clips: z.array(
          z.object({
            assetId: Id,
            text: z.string(),
            duration: z.number().positive(),
            samples: z.number().int().positive().max(5760000).optional(),
            cueId: z
              .string()
              .regex(/^cue-[a-f0-9-]{24,36}$/)
              .optional(),
          }),
        ),
        duration: z.number().positive(),
      })
      .optional(),
  })
  .strict();
export type SceneSpec = z.infer<typeof SceneSchema>;
export const ProjectInput = z
  .object({
    title: z.string().trim().min(1).max(100),
    idea: z.string().max(50000).default(""),
    theme: z.enum(["light", "dark"]).default("light"),
    scenes: z.array(SceneSchema).min(1).max(24),
    speech: z
      .object({
        mode: z.enum(["local", "cloud"]).default("local"),
        voice: z.string().max(200).default(""),
        rate: z.number().int().min(-5).max(5).default(0),
      })
      .default({ mode: "local", voice: "", rate: 0 }),
  })
  .strict();
export type Project = z.infer<typeof ProjectInput> & {
  id: string;
  revision: number;
  approved: boolean;
  createdAt: string;
  updatedAt: string;
  example: boolean;
};
export type Asset = {
  id: string;
  projectId: string;
  name: string;
  kind: "text" | "image" | "audio";
  mime: string;
  size: number;
  pages: { page: number; text: string }[];
  createdAt: string;
};
export type JobKind =
  | "storyboard"
  | "narration"
  | "refine"
  | "speech"
  | "export"
  | "preview"
  | "scene-preview";
export type JobStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted"
  | "uncertain"
  | "stale";
export type Job = {
  id: string;
  projectId: string;
  revision: number;
  kind: JobKind;
  status: JobStatus;
  progress: number;
  message: string;
  createdAt: string;
  updatedAt: string;
  payload: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: string;
  errorCode?: string;
};
export const ProviderSchema = z
  .object({
    enabled: z.boolean().default(false),
    baseUrl: z.string().max(2000).default(""),
    model: z.string().max(200).default(""),
    voice: z.string().max(200).default(""),
    inputPrice: z.number().min(0).max(1e6).nullable().default(null),
    outputPrice: z.number().min(0).max(1e6).nullable().default(null),
    currency: z.enum(["USD", "CNY"]).default("USD"),
  })
  .strict();
export type ProviderConfig = z.infer<typeof ProviderSchema>;
export const SpeechProviderSchema = ProviderSchema.extend({
  protocol: z.enum(["openai-speech", "dashscope"]).default("openai-speech"),
});
export type SpeechProviderConfig = z.infer<typeof SpeechProviderSchema>;
export type Settings = { text: ProviderConfig; speech: SpeechProviderConfig };
export type CallRecord = {
  id: string;
  jobId: string;
  projectId: string;
  provider: "text" | "speech";
  status: "started" | "completed" | "failed" | "uncertain";
  inputTokens?: number;
  outputTokens?: number;
  characters?: number;
  cost: number | null;
  currency: string;
  requestId?: string;
  createdAt: string;
  elapsedMs?: number;
};
export const kindLabels: Record<SceneSpec["kind"], string> = {
  title: "开场标题",
  points: "核心要点",
  comparison: "并列对比",
  flow: "流程图解",
  timeline: "时间线",
  chart: "数据图表",
  image: "图文展示",
};
