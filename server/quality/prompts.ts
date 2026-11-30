import { z } from "zod";
import { AnimationActions } from "../../shared/animation.js";
import { drawingGuide, animationGuide } from "../../shared/drawing-api.js";
import type { QualityReport } from "../../shared/quality.js";
import type { VisualProgram } from "../../shared/visuals.js";
import type { VisualRenderer } from "../visuals/render.js";
import { localCues } from "../visuals/fingerprint.js";
import { bindStoryBeats } from "../../shared/storyboard.js";
import { styleAuthoringGuide, visualStoryReviewGuide, warmArtDirection } from "../../shared/style-packs/guides.js";
export const RepairResponse = z
  .object({
    source: z.string().min(1).max(64000),
    actions: AnimationActions,
    explanation: z.string().max(1500),
  })
  .strict();
export function pageContext(renderer: VisualRenderer, program: VisualProgram) {
  const p = renderer.store.project(program.projectId),
    scene = p.scenes.find((s) => s.id === program.sceneId)!;
  const sources = scene.sources.map((ref) => {
    const asset = renderer.store.asset(ref.assetId);
    return {
      name: asset.name,
      page: ref.page,
      text: asset.pages
        .filter((p) => !ref.page || p.page === ref.page)
        .map((p) => p.text)
        .join("\n"),
    };
  });
  return {
    title: scene.title,
    goal: scene.goal,
    narration: scene.narration,
    items: scene.items,
    sources,
    cues: localCues(p, scene.id),
    storyBeats: bindStoryBeats(scene.beats, localCues(p, scene.id)),
    style: renderer.repo.kit(program.filmKitId).style,
    data: program.data,
    actions: program.actions,
    components: renderer.repo
      .kit(program.filmKitId)
      .components.filter((c) => program.components.includes(c.name)),
  };
}
export function reviewPrompt(context: unknown, times: number[]) {
  return `${visualStoryReviewGuide}\n${(context as {style?:string}).style === "warm" ? warmArtDirection : ""}\n检查以下知识讲解页面截图。图片按时间顺序提供，时间为 ${JSON.stringify(times)} 秒；像素完全相同的采样帧已经去重。你检查的是当前画面的最终布局；“修复”指编辑代码后重新渲染，不要求把修复过程制作成动画。判断与讲解目标、旁白及来源是否一致、关系是否正确、文字是否清楚、是否有遮挡/错误强调；无法从少数截图证明的动画或事实标记 uncertain。不能把标题/字幕补全等猜测当观察。只输出 {"summary":"概述看到的实际画面","issues":[{"message":"具体问题及依据","time":截图秒数,"target":"对象名称","severity":"judgment 或 suggestion 或 uncertain"}]}。没有问题则 issues=[]。资料：${JSON.stringify(context)}`;
}
export function repairPrompt(
  context: unknown,
  program: VisualProgram,
  report: QualityReport,
) {
  return `${drawingGuide}\n${animationGuide}\n${styleAuthoringGuide((context as {style?:string}).style ?? 'whiteboard')}\n保留storyBeats的对象、动作、锚点和target关联，只修复报告指出的偏差。\n当前任务只修复本页，不调用工具。只改报告指出的问题，优先移动越界坐标或调整布局。保留原来调用动作的方式；不能把 d.action 改成 reveal/highlight 等新行为，不能新增无关淡化、隐藏、转场或整页重设计。保留所有讲解事实、数值、重要文字、素材、组件和旁白，只调整绘图代码和已有动作时序。不得移除/停用动作，不得缩小字号到24以下，不得通过标注装饰/允许重叠/删除内容隐藏问题。明确有意的装饰或蒙版可用 d.element({id,role:'decoration',reason:'具体原因'},()=>...)，但修复时不得将原有内容改为装饰。只输出 {"source":"完整 ES 模块代码","actions":[完整原动作列表及必要时序修正],"explanation":"改动原因"}。本页：${JSON.stringify(context)}\n当前代码：${program.source}\n检查问题：${JSON.stringify(report.issues)}\n必须保留的可见文字：${JSON.stringify(report.content)}`;
}
