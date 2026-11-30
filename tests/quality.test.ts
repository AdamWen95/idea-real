import test from "node:test";
import assert from "node:assert/strict";
import { inspectCode } from "../server/quality/code.js";
import { inspectFrame, samplePlan } from "../server/quality/analyze.js";
import { contentGuard } from "../server/quality/guard.js";
import { createSDK } from "../sandbox/runtime/sdk.mjs";
import { fakeCanvas } from "./helpers/canvas.js";
import { visionFrames } from '../server/quality/sampling.js';
test('plain JavaScript helpers need no TypeScript annotations but SDK argument types remain checked',async()=>{assert.equal((await inspectCode("export function render(d){function label(x,y,text){d.text(text,x,y,{size:40});}label(120,200,'测试');}",[],[])).length,0);assert.ok((await inspectCode("export function render(d){function label(x,y,text){d.text(text,x,y,{weight:'bold'});}label(120,200,'测试');}",[],[])).some(i=>i.code==='CODE_TYPE'));});
const text = (extra = {}) => ({
  kind: "text",
  x: 120,
  y: 300,
  width: 200,
  height: 40,
  fontSize: 40,
  opacity: 1,
  text: "保留内容",
  color: "#111111",
  background: "#ffffff",
  ...extra,
});
test('identical frames are sent once and distinct frames remain bounded',()=>{
  const frames=Array.from({length:40},(_,time)=>({time,runId:'r',artifactId:String(time),metrics:[]}));
  assert.equal(visionFrames(frames,()=> 'same').length,1);
  assert.equal(visionFrames(frames,f=>f.artifactId).length,6);
});
test("quality detects invalid API, types and resources without executing source", async () => {
  assert.equal(
    (
      await inspectCode(
        "export function render(d,t,v){d.clear();d.text('好',120,200,{size:40});}",
        [],
        [],
      )
    ).length,
    0,
  );
  for (const source of [
    "export function render(d){d.noSuchAPI();}",
    "export function render(d){d.text('好',0,0,{weight:'bold'});}",
    "import x from 'https://bad'; export function render(d){}",
    "export function render(d){fetch('https://bad');}",
    "export function render(d){d.image('missing',0,0,10,10);}",
  ])
    assert.ok(
      (await inspectCode(source, [], [])).some((i) => i.severity === "error"),
      source,
    );
});
test("code cannot hide diagnostics in comments or inject type imports", async () => {
  assert.ok(
    (
      await inspectCode(
        "// @ts-nocheck\nexport function render(d){d.unknownAPI();}",
        [],
        [],
      )
    ).length,
  );
  assert.equal(
    (
      await inspectCode(
        '/// <reference path="C:/private.d.ts"/>\nexport function render(d){d.clear();}',
        [],
        [],
      )
    ).length,
    0,
  );
});
test("semantic metadata is scoped and requires reasons; transformed font metrics reflect actual size", () => {
  const sdk = createSDK(fakeCanvas(), 17);
  sdk.begin();
  assert.throws(() =>
    sdk.api.element({ id: "hidden", role: "decoration" }, () => {}),
  );
  sdk.api.element({ id: "normal" }, () =>
    sdk.api.group({ scale: 0.5 }, () =>
      sdk.api.text("字", 200, 300, { size: 40 }),
    ),
  );
  sdk.api.text("下一项", 300, 400, { size: 40 });
  assert.equal(sdk.metrics()[0].effectiveFontSize, 20);
  assert.equal(sdk.metrics()[0].elementId, "normal");
  assert.notEqual(sdk.metrics()[1].elementId, "normal");
});
test('contrast on non-rectangular paint is uncertain instead of a false repair request',()=>{
  const sdk=createSDK(fakeCanvas(),17);sdk.begin();sdk.api.circle(500,500,100,{fill:'#2c78a5'});sdk.api.text('73',480,520,{size:40,color:'#ffffff'});
  const issues=inspectFrame(sdk.metrics(),0);
  assert.ok(!issues.some(i=>i.code==='LOW_CONTRAST'));
  assert.ok(issues.some(i=>i.code==='CONTRAST_UNCERTAIN'));
});
test("repair cannot pass by hiding original words or adding overlap exemptions", () => {
  const before = {
    content: ["保留内容"],
    frames: [{ metrics: [text({ elementId: "keep" })] }],
  } as any;
  const hidden = {
    frames: [{ metrics: [text({ opacity: 0, elementId: "keep" })] }],
  } as any;
  assert.equal(contentGuard(before, hidden)[0].code, "CONTENT_REMOVED");
  const exempt = {
    frames: [{ metrics: [text({ elementId: "keep", allowOverlap: true })] }],
  } as any;
  assert.ok(
    contentGuard(before, exempt).some((i) => i.code === "CONTENT_EXEMPTION"),
  );
  assert.equal(
    contentGuard(before, {
      frames: [{ metrics: [text({ elementId: "keep" })] }],
    } as any).length,
    0,
  );
});
test("layout reports bounds, caption, overlap, font and contrast with exact elements", () => {
  const issues = inspectFrame(
    [
      text({ x: 1900 }),
      text({ y: 960 }),
      text({ fontSize: 12 }),
      text({ color: "#ffffff" }),
    ],
    2,
  );
  for (const code of [
    "OUT_OF_BOUNDS",
    "CAPTION_OVERLAP",
    "SMALL_TEXT",
    "LOW_CONTRAST",
    "TEXT_OVERLAP",
  ])
    assert.ok(
      issues.some((i) => i.code === code),
      code,
    );
  assert.ok(issues.every((i) => i.time === 2 && i.element !== undefined));
});
test("intentional decorations, clipped masks and label backgrounds are not overlap errors", () => {
  const issues = inspectFrame(
    [
      { kind: "rect", x: 100, y: 250, width: 300, height: 150, opacity: 1 },
      text(),
      text({ x: -20, role: "decoration" }),
      text({ y: 500, clipped: true, allowClip: true }),
    ],
    1,
  );
  assert.equal(issues.filter((i) => i.severity === "error").length, 0);
});
test("sampling includes cue and action boundaries and reports bounded coverage", () => {
  const p = samplePlan(
    30,
    [{ startSample: 48000, endSample: 96000, sceneStartSample: 0 } as any],
    [{ enabled: true, startFrame: 30, endFrame: 60 } as any],
  );
  for (const t of [0, 1, 2, 29.966666666666665])
    assert.ok(p.times.some((x) => Math.abs(x - t) < 1e-6));
  const many = samplePlan(
    300,
    Array.from(
      { length: 160 },
      (_, i) =>
        ({
          startSample: i * 48000,
          endSample: (i + 1) * 48000,
          sceneStartSample: 0,
        }) as any,
    ),
    [],
  );
  assert.ok(many.times.length <= 64 && many.omitted > 0);
});
