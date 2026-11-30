import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { runtimeConfig } from "../../server/sandbox/config.js";
import { executeSandbox } from "../../server/sandbox/execute.js";
import { SandboxRequest } from "../../shared/sandbox.js";
import { inspectFrame } from "../../server/quality/analyze.js";
test("actual isolated layout metrics detect failures and respect explicit semantics", async () => {
  const config = await runtimeConfig();
  await mkdir(".local/phase5/evidence", { recursive: true });
  const source = `export function render(d,t){d.clear();d.text('画布之外',1850,120);d.text('遮住字幕',300,1000);d.text('重叠文字甲',200,400);d.text('重叠文字乙',210,410);d.text('字号太小',200,600,{size:12});d.clip({x:900,y:300,width:50,height:30},()=>d.text('文字被裁切',900,340));d.text('低对比度',200,700,{color:'#ffffff'});}`;
  const render = (source: string) =>
    executeSandbox(
      config,
      SandboxRequest.parse({ source, times: [0, 1], seed: 17, data: {} }),
      [],
      { owner: "phase5-" + randomUUID(), signal: new AbortController().signal },
    );
  const bad = await render(source),
    issues = inspectFrame(bad.metrics[0] as any[], 0);
  for (const code of [
    "OUT_OF_BOUNDS",
    "CAPTION_OVERLAP",
    "TEXT_OVERLAP",
    "SMALL_TEXT",
    "CLIPPED",
    "LOW_CONTRAST",
  ])
    assert.ok(
      issues.some((i) => i.code === code),
      code,
    );
  const good = await render(
    `export function render(d){d.clear();d.rect(100,250,700,240,{fill:d.theme.colors.panel});d.text('正常图解标签',150,350,{size:48});d.element({id:'mask',role:'decoration',allowClip:true,reason:'背景装饰允许画布边缘裁切'},()=>d.circle(-20,800,50));d.element({id:'intentional',allowOverlap:true,reason:'水印重影属于设计意图'},()=>{d.text('水印',1100,700);d.text('水印',1103,703);});}`,
  );
  assert.equal(
    inspectFrame(good.metrics[0] as any[], 0).filter(
      (i) => i.severity === "error",
    ).length,
    0,
  );
  await writeFile(".local/phase5/evidence/layout-bad.png", bad.frames[0].png);
  await writeFile(".local/phase5/evidence/layout-good.png", good.frames[0].png);
  await writeFile(
    ".local/phase5/evidence/layout-report.json",
    JSON.stringify(
      {
        checkedAt: new Date().toISOString(),
        runtimeId: config.imageId,
        issues,
        good: inspectFrame(good.metrics[0] as any[], 0),
      },
      null,
      2,
    ),
  );
});
test("missing image, stateful frame and endless render fail in the real sandbox", async () => {
  const config = await runtimeConfig(),
    result = [];
  for (const [name, source] of [
    [
      "missing-image",
      `export function render(d){d.image('missing',0,0,100,100)}`,
    ],
    [
      "stateful",
      `let n=0;export function render(d){d.text(String(n++),100,100)}`,
    ],
    ["endless", `export function render(d){while(true){}}`],
  ]) {
    let error = "";
    try {
      await executeSandbox(
        config,
        SandboxRequest.parse({ source, times: [0, 1], seed: 17, data: {} }),
        [],
        {
          owner: "phase5-" + randomUUID(),
          signal: new AbortController().signal,
        },
      );
    } catch (e) {
      error = (e as Error).message;
    }
    assert.ok(error, name);
    result.push({ name, error });
  }
  await writeFile(
    ".local/phase5/evidence/runtime-faults.json",
    JSON.stringify({ checkedAt: new Date().toISOString(), result }, null, 2),
  );
});
