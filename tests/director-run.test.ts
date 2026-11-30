import test from "node:test";
import assert from "node:assert/strict";
import { DirectorService } from "../server/agent/service.js";
import { fixture, brief, tool } from "./helpers/director.js";
test("zero budget is persisted and cannot dispatch; duplicate creation returns same run", async () => {
  const f = fixture();
  let calls = 0;
  const service = new DirectorService(f.store, {
    request: async () => {
      calls++;
      return { data: tool("request_user", { message: "停止" }) };
    },
    key: async () => "",
  });
  try {
    const input = {
      requestId: crypto.randomUUID(),
      revision: f.project.revision,
      brief,
      budget: { maxCalls: 0, maxOutputTokens: 1024 },
    };
    const r = service.create(f.project.id, input);
    assert.equal(service.create(f.project.id, input).id, r.id);
    await service.start(r.id, r.version);
    await service.idle();
    assert.equal(calls, 0);
    assert.equal(service.records.get(r.id).status, "budget_exhausted");
  } finally {
    await service.stop();
    f.clean();
  }
});
test("proposal cannot mutate project or authorize narration until exact user approval", async () => {
  const f = fixture();
  let calls = 0;
  const service = new DirectorService(f.store, {
    request: async () => {
      calls++;
      return {
        data: tool("propose_storyboard", {
          summary: "先解释缓存再比较",
          scenes: [
            {
              kind: "title",
              title: "缓存",
              goal: "建立概念",
              items: [],
              sources: [],
              durationHint: 20,
            },
          ],
        }),
      };
    },
    key: async () => "",
  });
  try {
    const r = service.create(f.project.id, {
      requestId: crypto.randomUUID(),
      revision: 1,
      brief,
      budget: { maxCalls: 2, maxOutputTokens: 2048 },
    });
    await service.start(r.id, r.version);
    await service.idle();
    const pending = service.records.get(r.id);
    assert.equal(pending.status, "awaiting_approval");
    assert.equal(calls, 1);
    assert.equal(f.store.project(f.project.id).revision, 1);
    assert.throws(
      () => service.approve(r.id, pending.version, crypto.randomUUID()),
      /提案/,
    );
    const approved = service.approve(
      r.id,
      pending.version,
      pending.proposal!.id,
    );
    assert.equal(f.store.project(f.project.id).approved, true);
    assert.equal(approved.phase, "narration");
    assert.equal(approved.approvedProposalId, pending.proposal!.id);
    assert.throws(() =>
      service.approve(r.id, pending.version, pending.proposal!.id),
    );
  } finally {
    await service.stop();
    f.clean();
  }
});
test("late result after manual edit cannot overwrite project", async () => {
  const f = fixture();
  const service = new DirectorService(f.store, {
    request: async () => {
      f.store.replace({ ...f.project, title: "用户新版本" }, 1);
      return { data: tool("request_user", { message: "迟到" }) };
    },
    key: async () => "",
  });
  try {
    const r = service.create(f.project.id, {
      requestId: crypto.randomUUID(),
      revision: 1,
      brief,
      budget: { maxCalls: 1, maxOutputTokens: 1024 },
    });
    await service.start(r.id, r.version);
    await service.idle();
    assert.equal(service.records.get(r.id).status, "stale");
    assert.equal(f.store.project(f.project.id).title, "用户新版本");
    assert.equal(service.records.attempts(r.id).length, 1);
  } finally {
    await service.stop();
    f.clean();
  }
});
