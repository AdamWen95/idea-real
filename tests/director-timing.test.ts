import test from "node:test";
import assert from "node:assert/strict";
import { DirectorService } from "../server/agent/service.js";
import {
  checkSpokenDuration,
  reopenNarration,
  retryNarrationError,
} from "../server/agent/timing.js";
import { fixture, brief } from "./helpers/director.js";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { applyTool } from '../server/agent/operations.js';
function setup() {
  const f = fixture();
  const service = new DirectorService(f.store);
  const p = f.store.replace(
    {
      ...f.project,
      approved: true,
      scenes: f.project.scenes
        .slice(0, 5)
        .map((s) => ({
          ...s,
          narration: "中".repeat(100),
          audio: {
            hash: "old",
            clips: [
              {
                assetId: crypto.randomUUID(),
                text: "中".repeat(100),
                duration: 30,
              },
            ],
            duration: 30,
          },
        })),
    },
    1,
  );
  let r = service.create(p.id, {
    requestId: crypto.randomUUID(),
    revision: 2,
    brief: { ...brief, duration: 90 },
    budget: { maxCalls: 5, maxOutputTokens: 4096 },
  });
  r = service.records.save({
    ...r,
    status: "running",
    phase: "visuals",
    approvedProposalId: crypto.randomUUID(),
  });
  return { ...f, service, p, r };
}
test('measured narration guidance rejects severe undershoot before another speech job',async()=>{const f=setup();try{const r=checkSpokenDuration(f.service.records,f.r,f.p,'measured');assert.throws(()=>applyTool(f.service.records,r,{id:crypto.randomUUID(),type:'function',function:{name:'submit_narration',arguments:JSON.stringify({scenes:f.p.scenes.map(s=>({sceneId:s.id,text:'这是一句过短的测试旁白。'}))})}}),/过短|至少/);assert.deepEqual(f.store.project(f.p.id),f.p);}finally{await f.service.stop();f.clean();}});
test("measured duration triggers bounded revisions without changing voice or deleting old audio", async () => {
  const f = setup();
  try {
    let r = checkSpokenDuration(f.service.records, f.r, f.p, "speech-one");
    assert.equal(r.phase, "narration");
    assert.equal(r.timingRepairs, 1);
    assert.equal(r.status, "running");
    assert.equal(r.narrationGuide!.basis, "measured");
    r = checkSpokenDuration(f.service.records, r, f.p, "speech-two");
    assert.equal(r.timingRepairs, 2);
    r = checkSpokenDuration(f.service.records, r, f.p, "speech-three");
    assert.equal(r.status, "awaiting_user");
    assert.equal(r.timingRepairs, 2);
    assert.deepEqual(f.store.project(f.p.id), f.p);
    assert.equal(
      retryNarrationError(f.service.records, r, "NARRATION_ESTIMATE").status,
      "awaiting_user",
    );
  } finally {
    await f.service.stop();
    f.clean();
  }
});
test("explicit duration repair preserves a recoverable project snapshot and all attempt history", async () => {
  const f = setup();
  try {
    const paused = f.service.records.save({ ...f.r, status: "paused" });
    f.service.records.attempt({
      id: crypto.randomUUID(),
      runId: paused.id,
      role: "director",
      model: "fixture",
      requestHash: "preserve",
      status: "completed",
      createdAt: new Date().toISOString(),
      cost: null,
      currency: "USD",
    });
    const next = reopenNarration(
      f.service.records,
      paused.id,
      paused.version,
      90,
    );
    assert.equal(next.phase, "narration");
    assert.equal(next.status, "ready");
    assert.equal(next.timingRepairs, 0);
    assert.equal(f.service.records.attempts(next.id).length, 1);
    const folder = join(f.store.root, "revisions", f.p.id);
    assert.ok(existsSync(folder));
    assert.equal(readdirSync(folder).length, 1);
    assert.deepEqual(f.store.project(f.p.id), f.p);
    assert.throws(
      () => reopenNarration(f.service.records, paused.id, paused.version, 90),
      /状态/,
    );
  } finally {
    await f.service.stop();
    f.clean();
  }
});
