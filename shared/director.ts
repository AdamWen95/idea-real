import { z } from "zod";
import type { NarrationGuide, measureDuration } from "./timing.js";
import { sceneItemLimit } from "./scene-constraints.js";
import {
  Id,
  SceneSchema,
  type ProviderConfig,
  type SceneSpec,
  type Asset,
} from "./schema.js";

export const CreativeBrief = z
  .object({
    audience: z.string().trim().min(1).max(500),
    conclusion: z.string().trim().min(1).max(2000),
    duration: z.number().int().min(60).max(180),
    style: z.string().trim().min(1).max(500),
    constraints: z.string().max(2000).default(""),
    assetIds: z.array(Id).max(30),
  })
  .strict();
export const DirectorBudget = z
  .object({
    maxCalls: z.number().int().min(0).max(30).default(0),
    maxOutputTokens: z.number().int().min(256).max(16000).default(4096),
  })
  .strict();
const Role = z
  .object({
    model: z.string().max(200).default(""),
    tools: z.boolean().default(false),
    reasoningEffort: z.enum(['none','low','medium','high']).optional(),
  })
  .strict();
export const DirectorRoles = z
  .object({
    director: Role.default({ model: "", tools: false }),
    author: Role.default({ model: "", tools: false }),
    reviewer: Role.extend({ vision: z.boolean().default(false) }).default({
      model: "",
      tools: false,
      vision: false,
    }),
    tokenParameter: z
      .enum(["max_completion_tokens", "max_tokens"])
      .default("max_completion_tokens"),
    protocol: z
      .enum(["chat-completions", "responses"])
      .default("chat-completions"),
  })
  .strict()
  .refine(r=>r.protocol === 'chat-completions' || [r.director,r.author,r.reviewer].every(role=>role.reasoningEffort === undefined),{
    path:['protocol'],message:'角色思考强度当前仅支持 Chat Completions；其他协议请选择服务默认。',
  });
export const CreateDirector = z
  .object({
    requestId: Id,
    revision: z.number().int().positive(),
    brief: CreativeBrief,
    budget: DirectorBudget,
    fromApproved: z.boolean().optional(),
    visualSceneIds: z.array(Id).min(1).max(24).optional(),
  })
  .strict();
export type DirectorStatus =
  | "ready"
  | "running"
  | "awaiting_approval"
  | "awaiting_user"
  | "paused"
  | "uncertain"
  | "failed"
  | "budget_exhausted"
  | "completed"
  | "cancelled"
  | "stale";
export const directorStatusLabels: Record<DirectorStatus, string> = {
  ready: "等待开始",
  running: "制作中",
  awaiting_approval: "等待确认分镜",
  awaiting_user: "需要你处理",
  paused: "已暂停",
  uncertain: "调用结果不明",
  failed: "本次步骤失败",
  budget_exhausted: "调用额度已用完",
  completed: "本阶段制作完成",
  cancelled: "已取消",
  stale: "项目版本已变化",
};
export type ToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};
export type DirectorMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  responseItems?: ResponseContextItem[];
};
export type ResponseContextItem =
  | {
      type: "reasoning";
      id: string;
      summary: { type: "summary_text"; text: string }[];
      encrypted_content: string;
    }
  | {
      type: "function_call";
      id: string;
      call_id: string;
      name: string;
      arguments: string;
      status: "completed";
    }
  | {
      type: "message";
      id: string;
      role: "assistant";
      phase?: "commentary" | "final_answer" | null;
      status: "completed";
      content: { type: "output_text"; text: string; annotations: unknown[] }[];
    };
export type SceneProgram = {
  id: string;
  sceneId: string;
  projectRevision: number;
  source: string;
  sha256: string;
  createdAt: string;
  sandboxId?: string;
  checked?: boolean;
};
export type DirectorRun = {
  playbackRate?: number;
  pipeline?: {parentId:string;mode:'planning'|'page'};
  id: string;
  requestId: string;
  projectId: string;
  projectRevision: number;
  version: number;
  status: DirectorStatus;
  phase: "storyboard" | "narration" | "visuals" | "done";
  visualSceneIds?: string[];
  animationRequired?: boolean;
  brief: z.infer<typeof CreativeBrief>;
  budget: z.infer<typeof DirectorBudget>;
  idea: string;
  materials: Pick<Asset, "id" | "name" | "kind" | "pages">[];
  provider: ProviderConfig;
  roles: z.infer<typeof DirectorRoles>;
  configHash: string;
  messages: DirectorMessage[];
  message: string;
  createdAt: string;
  updatedAt: string;
  proposal?: { id: string; summary: string; scenes: SceneSpec[] };
  narrationSceneIds?: string[];
  approvedProposalId?: string;
  programs: SceneProgram[];
  speechJobId?: string;
  pending?: ToolCall;
  timingEnabled?: boolean;
  timingRepairs?: number;
  narrationGuide?: NarrationGuide;
  timingReport?: ReturnType<typeof measureDuration>;
  timingCheckedJobId?: string;
  stopAfterNarration?: boolean;
  sceneProgramIds?: string[];
  visualChecks?: Record<string, string>;
  toolArtifacts?: Record<
    string,
    { id: string; kind: "filmkit"; runId?: string; expectedKitId: string }
  >;
};
export type DirectorEvent = {
  sequence: number;
  runId: string;
  kind: string;
  message: string;
  createdAt: string;
};
export type DirectorAttempt = {
  id: string;
  runId: string;
  role: "director" | "author";
  model: string;
  requestHash: string;
  status: "started" | "completed" | "failed" | "uncertain";
  createdAt: string;
  elapsedMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  cost: number | null;
  currency: string;
  requestId?: string;
  errorCode?: string;
  acknowledgedAt?: string;
};
export type DirectorDetail = {
  run: DirectorRun;
  events: DirectorEvent[];
  attempts: DirectorAttempt[];
};
// Model input excludes audio ownership and factual confirmation flags.
const DraftSceneFields = SceneSchema.omit({
  id: true,
  audio: true,
  narration: true,
  dataConfirmed: true,
});
export const DraftScene = z.union([
  DraftSceneFields.extend({
    kind: z.literal("title"),
    items: SceneSchema.shape.items
      .unwrap()
      .max(sceneItemLimit("title"))
      .default([]),
  }),
  DraftSceneFields.extend({
    kind: z.literal("comparison"),
    items: SceneSchema.shape.items
      .unwrap()
      .max(sceneItemLimit("comparison"))
      .default([]),
  }),
  DraftSceneFields.extend({
    kind: z.enum(["points", "flow", "timeline", "chart", "image"]),
  }),
]);
