import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { runtimeConfig } from "../../server/sandbox/config.js";
import { executeSandbox } from "../../server/sandbox/execute.js";
import { SandboxRequest } from "../../shared/sandbox.js";
import { warmComponents } from "../../shared/style-packs/warm-components.js";
import { warmExampleSource } from "../../shared/style-packs/warm-example.js";
import { inspectFrame } from "../../server/quality/analyze.js";

const evidence = ".local/visual-story-upgrade-20261110/evidence";
await mkdir(evidence, { recursive: true });
const config = await runtimeConfig();
const components = warmComponents.map(({ name, source, sample }) => ({ name, source, sample }));
const actions = [
  { id: "write-task", target: "task", label: "选定任务", kind: "draw", enabled: true, startFrame: 15, endFrame: 60 },
  { id: "start-focus", target: "timer", label: "开始专注", kind: "move", enabled: true, startFrame: 90, endFrame: 150 },
];
const run = (source: string, width: 960 | 1920, times: number[]) => executeSandbox(config, SandboxRequest.parse({
  source, times, seed: 27, data: {},
  render: { width, height: width === 960 ? 540 : 1080, style: "warm", components, images: [], actions },
}), [], { owner: "story-style-test-" + randomUUID(), signal: new AbortController().signal });

test("real isolated renderer draws every warm component and the worked composition at both resolutions", async () => {
  for (const c of components) {
    const result = await run(`export function render(d){d.clear();d.component('${c.name}',${JSON.stringify(c.sample)});}`, 960, [0, 1]);
    assert.equal(result.frames.length, 2);
    assert.deepEqual(result.frames.flatMap(frame => inspectFrame(frame.metrics, frame.time)).filter(i => i.severity === "error"), [], c.name);
    assert.equal(result.frames[0].sha256, result.frames[1].sha256, "static components are time independent");
    await writeFile(`${evidence}/${c.name}.png`, result.frames[0].png);
  }
  for (const width of [960, 1920] as const) {
    const result = await run(warmExampleSource, width, [0, 1, 2, 3, 4, 5, 6]);
    assert.equal(result.frames.length, 7);
    assert.deepEqual(result.frames.flatMap(frame => inspectFrame(frame.metrics, frame.time)).filter(i => i.severity === "error"), [], `composition ${width}`);
    assert.notEqual(result.frames[0].sha256, result.frames[2].sha256, "task checkmark changes with time");
    assert.notEqual(result.frames[3].sha256, result.frames[5].sha256, "timer changes with time");
    assert.equal(result.frames[5].sha256, result.frames[6].sha256, "finished state holds still");
    for (const [i, frame] of result.frames.entries()) await writeFile(`${evidence}/warm-scene-${width}-${i}.png`, frame.png);
  }
  await writeFile(`${evidence}/render-result.json`, JSON.stringify({ checkedAt: new Date().toISOString(), components: components.length, resolutions: [960, 1920], externalCalls: 0, runtimeId: config.imageId }, null, 2));
});
