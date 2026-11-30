import test from "node:test";
import assert from "node:assert/strict";
import { DirectorService } from "../server/agent/service.js";
import { applyTool } from "../server/agent/operations.js";
import { fixture, brief, tool } from "./helpers/director.js";
import type { ToolCall } from "../shared/director.js";
const call = (name: string, args: unknown) =>
  tool(name, args).choices[0].message.tool_calls[0] as ToolCall;
const create = (s: DirectorService, id: string, revision = 1) =>
  s.create(id, {
    requestId: crypto.randomUUID(),
    revision,
    brief,
    budget: { maxCalls: 1, maxOutputTokens: 2048 },
  });
test("oversized narration is rejected before committing, so the director can shorten it", async () => {
  const f = fixture();
  const service = new DirectorService(f.store);
  try {
    let r = create(service, f.project.id);
    const proposed = applyTool(
      service.records,
      r,
      call("propose_storyboard", {
        summary: "缓存",
        scenes: [
          {
            kind: "title",
            title: "缓存",
            items: [],
            sources: [],
            durationHint: 30,
          },
        ],
      }),
    );
    r = service.records.save(proposed.run);
    r = service.approve(r.id, r.version, r.proposal!.id);
    const before = f.store.project(f.project.id);
    assert.throws(
      () =>
        applyTool(
          service.records,
          r,
          call("submit_narration", {
            scenes: [{ sceneId: before.scenes[0].id, text: "甲".repeat(5000) }],
          }),
        ),
      /1000/,
    );
    assert.throws(()=>applyTool(service.records,r,call('submit_narration',{scenes:[{sceneId:before.scenes[0].id,text:'甲。'.repeat(161)}]})),/160/);
    assert.deepEqual(f.store.project(f.project.id), before);
    assert.equal(service.records.get(r.id).phase, "narration");
  } finally {
    await service.stop();
    f.clean();
  }
});
test("single-page revision keeps other narration and trusted audio; cross-page narration write is rejected", async () => {
  const f = fixture();
  const service = new DirectorService(f.store);
  try {
    const p = f.store.replace(
      {
        ...f.project,
        approved: true,
        scenes: f.project.scenes.map((s) => ({
          ...s,
          audio: { hash: "preserve", clips: [], duration: 1 },
        })),
      },
      1,
    );
    let r = create(service, p.id, 2);
    r = service.records.save({
      ...r,
      phase: "visuals",
      approvedProposalId: crypto.randomUUID(),
    });
    r = service.records.save(
      applyTool(
        service.records,
        r,
        call("propose_revision", {
          sceneId: p.scenes[0].id,
          summary: "只改第一页",
          scene: {
            kind: "title",
            title: "新开场",
            items: [],
            sources: [],
            durationHint: 15,
          },
        }),
      ).run,
    );
    r = service.approve(r.id, r.version, r.proposal!.id);
    assert.deepEqual(r.narrationSceneIds, [p.scenes[0].id]);
    assert.throws(
      () =>
        applyTool(
          service.records,
          r,
          call("submit_narration", {
            scenes: p.scenes.map((s) => ({
              sceneId: s.id,
              text: "不允许批量改写",
            })),
          }),
        ),
      /范围/,
    );
    const done = applyTool(
      service.records,
      r,
      call("submit_narration", {
        scenes: [{ sceneId: p.scenes[0].id, text: "这一句只改第一页。" }],
      }),
    );
    assert.equal(done.run.phase, "visuals");
    const updated = f.store.project(p.id);
    assert.equal(updated.scenes[0].audio, undefined);
    assert.equal(updated.scenes[0].narration, "这一句只改第一页。");
    assert.deepEqual(updated.scenes.slice(1), p.scenes.slice(1));
  } finally {
    await service.stop();
    f.clean();
  }
});
