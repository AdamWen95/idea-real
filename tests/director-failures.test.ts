import test from "node:test";
import assert from "node:assert/strict";
import { DirectorService } from "../server/agent/service.js";
import { UncertainError } from "../server/errors.js";
import { fixture, brief, tool } from "./helpers/director.js";
import type { DirectorRun, ToolCall } from "../shared/director.js";
const input = (maxCalls = 3) => ({
  requestId: crypto.randomUUID(),
  revision: 1,
  brief,
  budget: { maxCalls, maxOutputTokens: 2048 },
});
const storyboard = {
  summary: "讲解流程",
  scenes: [
    {
      kind: "title",
      title: "理解缓存",
      items: [],
      sources: [],
      durationHint: 20,
    },
  ],
};
test("approval cannot be bypassed by a tool, legacy approval flag, or arbitrary shell tool", async () => {
  for (const name of ["submit_narration", "submit_scene", "exec"]) {
    const f = fixture();
    f.store.replace({ ...f.project, approved: true }, 1);
    const service = new DirectorService(f.store, {
      key: async () => "",
      request: async () => ({ data: tool(name, {}) }),
    });
    try {
      const r = service.create(f.project.id, { ...input(), revision: 2 });
      await service.start(r.id, r.version);
      await service.idle();
      assert.equal(service.records.get(r.id).status, "awaiting_user");
      assert.equal(f.store.project(f.project.id).revision, 2);
      assert.equal(service.records.attempts(r.id).length, 1);
    } finally {
      await service.stop();
      f.clean();
    }
  }
});
test("selected material and citation ownership is enforced even if model asks for other assets", async () => {
  const f = fixture();
  const service = new DirectorService(f.store, {
    key: async () => "",
    request: async () => ({
      data: tool("read_material", { assetId: crypto.randomUUID() }),
    }),
  });
  try {
    const r = service.create(f.project.id, input());
    await service.start(r.id, r.version);
    await service.idle();
    assert.equal(service.records.get(r.id).status, "awaiting_user");
    assert.match(service.records.get(r.id).message, /未选中/);
    assert.throws(
      () =>
        service.create(f.project.id, {
          ...input(),
          brief: { ...brief, assetIds: [crypto.randomUUID()] },
        }),
      /素材/,
    );
  } finally {
    await service.stop();
    f.clean();
  }
});
test("pause discards late successful model actions, concurrent start is rejected and budget is retained", async () => {
  const f = fixture();
  let release!: (value: { data: unknown }) => void;
  let sent!: () => void;
  const started = new Promise<void>((r) => (sent = r));
  const service = new DirectorService(f.store, {
    key: async () => "",
    request: async () => {
      sent();
      return new Promise((r) => (release = r));
    },
  });
  try {
    const r = service.create(f.project.id, input(1));
    await service.start(r.id, r.version);
    await started;
    await assert.rejects(
      service.start(r.id, service.records.get(r.id).version),
      /正在/,
    );
    service.pause(r.id, service.records.get(r.id).version);
    release({ data: tool("propose_storyboard", storyboard) });
    await service.idle();
    assert.equal(service.records.get(r.id).status, "paused");
    assert.equal(service.records.get(r.id).proposal, undefined);
    assert.equal(service.records.attempts(r.id)[0].status, "completed");
    await service.start(r.id, service.records.get(r.id).version);
    await service.idle();
    assert.equal(service.records.get(r.id).status, "budget_exhausted");
  } finally {
    await service.stop();
    f.clean();
  }
});
test("uncertain transport never auto retries; explicit acknowledgement does not reset attempts", async () => {
  const f = fixture();
  let calls = 0;
  const service = new DirectorService(f.store, {
    key: async () => "",
    request: async () => {
      calls++;
      throw new UncertainError();
    },
  });
  try {
    const r = service.create(f.project.id, input(2));
    await service.start(r.id, r.version);
    await service.idle();
    assert.equal(calls, 1);
    assert.equal(service.records.get(r.id).status, "uncertain");
    await assert.rejects(
      service.start(r.id, service.records.get(r.id).version),
      /核对/,
    );
    service.records.recover();
    assert.equal(calls, 1);
    await service.start(r.id, service.records.get(r.id).version, {
      acknowledgeUncertain: true,
    });
    await service.idle();
    const attempts = service.records.attempts(r.id);
    assert.equal(attempts.length, 2);
    assert.ok(attempts[0].acknowledgedAt);
    assert.equal(attempts[0].status, "uncertain");
  } finally {
    await service.stop();
    f.clean();
  }
});
test("startup preserves pending successful response without resubmitting it", async () => {
  const f = fixture();
  let calls = 0;
  const service = new DirectorService(f.store, {
    key: async () => "",
    request: async () => {
      calls++;
      throw Error("must not send");
    },
  });
  try {
    let r = service.create(f.project.id, input(0));
    const response = tool("propose_storyboard", storyboard).choices[0].message;
    r = service.records.save({
      ...r,
      status: "running",
      pending: response.tool_calls[0] as ToolCall,
      messages: [...r.messages, response as DirectorRun["messages"][number]],
    });
    service.records.recover();
    assert.equal(service.records.get(r.id).status, "paused");
    await service.start(r.id, service.records.get(r.id).version);
    await service.idle();
    assert.equal(calls, 0);
    assert.equal(service.records.get(r.id).status, "awaiting_approval");
    assert.equal(
      service.records
        .history(r.id)
        .filter((e) => e.kind === "propose_storyboard").length,
      1,
    );
  } finally {
    await service.stop();
    f.clean();
  }
});
test("crashed in-flight attempts become uncertain and are not refunded", async () => {
  const f = fixture();
  const service = new DirectorService(f.store);
  try {
    const r = service.create(f.project.id, input());
    service.records.save({ ...r, status: "running" });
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
    service.records.recover();
    assert.equal(service.records.get(r.id).status, "uncertain");
    assert.equal(service.records.attempts(r.id)[0].status, "uncertain");
    await assert.rejects(
      service.start(r.id, service.records.get(r.id).version),
      /核对/,
    );
  } finally {
    await service.stop();
    f.clean();
  }
});
test("changed proposal or concurrent user edit invalidates approval; no partial project write", async () => {
  const f = fixture();
  const service = new DirectorService(f.store, {
    key: async () => "",
    request: async () => ({ data: tool("propose_storyboard", storyboard) }),
  });
  try {
    const r = service.create(f.project.id, input());
    await service.start(r.id, r.version);
    await service.idle();
    const proposal = service.records.get(r.id);
    f.store.replace({ ...f.project, title: "用户编辑" }, 1);
    assert.throws(
      () => service.approve(r.id, proposal.version, proposal.proposal!.id),
      /版本/,
    );
    assert.equal(service.records.get(r.id).status, "awaiting_approval");
    assert.equal(f.store.project(f.project.id).title, "用户编辑");
  } finally {
    await service.stop();
    f.clean();
  }
});
test("disk write failure during tool application rolls project and tool result back together", async () => {
  const f = fixture();
  let count = 0;
  const service = new DirectorService(f.store, {
    key: async () => "",
    request: async () => {
      count++;
      if (count === 1) return { data: tool("propose_storyboard", storyboard) };
      return {
        data: tool("submit_narration", {
          scenes: f.store
            .project(f.project.id)
            .scenes.map((s) => ({ sceneId: s.id, text: "新的旁白" })),
        }),
      };
    },
  });
  try {
    const r = service.create(f.project.id, input());
    await service.start(r.id, r.version);
    await service.idle();
    const p = service.records.get(r.id);
    const approved = service.approve(r.id, p.version, p.proposal!.id);
    f.store.db.exec(
      "CREATE TRIGGER fail_tool BEFORE INSERT ON director_events WHEN json_extract(NEW.body,'$.kind')='submit_narration' BEGIN SELECT RAISE(ABORT,'simulated disk failure'); END;",
    );
    await service.start(r.id, approved.version);
    await service.idle();
    assert.equal(
      f.store.project(f.project.id).revision,
      approved.projectRevision,
    );
    assert.equal(f.store.project(f.project.id).scenes[0].narration, "");
    assert.equal(
      service.records.get(r.id).pending?.function.name,
      "submit_narration",
    );
    assert.equal(service.records.get(r.id).status, "failed");
    assert.equal(service.records.attempts(r.id).length, 2);
  } finally {
    await service.stop();
    f.clean();
  }
});
