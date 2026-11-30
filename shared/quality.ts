import { z } from "zod";
import { Id } from "./schema.js";
export const QualityBudget = z
  .object({
    maxCalls: z.number().int().min(0).max(20).default(0),
    maxOutputTokens: z.number().int().min(256).max(16000).default(4096),
    totalOutputTokens: z.number().int().min(0).max(160000).default(0),
    maxMinutes: z.number().int().min(1).max(60).default(20),
    maxCost: z.number().finite().positive().nullable().default(null),
  })
  .strict();
export const CreateQuality = z
  .object({
    requestId: Id,
    revision: z.number().int().positive(),
    programId: Id,
    vision: z.boolean().default(false),
    repair: z.boolean().default(false),
    maxRounds: z.number().int().min(0).max(2).default(2),
    budget: QualityBudget.default({
      maxCalls: 0,
      maxOutputTokens: 4096,
      totalOutputTokens: 0,
      maxMinutes: 20,
      maxCost: null,
    }),
  })
  .strict();
export type QualityIssue = {
  code: string;
  category: "code" | "layout" | "time" | "vision" | "content";
  severity: "error" | "judgment" | "suggestion" | "uncertain";
  message: string;
  time?: number;
  element?: number;
  line?: number;
  target?: string;
};
export const VisionResponse = z
  .object({
    summary: z.string().max(1500),
    issues: z
      .array(
        z
          .object({
            message: z.string().min(1).max(600),
            time: z.number().finite().min(0).max(300),
            target: z.string().max(120),
            severity: z.enum(["judgment", "suggestion", "uncertain"]),
          })
          .strict(),
      )
      .max(30),
  })
  .strict();
export type QualityFrame = {
  time: number;
  runId: string;
  artifactId: string;
  metrics: Record<string, any>[];
};
export type QualityReport = {
  id: string;
  programId: string;
  sourceHash: string;
  runtimeId?: string;
  createdAt: string;
  issues: QualityIssue[];
  frames: QualityFrame[];
  sampleTimes: number[];
  omitted: number;
  vision: "not_requested" | "pending" | "completed" | "failed";
  visionSummary?: string;
  content: string[];
};
export type QualityStatus =
  | "ready"
  | "running"
  | "completed"
  | "attention"
  | "cancelled"
  | "stale"
  | "paused"
  | "uncertain"
  | "budget_exhausted";
export type QualityRun = z.infer<typeof CreateQuality> & {
  parentId?:string;
  id: string;
  projectId: string;
  sceneId: string;
  headVersion: number;
  currentProgramId: string;
  configHash: string;
  version: number;
  status: QualityStatus;
  message: string;
  reports: QualityReport[];
  rounds: number;
  children: string[];
  pending?: { role: "reviewer" | "author"; result: unknown };
  createdAt: string;
  updatedAt: string;
  deadline?: number;
};
export type QualityAttempt = {
  id: string;
  runId: string;
  role: "reviewer" | "author";
  model: string;
  status: "started" | "completed" | "failed" | "uncertain";
  requestHash: string;
  createdAt: string;
  elapsedMs?: number;
  requestId?: string;
  errorCode?: string;
  inputTokens?: number;
  outputTokens?: number;
  reservedTokens: number;
  cost: number | null;
};
export const qualityLabels: Record<QualityStatus, string> = {
  ready: "等待开始",
  running: "检查与修复中",
  completed: "本次检查完成",
  attention: "需要人工处理",
  cancelled: "已取消",
  stale: "画面已变化",
  paused: "已中断，等待恢复",
  uncertain: "外部结果不明",
  budget_exhausted: "已到授权上限",
};
