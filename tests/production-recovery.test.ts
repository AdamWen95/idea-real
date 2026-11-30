import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { fixture, brief } from "./helpers/director.js";
import { ProductionRecords } from "../server/production/records.js";
import { ProductionPages } from "../server/production/pages.js";
import { ProductionService } from "../server/production/service.js";
import { VisualRenderer } from "../server/visuals/render.js";
import { productionExportGate } from "../server/production/gate.js";
import { filmSignature, filmCheck } from "../server/production/film-check.js";
import { saveProgram } from "../server/visuals/initialize.js";
import { QualityRecords } from "../server/quality/records.js";
import { remainingPageRepairs } from "../server/production/recovery.js";

test("a cloud project without speech stops before creating an unbudgeted speech job", async () => {
  const f = fixture();
  let service: ProductionService | undefined;
  try {
    const p = f.store.replace(
        {
          ...f.project,
          approved: true,
          speech: { mode: "cloud", voice: "", rate: 0 },
        },
        f.project.revision,
      ),
      renderer = new VisualRenderer(f.store, {
        events: new EventEmitter(),
      } as any);
    let kicks = 0;
    service = new ProductionService(f.store, {} as any, {} as any, renderer, {
      kick() {
        kicks++;
      },
    } as any);
    const r = service.create(p.id, {
      requestId: randomUUID(),
      revision: p.revision,
      brief,
      budget: { maxCalls: 0 },
      fromApproved: true,
    });
    service.start(r.id, r.version);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(service.records.get(r.id).status, "attention");
    assert.match(service.records.get(r.id).message, /云端配音/);
    assert.equal(kicks, 0);
    assert.equal(f.store.jobs(p.id).length, 0);
    assert.equal(f.store.calls(p.id).length, 0);
  } finally {
    await service?.stop();
    f.clean();
  }
});
const make = (f: ReturnType<typeof fixture>) =>
  new ProductionRecords(f.store).create(f.project.id, {
    requestId: randomUUID(),
    revision: f.project.revision,
    brief,
    budget: { maxCalls: 10, maxOutputTokens: 4096, totalOutputTokens: 40960 },
    fromApproved: false,
  });
