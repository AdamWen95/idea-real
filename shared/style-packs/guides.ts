import { warmComponents } from "./warm-components.js";
import { warmExampleSource } from "./warm-example.js";

export const warmArtDirection = `暖色叙事：以一个可辨认的主体带动讲解。纸张、陶器、植物等物件只在内容需要时选用，工程原理仍可用结构图。
构图：标题区与字幕区沿用SDK安全区；主体放大，围绕一条桌面或地面组织前后关系。主物体和辅助物体形成明显大小差，避免把所有对象装进同样大小的卡片。正文34至44，标题60至76；只留短标签，说明交给旁白。颜色按theme使用，重点用accent，植物/场景用secondary，文字用ink，muted只用于辅助信息。
运动：一次突出一个变化，关键物体从开始就可辨认。动作由句级时间驱动，easeOut可写为1-Math.pow(1-p,3)，动作结束后保留完成状态。镜头有明确观察目标时才移动；禁止为了热闹持续漂浮或循环跳动。先后两页复用相同物件时保持比例和颜色。`;
export const warmStyleGuide = `${warmArtDirection}
对齐约定：每一组框、文字、勾号和引导线共用一个父坐标与尺寸计算；父对象缩放、移动时，标签与边框必须在同一group中跟随，不能分别写绝对坐标。文字的y是基线，不是框的上边或垂直中心。使用任务本的lines/reveal/checkLabel表达正文与勾选说明，不要在其横线上另贴文字。边距、行距和勾选框内的描画都必须随实际尺寸检查，不能只验证默认大小。
组件：submit_filmkit可通过library选择下列现成组件，不必重写其源码；与自定义components合计最多12项。服务端把源码存入本片FilmKit，并执行同样的隔离检查。页面只调用当前filmKit中存在并声明在components里的名称。局部重做不能另换FilmKit。
${warmComponents.map(c => `${c.name}：${c.description}`).join("\n")}
示范展示构图和动作计算，不要复制标题、句子或动作ID；要根据本片内容与真实Cue重新安排：
${warmExampleSource}`;

export function styleAuthoringGuide(style: string, planning = false): string {
  if (planning) return `可选整片风格：whiteboard白板图解、tech深色科技、warm暖色叙事。按用户简报选择，不强制把所有主题画成插画。选择warm时可使用以下风格包。\n${warmStyleGuide}`;
  if (style === "warm") return warmStyleGuide;
  return style === "tech"
    ? "深色科技：用结构与数据流说明机制，强调当前活跃路径，弱化无关背景；不要用发光和装饰粒子代替因果关系。文字保持可读，关键状态持续可见。"
    : "白板图解：沿讲解顺序建立结构、连接和结论。主对象先出现，再演示关系或变化；用一致的线宽与少量强调色。公式和图表服务于解释，不把所有页面画成相同卡片列表。";
}

export const visualStoryReviewGuide = `
同时核对动作分镜与风格：逐项对照storyBeats的主体、变化、句级时间和可见结论。缺少具体对象、关键关系画反、明确要求过程图却只剩无关文字卡片，可以列judgment，必须指出截图时间与对应动作。有限截图没覆盖动作过程，只列uncertain，不能推断动作不存在。没有beats的旧页面只评实际画面，不补造分镜要求。
检查是否有明确视觉焦点、主次字号、可读标签、连续物件外观与适当留白。空旷、配色、构图或镜头偏好通常列suggestion；只有造成信息丢失、不可读或违背已确认分镜时才列judgment。合法的流程图、公式、图表和界面教程不能仅因使用方框箭头判错。
给出小范围可执行修正；保留旁白、关键文字、事实、动作与已完成部分。不要求模型任意重画整片或删除内容迎合审美。`;
