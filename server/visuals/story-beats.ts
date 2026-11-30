import type { SceneSpec } from "../../shared/schema.js";
import type { AnimationActionValue } from "../../shared/animation.js";
import type { CueTiming } from "../../shared/sandbox.js";
import { bindStoryBeats } from "../../shared/storyboard.js";
import { splitSpeech } from "../../shared/domain.js";
import { AppError } from "../errors.js";

export function assertBeatNarration(scene: SceneSpec, narration: string) {
  const cues = splitSpeech(narration).map((text, i) => ({ id: String(i), text }));
  const bindings = bindStoryBeats(scene.beats, cues);
  const bad = bindings.filter(b => b.status !== "bound");
  if (bad.length)
    throw new AppError(400, `“${scene.title}”的画面动作短语需在单句旁白中唯一出现：${bad.map(b => b.narrationAnchor).join("、")}。请同步修改动作短语或旁白。`, "STORY_ANCHOR_INVALID");
  const positions = bindings.map(b => narration.indexOf(b.narrationAnchor));
  if (positions.some((p, i) => i > 0 && p < positions[i - 1]))
    throw new AppError(400, "画面动作的顺序与旁白不一致，请调整后再保存。", "STORY_ORDER_INVALID");
}

export function assertBeatActions(scene: SceneSpec, cues: CueTiming[], actions: AnimationActionValue[]) {
  if (!scene.beats?.length) return;
  assertBeatNarration(scene, scene.narration);
  for (const beat of bindStoryBeats(scene.beats, cues)) {
    if (beat.status !== "bound")
      throw new AppError(400, `动作“${beat.object}”未匹配到唯一的配音句，请检查短语与当前配音。`, "STORY_CUE_INVALID");
    const linked = actions.filter(a => a.enabled && a.target === beat.id && a.from.cueId === beat.cueId);
    if (!linked.length)
      throw new AppError(400, `动作“${beat.object}”尚无对应动画：target需为${beat.id}，起始句需为${beat.cueId}。`, "STORY_ACTION_MISSING");
    if (beat.camera !== "fixed" && !linked.some(a => a.kind === "camera"))
      throw new AppError(400, `动作“${beat.object}”还需要按分镜安排镜头动画。`, "STORY_CAMERA_MISSING");
  }
}
