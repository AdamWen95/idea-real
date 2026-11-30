import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { fixture } from "./helpers/director.js";
import { QualityService } from "../server/quality/service.js";
import { QualityRecords } from "../server/quality/records.js";
import { VisualRenderer } from "../server/visuals/render.js";
import { contentGuard } from "../server/quality/guard.js";
import { assertNoKnownQualityErrors } from "../server/quality/gate.js";
const report = (r: any) =>
  ({
    id: randomUUID(),
    programId: r.currentProgramId,
    sourceHash: "test",
    createdAt: new Date().toISOString(),
    frames: [],
    issues: [
      {
        code: "OUT_OF_BOUNDS",
        category: "layout",
        severity: "error",
        message: "越界",
      },
    ],
    sampleTimes: [],
    omitted: 0,
    vision: "not_requested",
    content: [],
  }) as any;
function setup(check: any) {
  const f = fixture(),
    renderer = new VisualRenderer(f.store, {
      events: new EventEmitter(),
    } as any),
    service = new QualityService(f.store, renderer, { check }),
    program = renderer.repo.project(f.project.id).scenes[0].draft;
  const run = service.create(f.project.id, {
    requestId: randomUUID(),
    revision: f.project.revision,
    programId: program.id,
  });
  return { ...f, renderer, service, program, run };
}
test("all business strings including numbers and English survive repair", () => {
  const node = (text: string) => ({
    kind: "text",
    text,
    x: 10,
    y: 10,
    width: 40,
    height: 40,
    opacity: 1,
  });
  const before = {
    content: ["42%", "Revenue"],
    frames: [{ metrics: [node("42%"), node("Revenue")] }],
  } as any;
  const after = { frames: [{ metrics: [node("99%"), node("Cost")] }] } as any;
  assert.ok(
    contentGuard(before, after).some((i) => i.code === "CONTENT_REMOVED"),
  );
});
test("acceptance and export are blocked until running quality report is persisted", async () => {
  let release!: (v: any) => void;
  const f = setup(async () => new Promise((r) => (release = r)));
  try {
    f.service.start(f.run.id, f.run.version);
    await new Promise((r) => setTimeout(r, 1));
    const h = f.renderer.repo.project(f.project.id).scenes[0].head;
    assert.throws(
      () =>
        f.renderer.repo.accept(
          f.project.id,
          h.sceneId,
          h.version,
          f.program.id,
        ),
      /质检/,
    );
    assert.throws(
      () => assertNoKnownQualityErrors(f.store, f.program.id),
      /质检/,
    );
    release(report(f.run));
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(f.service.records.get(f.run.id).reports.length, 1);
  } finally {
    release?.(report(f.run));
    await f.service.stop();
    f.clean();
  }
});
test("graceful stop pauses local work, while recovery never revives cancellation", async () => {
  const f = setup(
    async (_: any, __: any, signal: AbortSignal) =>
      new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        }),
      ),
  );
  try {
    f.service.start(f.run.id, f.run.version);
    await new Promise((r) => setTimeout(r, 1));
    await f.service.stop();
    new QualityRecords(f.store).recover();
    assert.equal(f.service.records.get(f.run.id).status, "paused");
    await f.service.cancel(f.run.id);
    f.service.records.attempt({
      id: randomUUID(),
      runId: f.run.id,
      status: "started",
      role: "author",
      model: "mock",
      requestHash: "mock",
      createdAt: new Date().toISOString(),
      reservedTokens: 4096,
      cost: null,
    });
    new QualityRecords(f.store).recover();
    assert.equal(f.service.records.get(f.run.id).status, "cancelled");
    assert.equal(f.service.records.attempts(f.run.id)[0].status, "uncertain");
  } finally {
    await f.service.stop();
    f.clean();
  }
});
test("expired persisted response cannot be consumed or create another draft", async () => {
  const f = setup(async (_: any, r: any) => report(r));
  try {
    const before = f.renderer.repo.project(f.project.id).scenes[0].head;
    const r = f.service.records.save({
      ...f.run,
      status: "paused",
      repair: true,
      deadline: Date.now() - 10000,
      pending: {
        role: "author",
        result: { source: f.program.source, actions: [], explanation: "old" },
      },
      reports: [report(f.run)],
    });
    assert.throws(() => f.service.start(r.id, r.version), /时间|时限|到期/);
    assert.deepEqual(
      f.renderer.repo.project(f.project.id).scenes[0].head,
      before,
    );
    assert.ok(f.service.records.get(r.id).pending);
  } finally {
    await f.service.stop();
    f.clean();
  }
});