test("expired parent stops a waiting page without waiting for child completion", async () => {
  const f = fixture();
  try {
    const records = new ProductionRecords(f.store),
      r = make(f);
    records.patch(r.id, { status: "running", deadline: Date.now() - 1 });
    const pages = new ProductionPages(
        records,
        { records: { get: () => ({ status: "running" }) } } as any,
        {} as any,
        {} as any,
      ),
      abort = new AbortController(),
      timer = setTimeout(() => abort.abort(), 80);
    await assert.rejects(
      pages.wait(r.id, "child", "director", abort.signal),
      (e: any) => e.code === "BUDGET_EXHAUSTED",
    );
    clearTimeout(timer);
  } finally {
    f.clean();
  }
});
test("acknowledged page director and replenished quality can restart without losing counters", async () => {
  for (const kind of ["director", "quality"]) {
    const f = fixture();
    try {
      const records = new ProductionRecords(f.store),
        r = make(f),
        renderer = new VisualRenderer(f.store, {
          events: new EventEmitter(),
        } as any),
        sceneId = f.project.scenes[0].id;
      records.patch(r.id, {
        status: "running",
        runtimeId: "test",
        deadline: Date.now() + 60000,
        pages: [
          {
            sceneId,
            status: "attention",
            directorId: "director",
            ...(kind === "quality" ? { qualityId: "quality" } : {}),
          },
        ],
      });
      let starts = 0;
      const director = {
        records: {
          get: () => ({
            id: "director",
            version: 1,
            status: kind === "director" ? "uncertain" : "completed",
            budget: {maxCalls:5,maxOutputTokens:4096},
          }),
          attempts: () => [],
        },
        start: async (_id: any, _version: any, opts: any) => {
          assert.equal(opts.acknowledgeUncertain, true);
          starts++;
          throw Error("restarted");
        },
      };
      const child: any = {
        id: "quality",
        parentId: r.id,
        currentProgramId: renderer.repo.project(f.project.id).scenes[0].draft
          .id,
        status: "budget_exhausted",
        version: 1,
        reports: [],
        rounds: 1,
        maxRounds: 2,
        budget: {
          maxCalls: 5,
          maxOutputTokens: 4096,
          totalOutputTokens: 20480,
          maxMinutes: 60,
        },
        deadline: 1,
      };
      const quality = {
        records: {
          get: () => child,
          attempts: () => [],
          save: (next: any) => Object.assign(child, next),
        },
        start: () => {
          starts++;
          throw Error("restarted");
        },
      };
      const pages = new ProductionPages(
        records,
        director as any,
        quality as any,
        renderer,
      );
      await assert.rejects(
        pages.work(r.id, sceneId, new AbortController().signal),
        /restarted/,
      );
      assert.equal(starts, 1);
      assert.equal(child.rounds, 1);
      assert.equal(
        records.get(r.id).pages[0].status,
        kind === "director" ? "authoring" : "checking",
      );
    } finally {
      f.clean();
    }
  }
});
test("own completed speech revision is adopted on explicit resume", async () => {
  const f = fixture();
  let service: ProductionService | undefined;
  try {
    const p = f.store.replace(
        { ...f.project, approved: true },
        f.project.revision,
      ),
      renderer = new VisualRenderer(f.store, {
        events: new EventEmitter(),
      } as any);
    service = new ProductionService(
      f.store,
      {} as any,
      {} as any,
      renderer,
      {} as any,
    );
    const r = service.create(p.id, {
      requestId: randomUUID(),
      revision: p.revision,
      brief,
      budget: { maxCalls: 0 },
      fromApproved: true,
    });
    service.records.patch(r.id, { status: "paused" });
    const job = f.store.enqueue(p.id, p.revision, "speech", {});
    service.records.link(r.id, job.id, "job");
    const updated = f.store.replace({ ...p }, p.revision);
    f.store.saveJob({
      ...job,
      status: "completed",
      result: { revision: updated.revision },
    });
    assert.doesNotThrow(() =>
      service!.start(r.id, service!.records.get(r.id).version),
    );
    assert.equal(service.records.get(r.id).revision, updated.revision);
    await service.pause(r.id);
  } finally {
    await service?.stop();
    f.clean();
  }
});
function changeHead(f: ReturnType<typeof fixture>, renderer: VisualRenderer) {
  const s = renderer.repo.project(f.project.id).scenes[0],
    next = {
      ...s.draft,
      id: randomUUID(),
      version: s.draft.version + 1,
      sourceHash: "changed-visual-hash",
    };
  saveProgram(f.store.db, next);
  f.store.db
    .prepare(
      "UPDATE scene_visual_heads SET acceptedId=?,draftId=?,version=version+1 WHERE projectId=? AND sceneId=?",
    )
    .run(next.id, next.id, f.project.id, s.head.sceneId);
}
test("export execution binds the exact reviewed visual even when project revision is unchanged", () => {
  const f = fixture();
  try {
    const renderer = new VisualRenderer(f.store, {
        events: new EventEmitter(),
      } as any),
      records = new ProductionRecords(f.store),
      r = make(f),
      signature = filmSignature(renderer, f.project.id);
    records.patch(r.id, {
      status: "ready_for_review",
      reviewedAt: new Date().toISOString(),
      signature,
      exportJobId: "export",
    });
    changeHead(f, renderer);
    assert.equal(f.store.project(f.project.id).revision, f.project.revision);
    assert.throws(
      () =>
        productionExportGate(
          f.store,
          f.project,
          {
            id: "export",
            kind: "export",
            payload: { productionId: r.id, productionSignature: signature },
          } as any,
          renderer,
        ),
      /版本|签名|观看/,
    );
  } finally {
    f.clean();
  }
});
test("film checks reject old page reports after a visual-head change", () => {
  const f = fixture();
  try {
    const renderer = new VisualRenderer(f.store, {
        events: new EventEmitter(),
      } as any),
      records = new ProductionRecords(f.store),
      r = make(f),
      qr = new QualityRecords(f.store),
      pages = renderer.repo.project(f.project.id).scenes.map((s) => {
        const id = randomUUID(),
          reportId = randomUUID();
        qr.insert({
          requestId: randomUUID(),
          revision: f.project.revision,
          programId: s.draft.id,
          vision: false,
          repair: false,
          maxRounds: 0,
          budget: {
            maxCalls: 0,
            maxOutputTokens: 4096,
            totalOutputTokens: 0,
            maxMinutes: 20,
            maxCost: null,
          },
          id,
          projectId: f.project.id,
          sceneId: s.head.sceneId,
          headVersion: s.head.version,
          currentProgramId: s.draft.id,
          configHash: "test",
          version: 1,
          status: "completed",
          message: "fixture",
          reports: [
            {
              id: reportId,
              programId: s.draft.id,
              sourceHash: s.draft.sourceHash,
              runtimeId: "runtime",
              createdAt: new Date().toISOString(),
              issues: [],
              frames: [],
              sampleTimes: [],
              omitted: 0,
              vision: "not_requested",
              content: [],
            },
          ],
          rounds: 0,
          children: [],
          createdAt: "test",
          updatedAt: "test",
        });
        return {
          sceneId: s.head.sceneId,
          status: "ready" as const,
          programId: s.draft.id,
          qualityId: id,
          reportId,
        };
      });
    const run = records.patch(r.id, { pages, runtimeId: "runtime" });
    changeHead(f, renderer);
    assert.ok(
      filmCheck(renderer, run).issues.some((i) => i.code === "PAGE_CHANGED"),
    );
  } finally {
    f.clean();
  }
});
test("failed preview gets a new local attempt and failed export exposes real status", async () => {
  const f = fixture();
  let service: ProductionService | undefined;
  try {
    const renderer = new VisualRenderer(f.store, {
      events: new EventEmitter(),
    } as any);
    service = new ProductionService(f.store, {} as any, {} as any, renderer, {
      kick() {},
    } as any);
    const r = make(f),
      job = f.store.enqueue(f.project.id, f.project.revision, "preview", {});
    f.store.saveJob({ ...job, status: "failed", message: "local failure" });
    service.records.patch(r.id, {
      status: "paused",
      phase: "preview",
      previewJobId: job.id,
      signature: filmSignature(renderer, f.project.id),
    });
    service.records.link(r.id, job.id, "job");
    service.start(r.id, service.records.get(r.id).version);
    await new Promise((r) => setTimeout(r, 20));
    const current = service.records.get(r.id);
    assert.notEqual(current.previewJobId, job.id);
    await service.pause(r.id);
    service.records.patch(r.id, {
      status: "ready_for_review",
      phase: "done",
      exportJobId: job.id,
    });
    assert.equal(service.detail(r.id).exportJob?.status, "failed");
  } finally {
    await service?.stop();
    f.clean();
  }
});

