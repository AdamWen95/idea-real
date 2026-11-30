import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { fixture } from "./helpers/director.js";
import { VisualRenderer } from "../server/visuals/render.js";
import { QualityService } from "../server/quality/service.js";
import { QualityRecords } from "../server/quality/records.js";
import { qualityBody, qualityResponse } from "../server/quality/protocol.js";
import { DirectorRoles } from "../shared/director.js";
import { UncertainError } from "../server/errors.js";
import type { QualityReport, QualityRun } from "../shared/quality.js";
import { assertNoKnownQualityErrors } from "../server/quality/gate.js";
const response = (data: unknown) => ({
  data: {
    choices: [
      { finish_reason: "stop", message: { content: JSON.stringify(data) } },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 20 },
  },
});
const fault = {
  code: "OUT_OF_BOUNDS",
  category: "layout" as const,
  severity: "error" as const,
  message: "越界",
};
function setup(
  options: {
    alwaysBad?: boolean;
    request?: (...args: any[]) => Promise<any>;
  } = {},
) {
  const f = fixture(),
    sandbox = {
      events: new EventEmitter(),
      records: { get: () => ({ status: "completed" }) },
    } as any;
  const renderer = new VisualRenderer(f.store, sandbox);
  const initial = renderer.repo.project(f.project.id).scenes[0].draft;
  const service = new QualityService(f.store, renderer, {
    key: async () => "fixture-secret",
    request:
      options.request ??
      (async () =>
        response({
          source: initial.source,
          actions: [],
          explanation: "移动到安全区",
        })),
    check: async (_renderer, r) => ({
      id: randomUUID(),
      programId: r.currentProgramId,
      sourceHash: "fixture",
      createdAt: new Date().toISOString(),
      issues: r.rounds === 0 || options.alwaysBad ? [fault] : [],
      frames: [
        { time: 0, runId: "fixture", artifactId: "fixture", metrics: [] },
      ],
      sampleTimes: [0],
      omitted: 0,
      vision: "not_requested",
      content: [],
    }),
  });
  const create = (overrides = {}) =>
    service.create(f.project.id, {
      requestId: randomUUID(),
      revision: f.project.revision,
      programId: initial.id,
      repair: true,
      maxRounds: 2,
      budget: {
        maxCalls: 5,
        maxOutputTokens: 4096,
        totalOutputTokens: 20480,
        maxMinutes: 20,
        maxCost: null,
      },
      ...overrides,
    });
  return { ...f, renderer, initial, service, create };
}
async function wait(s: QualityService, id: string) {
  for (let i = 0; i < 200; i++) {
    const r = s.records.get(id);
    if (r.status !== "running") return r;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw Error("quality did not finish");
}
test("bounded repair creates only affected draft; original audio/project/accepted version remain unchanged", async () => {
  const f = setup();
  try {
    const before = f.renderer.repo.project(f.project.id),
      p = f.store.project(f.project.id),
      r = f.create();
    f.service.start(r.id, r.version);
    const done = await wait(f.service, r.id);
    assert.equal(done.status, "completed");
    assert.equal(done.rounds, 1);
    assert.equal(done.reports.length, 2);
    assert.equal(f.service.records.attempts(r.id).length, 1);
    assert.deepEqual(f.store.project(p.id), p);
    const after = f.renderer.repo.project(p.id);
    assert.equal(after.scenes[0].accepted?.id, before.scenes[0].accepted?.id);
    assert.deepEqual(after.scenes.slice(1), before.scenes.slice(1));
  } finally {
    await f.service.stop();
    f.clean();
  }
});
test("persistent max two rounds and repeated create/start cannot cause unbounded requests", async () => {
  const f = setup({ alwaysBad: true });
  try {
    const r = f.create();
    assert.equal(
      f.service.create(f.project.id, {
        requestId: r.requestId,
        revision: r.revision,
        programId: r.programId,
        repair: true,
        maxRounds: 2,
        budget: r.budget,
      }).id,
      r.id,
    );
  } finally {
    await f.service.stop();
    f.clean();
  }
  const g = setup({ alwaysBad: true });
  try {
    const r = g.create();
    g.service.start(r.id, r.version);
    g.service.start(r.id, r.version);
    const done = await wait(g.service, r.id);
    assert.equal(done.status, "attention");
    assert.equal(done.rounds, 2);
    assert.equal(g.service.records.attempts(r.id).length, 2);
  } finally {
    await g.service.stop();
    g.clean();
  }
});
test("zero budget makes no external request; uncertain attempts remain charged across recovery", async () => {
  const f = setup();
  try {
    const r = f.create({
      budget: {
        maxCalls: 0,
        maxOutputTokens: 4096,
        totalOutputTokens: 0,
        maxMinutes: 20,
        maxCost: null,
      },
    });
    f.service.start(r.id, r.version);
    assert.equal((await wait(f.service, r.id)).status, "budget_exhausted");
    assert.equal(f.service.records.attempts(r.id).length, 0);
  } finally {
    await f.service.stop();
    f.clean();
  }
  const g = setup({
    request: async () => {
      throw new UncertainError();
    },
  });
  try {
    const r = g.create();
    g.service.start(r.id, r.version);
    const done = await wait(g.service, r.id);
    assert.equal(done.status, "uncertain");
    const records = new QualityRecords(g.store);
    records.recover();
    assert.equal(records.attempts(r.id).length, 1);
    assert.throws(() => g.service.start(r.id, done.version), /核对/);
  } finally {
    await g.service.stop();
    g.clean();
  }
});
test("late repair after user edit is recorded but never overwrites the new head", async () => {
  let release!: (v: any) => void;
  const deferred = new Promise((r) => (release = r));
  const f = setup({ request: async () => deferred });
  try {
    const r = f.create();
    f.service.start(r.id, r.version);
    while (!f.service.records.attempts(r.id).length)
      await new Promise((r) => setTimeout(r, 2));
    const scene = f.renderer.repo.project(f.project.id).scenes[0];
    const user = f.renderer.repo.draft(f.project.id, {
      sceneId: scene.head.sceneId,
      filmKitId: scene.draft.filmKitId,
      components: scene.draft.components,
      assetIds: scene.draft.assetIds,
      data: scene.draft.data,
      headVersion: scene.head.version,
      source: "export function render(d){d.text('用户的新内容',120,200)}",
    });
    release(
      response({ source: f.initial.source, actions: [], explanation: "迟到" }),
    );
    assert.equal((await wait(f.service, r.id)).status, "stale");
    assert.equal(
      f.renderer.repo.project(f.project.id).scenes[0].draft.id,
      user.id,
    );
    assert.equal(f.service.records.attempts(r.id)[0].status, "completed");
  } finally {
    release?.(response({}));
    await f.service.stop();
    f.clean();
  }
});
test("vision protocol sends real image parts in both protocols; truncation never passes", () => {
  for (const protocol of ["responses", "chat-completions"] as const) {
    const r = qualityBody(
      DirectorRoles.parse({ protocol }),
      "fixture",
      4096,
      "inspect",
      ["data:image/png;base64,AAAA"],
    );
    assert.match(
      JSON.stringify(r.body),
      protocol === "responses" ? /input_image/ : /image_url/,
    );
    assert.match(JSON.stringify(r.body), /AAAA/);
  }
  assert.throws(() =>
    qualityResponse({ status: "incomplete", output: [] }, true),
  );
  assert.throws(() =>
    qualityResponse(
      { choices: [{ finish_reason: "length", message: { content: "{}" } }] },
      false,
    ),
  );
});
test("total token reserve stops before another request, and hard QA errors block acceptance/export", async () => {
  const f = setup({ alwaysBad: true });
  try {
    const r = f.create({
      budget: {
        maxCalls: 5,
        maxOutputTokens: 4096,
        totalOutputTokens: 4096,
        maxMinutes: 20,
        maxCost: null,
      },
    });
    f.service.start(r.id, r.version);
    const done = await wait(f.service, r.id);
    assert.equal(done.status, "budget_exhausted");
    assert.equal(f.service.records.attempts(r.id).length, 1);
    assert.throws(
      () => assertNoKnownQualityErrors(f.store, done.currentProgramId),
      /质检错误/,
    );
  } finally {
    await f.service.stop();
    f.clean();
  }
});
test("invalid output is counted, scrubbed, and not retried; cancelled late response never creates a draft", async () => {
  const f = setup({
    request: async () =>
      response({ source: "fixture-secret", actions: "invalid" }),
  });
  try {
    const r = f.create();
    f.service.start(r.id, r.version);
    assert.equal((await wait(f.service, r.id)).status, "attention");
    assert.equal(f.service.records.attempts(r.id).length, 1);
    assert.ok(
      !JSON.stringify(f.service.records.get(r.id)).includes("fixture-secret"),
    );
  } finally {
    await f.service.stop();
    f.clean();
  }
  let release!: (v: any) => void;
  const g = setup({ request: async () => new Promise((r) => (release = r)) });
  try {
    const r = g.create();
    g.service.start(r.id, r.version);
    while (!release) await new Promise((r) => setTimeout(r, 2));
    await g.service.cancel(r.id);
    release(
      response({ source: g.initial.source, actions: [], explanation: "late" }),
    );
    await g.service.stop();
    assert.equal(g.service.records.get(r.id).status, "cancelled");
    assert.equal(
      g.renderer.repo.project(g.project.id).scenes[0].draft.id,
      g.initial.id,
    );
    assert.equal(g.service.records.attempts(r.id)[0].status, "completed");
  } finally {
    await g.service.stop();
    g.clean();
  }
});
