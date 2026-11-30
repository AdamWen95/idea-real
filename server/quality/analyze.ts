import type { QualityIssue } from "../../shared/quality.js";
import type { CueTiming } from "../../shared/sandbox.js";
import { ResolvedAnimation } from "../../shared/animation.js";
import type { z } from "zod";
type Resolved = z.infer<typeof ResolvedAnimation>;
type Node = Record<string, any>;
const area = (a: Node, b: Node) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
function luminance(hex: string) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return undefined;
  const c = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
}
export function inspectFrame(nodes: Node[], time: number): QualityIssue[] {
  const issues: QualityIssue[] = [];
  const add = (
    code: string,
    message: string,
    element: number,
    severity: QualityIssue["severity"] = "error",
  ) =>
    issues.push({
      code,
      category: "layout",
      severity,
      message,
      time,
      element,
      target: nodes[element]?.elementId,
    });
  nodes.forEach((n, i) => {
    if (
      n.opacity < 0.05 ||
      n.kind === "animation" ||
      n.width === 0 ||
      n.height === 0
    )
      return;
    const decoration = n.role === "decoration";
    if (
      !decoration &&
      (n.x < -0.5 ||
        n.y < -0.5 ||
        n.x + n.width > 1920.5 ||
        n.y + n.height > 1080.5) &&
      !n.allowClip
    )
      add(
        "OUT_OF_BOUNDS",
        "内容越出画布边界。",
        i,
        n.boundsKind === "conservative" ? "uncertain" : "error",
      );
    if (n.clipped && !n.allowClip && !decoration)
      add("CLIPPED", "内容被蒙版裁切，请确认是否有意。", i);
    if (
      !decoration &&
      ["text", "image"].includes(n.kind) &&
      area(n, { x: 160, y: 940, width: 1600, height: 140 }) > 0
    )
      add("CAPTION_OVERLAP", "内容进入字幕安全区。", i);
    if (n.kind !== "text" || decoration) return;
    if ((n.effectiveFontSize ?? n.fontSize) < 24)
      add("SMALL_TEXT", "有效字号小于 24px，不能通过持续缩小文字修复。", i);
    const a = luminance(n.color ?? ""),
      b = luminance(n.background ?? "");
    if(n.background===undefined) add('CONTRAST_UNCERTAIN','文字背景包含形状、图片或混合绘制，无法用底色推算对比度；请结合截图核实。',i,'uncertain');
    if (
      a !== undefined &&
      b !== undefined &&
      (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < 3
    )
      add("LOW_CONTRAST", `「${String(n.text??'').slice(0,80)}」文字与背景对比度低于 3:1（文字 ${n.color}，背景 ${n.background}）。`, i, "judgment");
    if (n.missingGlyph)
      add(
        "GLYPH_UNCERTAIN",
        "检测到缺字候选，需对照截图或替换字符。",
        i,
        "uncertain",
      );
    for (let j = 0; j < i; j++) {
      const other = nodes[j];
      if (
        other.kind !== "text" ||
        other.opacity < 0.05 ||
        other.role === "decoration" ||
        n.allowOverlap ||
        other.allowOverlap
      )
        continue;
      if (
        area(n, other) >
        Math.min(n.width * n.height, other.width * other.height) * 0.12
      )
        add(
          "TEXT_OVERLAP",
          `文字与元素 ${j} 重叠。`,
          i,
          n.boundsKind || other.boundsKind ? "uncertain" : "error",
        );
    }
  });
  return issues.slice(0, 100);
}
export function samplePlan(
  duration: number,
  cues: CueTiming[],
  actions: Resolved[],
) {
  const last = Math.max(0, Math.ceil(duration * 30) - 1),
    frames = new Set([0, last, Math.min(1, last)]);
  const put = (f: number) => {
    for (const x of [f - 1, f, f + 1]) if (x >= 0 && x <= last) frames.add(x);
  };
  for (const c of cues) {
    put(Math.ceil((c.startSample - c.sceneStartSample) / 1600));
    put(Math.ceil((c.endSample - c.sceneStartSample) / 1600));
  }
  for (const a of actions)
    if (a.enabled) {
      put(a.startFrame);
      put(a.endFrame);
      put(Math.floor((a.startFrame + a.endFrame) / 2));
    }
  const all = [...frames].sort((a, b) => a - b),
    picked =
      all.length <= 64
        ? all
        : Array.from(
            { length: 64 },
            (_, i) => all[Math.round((i * (all.length - 1)) / 63)],
          );
  return {
    times: picked.map((f) => f / 30),
    omitted: all.length - picked.length,
  };
}
export function inspectTime(
  cues: CueTiming[],
  actions: Resolved[],
  frames: { time: number; metrics: Node[] }[],
): QualityIssue[] {
  const issues: QualityIssue[] = [];
  for (const cue of cues) {
    const start = (cue.startSample - cue.sceneStartSample) / 48000,
      end = (cue.endSample - cue.sceneStartSample) / 48000;
    if (
      !actions.some(
        (a) =>
          a.enabled && a.endFrame / 30 >= start && a.startFrame / 30 <= end,
      )
    )
      issues.push({
        code: "CUE_WITHOUT_EMPHASIS",
        category: "time",
        severity: "suggestion",
        message: "这句旁白没有声明关联动画，请人工判断是否需要强调。",
        time: start,
        target: cue.id,
      });
  }
  for (const frame of [frames[0], frames.at(-1)])
    if (
      frame &&
      !frame.metrics.some(
        (n) =>
          n.kind !== "animation" &&
          n.opacity > 0.05 &&
          n.width > 0 &&
          n.height > 0,
      )
    )
      issues.push({
        code: "BLANK_EDGE",
        category: "time",
        severity: "judgment",
        message: "页面首尾采样为空，确认是否为有意过渡。",
        time: frame.time,
      });
  for (const a of actions)
    if (
      a.enabled &&
      !frames.some((f) =>
        f.metrics.some((n) => n.kind === "animation" && n.actionId === a.id),
      )
    )
      issues.push({
        code: "UNUSED_ACTION",
        category: "time",
        severity: "error",
        message: "声明的动作在采样中未被画面使用。",
        target: a.id,
      });
  return issues;
}
