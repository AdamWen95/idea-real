import test from "node:test";
import assert from "node:assert/strict";
import { fixture, brief } from "./helpers/director.js";
import { DirectorService } from "../server/agent/service.js";
import { saveManualNarration } from "../server/agent/manual-narration.js";
test("manual timing correction preserves scene structure and unaffected audio without consuming model attempts", async () => {
  const f = fixture();
  const service = new DirectorService(f.store);
  try {
    const p = f.store.replace(
      {
        ...f.project,
        approved: true,
        scenes: f.project.scenes.map((s) => ({
          ...s,
          audio: { hash: "old", clips: [], duration: 5 },
        })),
      },
      1,
    );
    let r = service.create(p.id, {
      requestId: crypto.randomUUID(),
      revision: 2,
      brief,
      budget: { maxCalls: 0, maxOutputTokens: 4096 },
    });
    r = service.records.save({
      ...r,
      status: "awaiting_user",
      phase: "narration",
      approvedProposalId: crypto.randomUUID(),
      timingRepairs: 2,
    });
    const next = saveManualNarration(service.records, r.id, r.version, {
      scenes: p.scenes.map((s, i) => ({
        sceneId: s.id,
        text: i === 0 ? "人工修订这一句。" : s.narration,
      })),
    });
    assert.equal(next.phase, "visuals");
    assert.equal(next.status, "ready");
    assert.equal(next.stopAfterNarration, true);
    assert.equal(next.timingRepairs, 2);
    assert.equal(service.records.attempts(r.id).length, 0);
    const after = f.store.project(p.id);
    assert.equal(after.scenes[0].audio, undefined);
    assert.deepEqual(after.scenes.slice(1), p.scenes.slice(1));
    assert.throws(
      () =>
        saveManualNarration(service.records, r.id, r.version, { scenes: [] }),
      /状态/,
    );
  } finally {
    await service.stop();
    f.clean();
  }
});
