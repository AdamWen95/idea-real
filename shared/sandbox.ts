import { z } from "zod";
import { Id } from "./schema.js";
import { VisualStyle, VisualData, KitComponent } from "./visuals.js";
import { ResolvedAnimation } from "./animation.js";

export const FixtureId = z.enum(["structure", "comparison", "process"]);
export const SandboxRequest = z
  .object({
    source: z.string().min(1).max(64000),
    times: z.array(z.number().finite().min(0).max(300)).min(1).max(16),
    seed: z.number().int().min(0).max(4294967295).default(1),
    fixtureId: FixtureId.optional(),
    projectId: Id.optional(),
    sceneId: Id.optional(),
    programId: Id.optional(),
    filmKitId: Id.optional(),
    render: z
      .object({
        width: z.union([z.literal(960), z.literal(1920)]),
        height: z.union([z.literal(540), z.literal(1080)]),
        style: VisualStyle,
        actions: z.array(ResolvedAnimation).max(64).optional(),
        components: z.array(KitComponent).max(12),
        images: z
          .array(
            z
              .object({
                id: Id,
                mime: z.literal("image/png"),
                width: z.number().int().positive().max(1920),
                height: z.number().int().positive().max(1080),
                base64: z
                  .string()
                  .max(12 * 1024 * 1024)
                  .regex(/^[A-Za-z0-9+/]+={0,2}$/),
                sha256: z.string().regex(/^[a-f0-9]{64}$/),
              })
              .strict(),
          )
          .max(8),
        captions: z
          .array(
            z
              .object({
                text: z.string().max(200),
                start: z.number().min(0),
                end: z.number().max(300),
              })
              .strict(),
          )
          .max(160)
          .optional(),
      })
      .strict()
      .refine((r) => r.width / r.height === 16 / 9, "输出必须为16:9")
      .optional(),
    data: VisualData.default({}),
  })
  .strict()
  .refine(
    (x) => !!x.projectId === (!!x.sceneId || !!x.filmKitId),
    "项目与分镜或视觉组件必须同时指定",
  )
  .refine((x) => !x.programId || !!x.sceneId, "程序需要绑定分镜");
export type SandboxInput = z.infer<typeof SandboxRequest>;
export type CueTiming = {
  id: string;
  sceneId: string;
  assetId: string;
  text: string;
  startSample: number;
  endSample: number;
  sceneStartSample: number;
  sampleRate: 48000;
};
export type RunStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted"
  | "stale";
export type WorkflowRun = {
  id: string;
  kind: "sandbox-preview" | "sandbox-video";
  status: RunStatus;
  projectId?: string;
  projectRevision?: number;
  sceneHash?: string;
  frameRange?: { fps: 30; from: number; count: number };
  inputHash: string;
  runtimeId: string;
  progress: number;
  message: string;
  errorCode?: string;
  createdAt: string;
  updatedAt: string;
  input: SandboxInput;
  cues: CueTiming[];
  limits: {
    cpus: number;
    memoryMB: number;
    pids: number;
    wallMs: number;
    frameMs: number;
    outputBytes: number;
  };
};
export type RunStep = {
  runId: string;
  sequence: number;
  name: string;
  status: RunStatus;
  message: string;
  createdAt: string;
};
export type RunArtifact = {
  id: string;
  runId: string;
  name: string;
  kind: "frame" | "report";
  sha256: string;
  bytes: number;
  time?: number;
  width?: number;
  height?: number;
};