test("manual page recheck retains consumed repair rounds and rejects the same draft", () => {
  const f = fixture();
  try {
    const renderer = new VisualRenderer(f.store, {
        events: new EventEmitter(),
      } as any),
      service = new ProductionService(
        f.store,
        {} as any,
        {} as any,
        renderer,
        {} as any,
      ),
      r = make(f),
      state = renderer.repo.project(f.project.id).scenes[0],
      qualityId = randomUUID();
    new QualityRecords(f.store).insert({
      id: qualityId,
      requestId: randomUUID(),
      parentId: r.id,
      projectId: f.project.id,
      sceneId: state.head.sceneId,
      revision: r.revision,
      programId: state.draft.id,
      currentProgramId: state.draft.id,
      headVersion: state.head.version,
      configHash: "fixture",
      version: 1,
      vision: false,
      repair: true,
      maxRounds: 2,
      rounds: 2,
      budget: {
        maxCalls: 5,
        maxOutputTokens: 4096,
        totalOutputTokens: 20480,
        maxMinutes: 60,
        maxCost: null,
      },
      status: "attention",
      message: "repair limit",
      reports: [],
      children: [],
      createdAt: "fixture",
      updatedAt: "fixture",
    });
    service.records.link(r.id, qualityId, "quality");
    let run = service.records.patch(r.id, {
      status: "attention",
      phase: "pages",
      fromApproved: true,
      sceneIds: [state.head.sceneId,f.project.scenes[1].id],
      pages: [
        {
          sceneId: state.head.sceneId,
          status: "attention",
          programId: state.draft.id,
          qualityId,
        },
      ],
    });
    assert.equal(
      remainingPageRepairs(service.records, r.id, state.head.sceneId),
      0,
    );
    assert.throws(
      () => service.actions.recheckPage(r.id, run.version, state.head.sceneId),
      /新草稿/,
    );
    changeHead(f, renderer);
    run = service.actions.recheckPage(r.id, run.version, state.head.sceneId);
    assert.equal(run.status, "ready");
    assert.deepEqual(run.sceneIds,[f.project.scenes[1].id]);
    assert.equal(run.pages[0].qualityId, undefined);
    assert.equal(
      remainingPageRepairs(service.records, r.id, state.head.sceneId),
      0,
    );
    assert.equal(new QualityRecords(f.store).get(qualityId).rounds, 2);
    assert.equal(
      service.records.children(r.id).filter((c) => c.kind === "quality").length,
      1,
    );
  } finally {
    f.clean();
  }
});
