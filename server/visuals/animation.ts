import { resolveAnimations } from "../../shared/animation.js";
import { sceneSamples, FRAME_SAMPLES } from "../../shared/audio-clock.js";
import type { VisualProgram } from "../../shared/visuals.js";
import type { Project } from "../../shared/schema.js";
import { localCues } from "./fingerprint.js";
import { AppError } from "../errors.js";
export function programAnimations(p: Project, program: VisualProgram) {
  const scene = p.scenes.find((s) => s.id === program.sceneId);
  if (!scene) throw new AppError(404, "动画分镜不存在。");
  const resolved = resolveAnimations(
    program.actions ?? [],
    localCues(p, scene.id),
    sceneSamples(scene) / FRAME_SAMPLES,
  );
  if (resolved.issues.length)
    throw new AppError(
      409,
      resolved.issues.map((i) => i.message).join(" "),
      "ANIMATION_BINDING",
    );
  return resolved.actions;
}
