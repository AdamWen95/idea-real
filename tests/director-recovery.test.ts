import test from "node:test";
import assert from "node:assert/strict";
import { DirectorService } from "../server/agent/service.js";
import { fixture, brief, tool } from "./helpers/director.js";
const input = () => ({
  requestId: crypto.randomUUID(),
  revision: 1,
  brief,
  budget: { maxCalls: 4, maxOutputTokens: 2048 },
});
test("cancelled in-flight request remains terminal on restart even when a new project run exists", async () => {
  const f = fixture();
  const service = new DirectorService(f.store);
  try {
    const r = service.create(f.project.id, input());
    service.records.save({ ...r, status: "cancelled" });
    service.records.attempt({
      id: crypto.randomUUID(),
      runId: r.id,
      role: "director",
      model: "fixture",
      requestHash: "fixture",
      status: "started",
      cost: null,
      currency: "USD",
      createdAt: new Date().toISOString(),
    });
    const fresh = service.create(f.project.id, input());
    assert.doesNotThrow(() => service.records.recover());
    assert.equal(service.records.get(r.id).status, "cancelled");
    assert.equal(service.records.attempts(r.id)[0].status, "uncertain");
    assert.equal(service.records.get(fresh.id).status, "ready");
  } finally {
    await service.stop();
    f.clean();
  }
});
test("a revised proposal needs a new approval, and stale proposal ID cannot authorize production", async () => {
  const f = fixture();
  let calls = 0;
  const service = new DirectorService(f.store, {
    key: async () => "",
    request: async () => ({
      data: tool("propose_storyboard", {
        summary: `提案${++calls}`,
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
    }),
  });
  try {
    const r = service.create(f.project.id, input());
    await service.start(r.id, r.version);
    await service.idle();
    const first = service.records.get(r.id);
    const revised = service.revise(
      r.id,
      first.version,
      first.proposal!.id,
      "减少术语",
    );
    assert.throws(
      () => service.approve(r.id, revised.version, first.proposal!.id),
      /提案/,
    );
    await service.start(r.id, revised.version);
    await service.idle();
    const second = service.records.get(r.id);
    assert.notEqual(first.proposal!.id, second.proposal!.id);
    assert.equal(second.status, "awaiting_approval");
    assert.equal(f.store.project(f.project.id).revision, 1);
    assert.equal(calls, 2);
  } finally {
    await service.stop();
    f.clean();
  }
});
test("a successful response whose pending message cannot be persisted is not silently resubmitted", async () => {
  const f = fixture();
  let calls = 0;
  const service = new DirectorService(f.store, {
    key: async () => "",
    request: async () => {
      calls++;
      return {
        data: tool("propose_storyboard", {
          summary: "已收费响应",
          scenes: [
            {
              kind: "title",
              title: "缓存",
              items: [],
              sources: [],
              durationHint: 20,
            },
          ],
        }),
      };
    },
  });
  try {
    const r = service.create(f.project.id, input());
    const original = service.records.save.bind(service.records);
    let fail = true;
    service.records.save = (run) => {
      if (run.pending && fail) {
        fail = false;
        throw Error("simulated response persistence failure");
      }
      return original(run);
    };
    await service.start(r.id, r.version);
    await service.idle();
    assert.equal(calls, 1);
    assert.equal(service.records.get(r.id).pending, undefined);
    assert.notEqual(service.records.attempts(r.id)[0].status, "completed");
    service.records.recover();
    await assert.rejects(
      service.start(r.id, service.records.get(r.id).version),
      /核对/,
    );
    assert.equal(calls, 1);
  } finally {
    await service.stop();
    f.clean();
  }
});
