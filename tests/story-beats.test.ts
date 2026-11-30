import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { SceneSchema } from "../shared/schema.js";
import { StoryBeats, bindStoryBeats } from "../shared/storyboard.js";
import { assertBeatActions, assertBeatNarration } from "../server/visuals/story-beats.js";
import { DirectorService } from "../server/agent/service.js";
import { applyTool } from "../server/agent/operations.js";
import { directorContext } from "../server/agent/context.js";
import { VisualRepository } from "../server/visuals/repository.js";
import { localCues, sceneHash } from "../server/visuals/fingerprint.js";
import { fixture, brief, tool } from "./helpers/director.js";
import type { ToolCall } from "../shared/director.js";
import type { AnimationActionValue } from "../shared/animation.js";
import { buildApp } from "../server/app.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const beats = StoryBeats.parse([
  { id: "task", object: "任务本", action: "在选定的任务旁画勾", narrationAnchor: "先选一件事", camera: "fixed", text: "写提纲" },
  { id: "timer", object: "计时器", action: "指针转动，开始专注", narrationAnchor: "留出专注时间", camera: "focus", text: "专注" },
]);
const narration = "先选一件事。接着留出专注时间。";
const call = (name: string, args: unknown) => tool(name, args).choices[0].message.tool_calls[0] as ToolCall;

test("story plans preserve legacy JSON and hashes; reject malformed or duplicate actions", () => {
  const old = SceneSchema.parse({ id: randomUUID(), kind: "points", title: "保留旧片" });
  assert.equal("beats" in old, false);
  assert.equal(sceneHash(old), sceneHash(SceneSchema.parse(old)));
  assert.throws(() => StoryBeats.parse([beats[0], beats[0]]), /重复/);
  assert.throws(() => StoryBeats.parse([{ ...beats[0], narrationAnchor: "" }]));
  assert.throws(() => StoryBeats.parse(Array.from({ length: 9 }, (_, i) => ({ ...beats[0], id: `beat-${i}` }))));
});

test("anchors require a unique phrase within one sentence and preserve narration order", () => {
  const scene = SceneSchema.parse({ id: randomUUID(), kind: "flow", title: "专注", beats });
  assert.doesNotThrow(() => assertBeatNarration(scene, narration));
  for (const text of ["先选一件事。", "先选一件事，先选一件事。留出专注时间。", "留出专注时间。先选一件事。"])
    assert.throws(() => assertBeatNarration(scene, text));
  assert.equal(bindStoryBeats(beats, [{ id: "one", text: "先选一件事，先选一件事。" }])[0].status, "ambiguous");
  assert.equal(bindStoryBeats([{ ...beats[0], narrationAnchor: "一件事。接着" }], [{ id: "one", text: "先选一件事。" }, { id: "two", text: "接着留出专注时间。" }])[0].status, "missing");
});

test("manual drafts can be corrected but approval rejects unresolved narration anchors without consuming calls", async () => {
  const root = mkdtempSync(join(tmpdir(), "ideareel-beat-approval-"));
  const ctx = await buildApp(root);
  try {
    const project = ctx.store.create({ title: "人工动作验收", scenes: [{ id: randomUUID(), kind: "flow", title: "专注", beats, narration: "需要修改的旁白。" }] });
    const response = await ctx.app.inject({ method: "POST", url: `/api/projects/${project.id}/approve`, headers: { host: "127.0.0.1:4327", "x-ideareel-token": ctx.token }, payload: { revision: project.revision } });
    assert.equal(response.statusCode, 400);
    assert.equal(response.json().code, "STORY_ANCHOR_INVALID");
    assert.equal(ctx.store.project(project.id).approved, false);
    assert.equal(ctx.store.calls(project.id).length, 0);
  } finally { await ctx.app.close(); rmSync(root, { recursive: true, force: true }); }
});

test("director persists approved beats, rejects wrong narration atomically, and exposes measured sentence bindings", async () => {
  const f = fixture(), director = new DirectorService(f.store);
  try {
    let run = director.create(f.project.id, { requestId: randomUUID(), revision: f.project.revision, brief, budget: { maxCalls: 0 } });
    run = director.records.save(applyTool(director.records, run, call("propose_storyboard", {
      summary: "用任务本和计时器解释专注", scenes: [{ kind: "flow", title: "开始专注", beats }],
    })).run);
    assert.deepEqual(run.proposal!.scenes[0].beats, beats);
    run = director.approve(run.id, run.version, run.proposal!.id);
    const before = f.store.project(f.project.id), sceneId = before.scenes[0].id;
    assert.throws(() => applyTool(director.records, run, call("submit_narration", { scenes: [{ sceneId, text: "没有对应短语。" }] })), /唯一出现/);
    assert.deepEqual(f.store.project(f.project.id), before);
    run = applyTool(director.records, run, call("submit_narration", { scenes: [{ sceneId, text: narration }] })).run;
    let project = f.store.project(f.project.id);
    project = f.store.replace({ ...project, scenes: project.scenes.map(s => ({ ...s, audio: {
      hash: "synthetic", duration: 4, clips: ["先选一件事。", "接着留出专注时间。"].map(text => ({ text, duration: 2, samples: 96000, assetId: randomUUID() })),
    } })) }, project.revision);
    const context = directorContext(director.records, run, project);
    const binding = context.visuals!.scenes[0].storyBeats;
    assert.deepEqual(binding.map(b => [b.status, b.start, b.end, b.timing]), [["bound", 0, 2, "sentence"], ["bound", 2, 4, "sentence"]]);
    const cues = localCues(project, sceneId);
    const actions: AnimationActionValue[] = beats.map((beat, i) => ({ id: beat.id, target: beat.id, label: beat.action, kind: i ? "camera" : "draw", enabled: true, from: { cueId: cues[i].id, edge: "start", offsetFrames: 0 }, to: { cueId: cues[i].id, edge: "end", offsetFrames: 0 } }));
    assert.doesNotThrow(() => assertBeatActions(project.scenes[0], cues, actions));
    assert.throws(() => assertBeatActions(project.scenes[0], cues, actions.slice(0, 1)), /对应动画/);
    assert.throws(() => assertBeatActions(project.scenes[0], cues, actions.map(a => ({ ...a, kind: "draw" }))), /镜头动画/);
    const repo = new VisualRepository(f.store), visual = repo.project(project.id);
    assert.throws(() => repo.draft(project.id, { sceneId, headVersion: visual.scenes[0].head.version, filmKitId: visual.kit.id, source: "export function render(d){d.clear();}", components: [], assetIds: [], actions: [] }), /对应动画/);
    const oldAudio = project.scenes[0].audio;
    const { id, revision, approved, createdAt, updatedAt, example, ...input } = project;
    const updated = f.store.update(id, revision, { ...input, scenes: input.scenes.map(s => ({ ...s, beats: beats.map(b => ({ ...b, action: b.action + "，保持完成状态" })) })) });
    assert.deepEqual(updated.scenes[0].audio, oldAudio);
    assert.equal(updated.approved, false);
    assert.notEqual(sceneHash(updated.scenes[0]), sceneHash(project.scenes[0]));
  } finally { await director.stop(); f.clean(); }
});
