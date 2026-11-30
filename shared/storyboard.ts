import { z } from "zod";

export const cameraLabels = {
  fixed: "固定全景",
  focus: "聚焦细节",
  follow: "跟随动作",
} as const;

// Optional on SceneSchema: old projects retain their exact JSON and visual hashes.
// Anchors bind to measured sentences, never pretend to be word-level timestamps.
export const StoryBeat = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
  object: z.string().trim().min(1).max(60),
  action: z.string().trim().min(1).max(120),
  narrationAnchor: z.string().trim().min(2).max(40),
  camera: z.enum(["fixed", "focus", "follow"]),
  text: z.string().trim().max(40).default(""),
}).strict();
export const StoryBeats = z.array(StoryBeat).min(1).max(8).superRefine((beats, ctx) => {
  for (let i = 0; i < beats.length; i++) {
    if (beats.slice(0, i).some(b => b.id === beats[i].id))
      ctx.addIssue({ code: "custom", path: [i, "id"], message: "画面动作编号不能重复。" });
  }
});
export type StoryBeatValue = z.infer<typeof StoryBeat>;

export function storyboardAdvice(beats?: StoryBeatValue[]): string[] {
  if (!beats?.length) return ["尚未安排画面动作，可补充主体怎样变化以及对应的旁白。"];
  const advice: string[] = [];
  for (const [i, beat] of beats.entries()) {
    if (/^(标题|文字|卡片|要点|列表|箭头|背景|图标)$/.test(beat.object))
      advice.push(`动作 ${i + 1} 的主体偏版式元素，建议换成与内容有关的具体对象。`);
    if (/^(逐个|依次|逐渐)?(出现|展示|显示|淡入|高亮|列出)$/.test(beat.action))
      advice.push(`动作 ${i + 1} 只有入场效果，建议说明对象发生什么变化。`);
  }
  return advice;
}

type Cue = { id: string; text: string; startSample?: number; endSample?: number };
export function bindStoryBeats(beats: StoryBeatValue[] | undefined, cues: Cue[]) {
  return (beats ?? []).map(beat => {
    const matches = cues.flatMap(cue => {
      const first = cue.text.indexOf(beat.narrationAnchor);
      if (first < 0) return [];
      // Repeated phrases in the same sentence are ambiguous too.
      return [cue, ...(cue.text.indexOf(beat.narrationAnchor, first + 1) >= 0 ? [cue] : [])];
    });
    const cue = matches.length === 1 ? matches[0] : undefined;
    return {
      ...beat,
      status: cue ? "bound" as const : matches.length ? "ambiguous" as const : "missing" as const,
      cueId: cue?.id,
      start: cue?.startSample === undefined ? undefined : cue.startSample / 48000,
      end: cue?.endSample === undefined ? undefined : cue.endSample / 48000,
      timing: "sentence" as const,
    };
  });
}

export const storyPlanningGuide = `
动作分镜：新分镜每页安排2至5个beats，用画面演示原因、过程或结果。每项含稳定id、object具体主体、action发生的变化、narrationAnchor会在旁白中原样出现且全页唯一的短语、camera(fixed/focus/follow)、text少量画面文字。最多8项。
先确定观众要理解的关系，再选能表现这种关系的主体；页面类型和items只作为内容提纲，不能代替动作计划。图表、公式和操作界面在确有解释需要时保留，不把全部内容机械改成插画。
每页一个主要视觉焦点，整片复用关键物件；开场提出问题，结束让画面呈现答案。写旁白时保留各narrationAnchor，短语必须完整落在一句话中且只出现一次；顺序与beats一致。用户给定讲稿时从原文选短语，不为锚点改写用户讲稿。
动作制作时使用current.visuals.scenes[].storyBeats提供的真实cueId与句级起止时间；缺失或歧义必须处理，不能猜词级时间。每个beat至少有一个启用的action，其target与beat.id相同；相应对象在源代码中使用动作。focus/follow还须用同target的camera动作。保持结论和主体可读，入场后给观众停留时间。`;
