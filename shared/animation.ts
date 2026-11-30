import { z } from "zod";
import { CueId } from "./narration.js";
import type { CueTiming } from "./sandbox.js";
const fields = {
  id: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
  target: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(120),
  kind: z.enum([
    "draw",
    "reveal",
    "highlight",
    "move",
    "count",
    "camera",
    "transition",
  ]),
};
export const CueAnchor = z
  .object({
    cueId: CueId,
    edge: z.enum(["start", "end"]),
    offsetFrames: z.number().int().min(-60).max(60).default(0),
  })
  .strict();
export const AnimationAction = z.discriminatedUnion("enabled", [
  z
    .object({
      ...fields,
      enabled: z.literal(true),
      from: CueAnchor,
      to: CueAnchor,
    })
    .strict(),
  z.object({ ...fields, enabled: z.literal(false) }).strict(),
]);
export const AnimationActions = z
  .array(AnimationAction)
  .max(64)
  .refine(
    (a) => new Set(a.map((x) => x.id)).size === a.length,
    "动作ID不能重复",
  );
export type AnimationActionValue = z.infer<typeof AnimationAction>;
export const ResolvedAnimation = z
  .object({
    ...fields,
    enabled: z.boolean(),
    startFrame: z.number().int().min(0).max(9000),
    endFrame: z.number().int().min(0).max(9000),
  })
  .strict();
export type ResolvedAnimationValue = z.infer<typeof ResolvedAnimation>;
export type AnimationIssue = {
  id: string;
  code: "CUE_MISSING" | "ACTION_RANGE";
  message: string;
};
export function resolveAnimations(
  value: unknown,
  cues: CueTiming[],
  frameCount: number,
) {
  const parsed = AnimationActions.parse(value),
    actions: ResolvedAnimationValue[] = [],
    issues: AnimationIssue[] = [],
    map = new Map(cues.map((c) => [c.id, c]));
  for (const a of parsed) {
    if (!a.enabled) {
      actions.push({ ...a, startFrame: 0, endFrame: 0 });
      continue;
    }
    const from = map.get(a.from.cueId),
      to = map.get(a.to.cueId);
    if (!from || !to) {
      issues.push({
        id: a.id,
        code: "CUE_MISSING",
        message: `「${a.label}」的旁白句已删除或尚未配音，请重新绑定或停用。`,
      });
      continue;
    }
    const at = (c: CueTiming, edge: "start" | "end", offset: number) =>
      Math.ceil(
        ((edge === "start" ? c.startSample : c.endSample) -
          c.sceneStartSample) /
          1600,
      ) + offset;
    const startFrame = at(from, a.from.edge, a.from.offsetFrames),
      endFrame = at(to, a.to.edge, a.to.offsetFrames);
    if (startFrame < 0 || endFrame < startFrame || endFrame > frameCount) {
      issues.push({
        id: a.id,
        code: "ACTION_RANGE",
        message: `「${a.label}」超出本页或结束早于开始，请调整句子边缘和帧偏移。`,
      });
      continue;
    }
    const { from: _, to: __, ...meta } = a;
    actions.push({ ...meta, startFrame, endFrame });
  }
  return { actions, issues };
}
