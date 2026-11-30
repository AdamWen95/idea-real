import { z } from "zod";
import { Id } from "./schema.js";
import { CreativeBrief } from "./director.js";
import type { SpeechProviderConfig, Project } from "./schema.js";
export const ProductionBudget = z
  .object({
    maxCalls: z.number().int().min(0).max(150).default(0),
    maxOutputTokens: z.number().int().min(256).max(16000).default(8192),
    totalOutputTokens: z.number().int().min(0).max(2000000).default(0),
    maxMinutes: z.number().int().min(5).max(180).default(90),
    maxSpeechCalls: z.number().int().min(0).max(150).optional(),
    maxSpeechCharacters: z.number().int().min(0).max(100000).optional(),
    maxSpeechCost: z.number().min(0).max(1000).nullable().optional(),
  })
  .strict();
export const CreateProduction = z
  .object({
    requestId: Id,
    revision: z.number().int().positive(),
    brief: CreativeBrief,
    budget: ProductionBudget,
    vision: z.boolean().default(false),
    fromApproved: z.boolean().default(false),
    sceneIds: z.array(Id).min(1).max(24).optional(),
    instruction: z.string().max(3000).default(""),
  })
  .strict();
export type ProductionStatus =
  | "ready"
  | "running"
  | "awaiting_approval"
  | "paused"
  | "attention"
  | "uncertain"
  | "budget_exhausted"
  | "stale"
  | "cancelled"
  | "ready_for_review"
  | "completed";
export type ProductionPage = {
  sceneId: string;
  status:
    "pending" | "authoring" | "checking" | "ready" | "reused" | "attention";
  directorId?: string;
  qualityId?: string;
  programId?: string;
  reportId?: string;
  cacheKey?: string;
  message?: string;
};
export type FilmIssue = {
  code: string;
  severity: "error" | "judgment" | "suggestion" | "uncertain";
  message: string;
  sceneId?: string;
};
export type FilmReport = {
  id: string;
  signature: string;
  createdAt: string;
  issues: FilmIssue[];
  vision: "not_requested" | "completed";
  summary?: string;
  duration: number;
  sceneCount: number;
  cueCount: number;
};
export type ProductionRun = z.infer<typeof CreateProduction> & {
  id: string;
  projectId: string;
  version: number;
  status: ProductionStatus;
  phase: "planning" | "pages" | "review" | "preview" | "done";
  message: string;
  configHash: string;
  createdAt: string;
  updatedAt: string;
  deadline?: number;
  plannerId?: string;
  pages: ProductionPage[];
  filmReport?: FilmReport;
  previewJobId?: string;
  exportJobId?: string;
  signature?: string;
  reviewedAt?: string;
  reviewNote?: string;
  reviewedPlaybackRate?: number;
  defaultPlaybackRate?: number;
  speechProfile?: {
    config: SpeechProviderConfig;
    speech: Project["speech"];
    hash: string;
  };
  speechPreparedRevision?: number;
  pendingReview?: unknown;
  runtimeId?: string;
};
export type ProductionAttempt = {
  id: string;
  parentId: string;
  childId: string;
  model: string;
  kind?: "model" | "speech";
  reservedCharacters?: number;
  characters?: number;
  reservedCost?: number | null;
  status: "started" | "completed" | "failed" | "uncertain";
  reservedTokens: number;
  createdAt: string;
  inputTokens?: number;
  outputTokens?: number;
  elapsedMs?: number;
  cost?: number | null;
  currency?: string;
  requestId?: string;
  errorCode?: string;
  acknowledgedAt?: string;
};
export const productionLabels: Record<ProductionStatus, string> = {
  ready: "等待开始",
  running: "整片制作中",
  awaiting_approval: "请确认分镜",
  paused: "已暂停",
  attention: "需要处理",
  uncertain: "调用结果不明",
  budget_exhausted: "额度已用完",
  stale: "项目已变化",
  cancelled: "已取消",
  ready_for_review: "预览已完成，等待观看",
  completed: "已确认并导出",
};
