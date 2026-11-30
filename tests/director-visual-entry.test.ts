import test from "node:test";
import assert from "node:assert/strict";
import { fixture, brief } from "./helpers/director.js";
import { DirectorService } from "../server/agent/service.js";
import { applyTool } from "../server/agent/operations.js";
import { VisualRepository } from "../server/visuals/repository.js";
import { visualContext } from "../server/agent/visual-tools.js";
test("visual-only creation needs confirmed narration and limits writes to selected scene", () => {
  const f = fixture();
  try {
    const service = new DirectorService(f.store);
    const input = {
      requestId: crypto.randomUUID(),
      revision: f.project.revision,
      brief,
      budget: { maxCalls: 0, maxOutputTokens: 4096 },
      fromApproved: true,
      visualSceneIds: [f.project.scenes[0].id],
    };
    assert.throws(() => service.create(f.project.id, input), /确认|配音/);
    const p = f.store.replace(
      {
        ...f.project,
        approved: true,
        scenes: f.project.scenes.map((s) => ({
          ...s,
          audio: { hash: "fixture", duration: 10, clips: [] },
        })),
      },
      f.project.revision,
    );
    const r = service.create(p.id, { ...input, revision: p.revision });
    assert.equal(r.phase, "visuals");
    assert.equal(r.approvedProposalId, r.proposal?.id);
    const context = visualContext(service.records, r);
    assert.equal(context.scenes[0].acceptedKind, "preset");
    assert.deepEqual(context.requiresAuthoring, [p.scenes[0].id]);
    assert.equal(context.scenes[1].durationSeconds, 10.4);
    assert.ok(
      context.scenes[1].recommendedSampleTimes.every((t) => t >= 0 && t < 10.4),
    );
    const visuals = new VisualRepository(f.store).project(p.id);
    assert.equal(
      context.scenes[0].draftProgram?.source,
      visuals.scenes[0].draft.source,
    );
    assert.deepEqual(
      context.scenes[0].draftProgram?.data,
      visuals.scenes[0].draft.data,
    );
    assert.equal(context.scenes[1].draftProgram, undefined);
    assert.throws(
      () =>
        applyTool(service.records, r, {
          id: "call",
          type: "function",
          function: {
            name: "submit_scene",
            arguments: JSON.stringify({
              sceneId: p.scenes[1].id,
              headVersion: visuals.scenes[1].head.version,
              filmKitId: visuals.kit.id,
              components: [],
              assetIds: [],
              data: {},
              source: "export function render(d){d.clear()}",
            }),
          },
        }),
      /本次|范围/,
    );
  } finally {
    f.clean();
  }
});
test("a stale visual draft cannot replace a newer draft", () => {
  const f = fixture();
  try {
    const repo = new VisualRepository(f.store),
      v = repo.project(f.project.id);
    const input = {
      sceneId: f.project.scenes[0].id,
      headVersion: v.scenes[0].head.version,
      filmKitId: v.kit.id,
      components: [],
      assetIds: [],
      data: {},
      source: "export function render(d){d.clear()}",
    };
    const first = repo.draft(f.project.id, input);
    assert.throws(() => repo.draft(f.project.id, input), /草稿已变化/);
    assert.equal(repo.project(f.project.id).scenes[0].draft.id, first.id);
  } finally {
    f.clean();
  }
});

test("visual-only director accepts completed cloud speech without authorizing new speech calls", () => {
  const f = fixture();
  try {
    const service = new DirectorService(f.store),
      p = f.store.replace(
        {
          ...f.project,
          approved: true,
          speech: { mode: "cloud", voice: "", rate: 0 },
          scenes: f.project.scenes.map((s) => ({
            ...s,
            audio: { hash: "cloud-fixture", duration: 1, clips: [] },
          })),
        },
        f.project.revision,
      );
    const input = {
      requestId: crypto.randomUUID(),
      revision: p.revision,
      brief,
      budget: { maxCalls: 0 },
      fromApproved: true,
      visualSceneIds: [p.scenes[0].id],
    };
    assert.equal(service.create(p.id, input).phase, "visuals");
    assert.equal(f.store.calls(p.id).length, 0);
    assert.throws(
      () =>
        service.create(p.id, {
          ...input,
          requestId: crypto.randomUUID(),
          fromApproved: false,
          visualSceneIds: undefined,
        }),
      /AI 导演整片入口/,
    );
  } finally {
    f.clean();
  }
});
