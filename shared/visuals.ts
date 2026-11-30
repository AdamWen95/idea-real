import { z } from "zod";
import { Id } from "./schema.js";
import { warmComponentNames } from "./style-packs/warm-components.js";
import {
  AnimationActions,
  type AnimationActionValue,
  type ResolvedAnimationValue,
} from "./animation.js";
export const VisualStyle = z.enum(["whiteboard", "tech", "warm"]);
export type VisualStyleId = z.infer<typeof VisualStyle>;
export const VisualData = z.record(
  z.string().max(64),
  z.union([
    z.string().max(5000),
    z.number().finite(),
    z.boolean(),
    z.array(z.number().finite()).max(100),
    z.array(z.string().max(500)).max(100),
  ]),
);
export type VisualDataValue = z.infer<typeof VisualData>;
export const KitComponent = z
  .object({
    name: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/),
    source: z.string().min(1).max(16000),
    sample: VisualData.default({}),
  })
  .strict();
export type KitComponentValue = z.infer<typeof KitComponent> & { hash: string };
export type FilmKit = {
  id: string;
  projectId: string;
  version: number;
  label: string;
  style: VisualStyleId;
  components: KitComponentValue[];
  status: "draft" | "checked" | "frozen" | "failed";
  createdAt: string;
  reportRunId?: string;
  error?: string;
};
export const FilmKitDraft = z
  .object({
    label: z.string().trim().min(1).max(100),
    style: VisualStyle,
    components: z.array(KitComponent).max(12),
    library: z.array(z.enum(warmComponentNames)).max(5).optional(),
  })
  .strict();
export const VisualDraft = z
  .object({
    headVersion: z.number().int().positive(),
    sceneId: Id,
    source: z.string().trim().min(1).max(64000),
    filmKitId: Id,
    components: z
      .array(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/))
      .max(12),
    assetIds: z.array(Id).max(8),
    actions: AnimationActions.default([]),
    data: VisualData.default({}),
  })
  .strict();
export type VisualDependency = {
  kind: "scene" | "style" | "component" | "asset";
  key: string;
  hash: string;
};
export type VisualProgram = {
  id: string;
  projectId: string;
  sceneId: string;
  version: number;
  kind: "preset" | "generated";
  presetKind?: string;
  source: string;
  sourceHash: string;
  data: VisualDataValue;
  filmKitId: string;
  components: string[];
  assetIds: string[];
  actions?: AnimationActionValue[];
  sceneHash: string;
  dependencies: VisualDependency[];
  status: "draft" | "checked" | "accepted" | "failed";
  createdAt: string;
  reportRunId?: string;
  runtimeId?: string;
  error?: string;
};
export type VisualHead = {
  projectId: string;
  sceneId: string;
  version: number;
  draftId: string;
  acceptedId: string | null;
};
export type SceneVisual = {
  head: VisualHead;
  draft: VisualProgram;
  accepted: VisualProgram | null;
  current: boolean;
  reason?: string;
  history: VisualProgram[];
};
export type VisualProject = {
  projectId: string;
  kit: FilmKit;
  kitHistory: FilmKit[];
  scenes: SceneVisual[];
};
export function pendingAuthoredScenes(
  visual: VisualProject,
  scope?: string[],
  animationRequired = false,
) {
  return visual.scenes
    .filter(
      (s) =>
        (!scope || scope.includes(s.head.sceneId)) &&
        (!s.current ||
          s.accepted?.kind !== "generated" ||
          (animationRequired && !s.accepted?.actions?.some((a) => a.enabled))),
    )
    .map((s) => s.head.sceneId);
}
export type RenderImage = {
  id: string;
  mime: "image/png";
  width: number;
  height: number;
  base64: string;
  sha256: string;
};
export type RenderComponent = {
  name: string;
  source: string;
  sample: VisualDataValue;
};
export type RenderOptions = {
  actions?: ResolvedAnimationValue[];
  width: 960 | 1920;
  height: 540 | 1080;
  style: VisualStyleId;
  images: RenderImage[];
  components: RenderComponent[];
  captions?: { text: string; start: number; end: number }[];
};
