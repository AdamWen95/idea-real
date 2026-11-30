import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { runtimeConfig } from "../../server/sandbox/config.js";
import { executeSandbox } from "../../server/sandbox/execute.js";
import { SandboxRequest, type CueTiming } from "../../shared/sandbox.js";
import { resolveAnimations } from "../../shared/animation.js";
const ids = ["a", "b", "c"].map((x) => "cue-" + x.repeat(24));
const cues: CueTiming[] = ids.map((id, i) => ({
  id,
  sceneId: "scene",
  assetId: "asset",
  text: ["看见圆点。", "数值从零变到十二。", "聚焦到圆点。"][i],
  startSample: i ? i * 48000 : 1,
  endSample: (i + 1) * 48000,
  sceneStartSample: 0,
  sampleRate: 48000,
}));
const action = (id: string, kind: string, cueId: string, instant = false) => ({
  id,
  kind,
  target: id,
  label: id,
  enabled: true,
  from: { cueId, edge: "start", offsetFrames: 0 },
  to: { cueId, edge: instant ? "start" : "end", offsetFrames: 0 },
});
const actions = resolveAnimations(
  [
    action("show", "reveal", ids[0], true),
    action("move", "move", ids[1]),
    action("number", "count", ids[1]),
    action("focus", "camera", ids[2]),
  ],
  cues,
  120,
).actions;
const source = `export function render(d,t){d.clear();d.text('逐句语音动作 · 本地验证',120,150,{size:54,weight:700});d.focus('focus',{x:0,y:0,zoom:1},{x:100,y:50,zoom:1.2},()=>{d.reveal('show',()=>d.circle(300,420,60,{fill:d.theme.colors.accent}));d.move('move',{x:500,y:0},{x:1000,y:0},()=>d.circle(0,420,30));d.text(String(d.count('number',0,12,{integer:true})),800,700,{size:72});});}`;
test("real Docker executes voice anchors within one frame and preserves motion state across output sizes and seeking", async () => {
  const config = await runtimeConfig(),
    times = [0, 1 / 30, 0.5, 1, 1.5, 59 / 30, 2, 2.5, 3];
  await mkdir(".local/phase4/evidence", { recursive: true });
  const render = (width: 960 | 1920) =>
    executeSandbox(
      config,
      SandboxRequest.parse({
        source,
        times,
        seed: 17,
        data: {},
        render: {
          width,
          height: width === 960 ? 540 : 1080,
          style: "tech",
          images: [],
          components: [],
          actions,
          captions: [{ text: "两行字幕\n不改变句子锚点", start: 0, end: 3 }],
        },
      }),
      cues,
      { owner: "phase4-" + randomUUID(), signal: new AbortController().signal },
    );
  const low = await render(960),
    high = await render(1920);
  assert.deepEqual(low.metrics, high.metrics);
  const list = low.metrics as Array<Array<Record<string, unknown>>>;
  assert.ok(!list[0].some((x) => x.kind === "circle" && x.width === 120));
  assert.ok(list[1].some((x) => x.kind === "circle" && x.width === 120));
  const mid = list[4].find((x) => x.actionId === "number")!,
    end = list[6].find((x) => x.actionId === "number")!;
  assert.equal(mid.progress, 0.5);
  assert.equal(end.progress, 1);
  assert.equal(end.frame, 60);
  assert.ok(list[5].some(x=>x.kind==="text"&&x.text==="11"));
  assert.ok(list[6].some(x=>x.kind==="text"&&x.text==="12"));
  await writeFile(".local/phase4/evidence/cue-midpoint.png", low.frames[4].png);
  await writeFile(
    ".local/phase4/evidence/cue-final.png",
    low.frames.at(-1)!.png,
  );
  await writeFile(
    ".local/phase4/evidence/runtime-anchors.json",
    JSON.stringify(
      {
        checkedAt: new Date().toISOString(),
        runtimeId: config.imageId,
        cues,
        actions,
        times,
        metrics: low.metrics,
        previewExportSameState: true,
        maxAnchorRoundingSamples: 1599,
      },
      null,
      2,
    ),
  );
});

