import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID, createHash } from "node:crypto";
import { Store } from "../server/store.js";
import { SceneSchema, type Project } from "../shared/schema.js";
import { VisualRepository } from "../server/visuals/repository.js";
import { localCues } from "../server/visuals/fingerprint.js";
import type { FilmKit, VisualProgram } from "../shared/visuals.js";
import sharp from "sharp";
import { prepareImages } from "../server/visuals/images.js";

function input() {
  return {
    title: "可恢复画面",
    scenes: ["第一页", "第二页"].map((title) =>
      SceneSchema.parse({
        id: randomUUID(),
        kind: "points",
        title,
        narration: title,
      }),
    ),
  };
}
function temporary() {
  return mkdtempSync(join(tmpdir(), "ideareel-visuals-"));
}
function report(
  store: Store,
  p: Project,
  program: VisualProgram,
  kit: FilmKit,
  patch: Record<string, unknown> = {},
) {
  const id = randomUUID();
  const run = {
    id,
    projectId: p.id,
    status: "completed",
    runtimeId: "runtime-test",
    input: {
      projectId: p.id,
      sceneId: program.sceneId,
      programId: program.id,
      filmKitId: kit.id,
      source: program.source,
      data: program.data,
      render: {
        style: kit.style,
        images: [],
        components: kit.components
          .filter((c) => program.components.includes(c.name))
          .map(({ hash, ...c }) => c),
      },
    },
    cues: localCues(p, program.sceneId),
    ...patch,
  };
  store.db
    .prepare("INSERT INTO workflow_runs VALUES(?,?,?,?,?)")
    .run(id, p.id, "completed", id, JSON.stringify(run));
  return id;
}
function draft(
  repo: VisualRepository,
  p: Project,
  index = 0,
  components: string[] = [],
) {
  return repo.draft(p.id, {
    headVersion:repo.project(p.id).scenes[index].head.version,
    sceneId: p.scenes[index].id,
    source: "export function render(d,t,v){d.clear();}",
    filmKitId: repo.project(p.id).kit.id,
    components,
    assetIds: [],
    data: {},
  });
}
async function accept(
  store: Store,
  repo: VisualRepository,
  p: Project,
  program: VisualProgram,
) {
  await repo.checked(
    program.id,
    report(store, p, program, repo.project(p.id).kit),
    "runtime-test",
  );
  return repo.accept(
    p.id,
    program.sceneId,
    repo.project(p.id).scenes.find((s) => s.head.sceneId === program.sceneId)!
      .head.version,
    program.id,
  );
}
test("new projects persist accepted presets and a frozen FilmKit atomically", () => {
  const root = temporary();
  const store = new Store(root);
  try {
    const p = store.create(input());
    const tables = store.db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((r) => r.name);
    assert.ok(
      tables.includes("scene_visual_heads"),
      "persistent scene heads must exist",
    );
    const heads = store.db
      .prepare("SELECT acceptedId FROM scene_visual_heads WHERE projectId=?")
      .all(p.id);
    assert.equal(heads.length, 2);
    assert.ok(heads.every((h) => typeof h.acceptedId === "string"));
    assert.throws(
      () =>
        store.create({ title: "重复编号", scenes: [p.scenes[0], p.scenes[0]] }),
      /重复/,
    );
    assert.equal(store.projects().length, 1);
    assert.equal(
      store.db
        .prepare(
          "SELECT COUNT(*) n FROM filmkit_versions WHERE status='frozen'",
        )
        .get()!.n,
      1,
    );
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
test("draft checking and CAS acceptance preserve the old working version across failure and restart", async () => {
  const root = temporary();
  let store = new Store(root);
  try {
    const p = store.create(input());
    let repo = new VisualRepository(store);
    const initial = repo.project(p.id).scenes[0];
    const generated = draft(repo, p);
    assert.throws(
      () =>
        repo.accept(
          p.id,
          generated.sceneId,
          initial.head.version + 1,
          generated.id,
        ),
      /检查/,
    );
    await repo.checked(
      generated.id,
      report(store, p, generated, repo.project(p.id).kit),
      "runtime-test",
    );
    assert.throws(
      () =>
        repo.accept(
          p.id,
          generated.sceneId,
          initial.head.version,
          generated.id,
        ),
      /变化|冲突/,
    );
    const accepted = repo.accept(
      p.id,
      generated.sceneId,
      repo.project(p.id).scenes[0].head.version,
      generated.id,
    );
    assert.equal(accepted.accepted!.id, generated.id);
    const bad = draft(repo, p);
    repo.failed(bad.id, "语法失败");
    store.close();
    store = new Store(root);
    repo = new VisualRepository(store);
    const reopened = repo.project(p.id).scenes[0];
    assert.equal(reopened.draft.status, "failed");
    assert.equal(reopened.accepted!.id, generated.id);
    assert.equal(reopened.current, true);
    assert.throws(
      () => repo.program(generated.id, randomUUID()),
      /不存在|属于/,
    );
    const rolled = repo.accept(
      p.id,
      generated.sceneId,
      reopened.head.version,
      initial.accepted!.id,
    );
    assert.equal(rolled.accepted!.id, initial.accepted!.id);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
test("changing first-page narration invalidates only its generated visual and retains second-page audio and cues", async () => {
  const root = temporary();
  const store = new Store(root);
  try {
    let p = store.create(input());
    p = store.replace(
      {
        ...p,
        scenes: p.scenes.map((s) => ({
          ...s,
          audio: {
            hash: s.id,
            duration: 2,
            clips: [{ assetId: randomUUID(), text: s.narration, duration: 2 }],
          },
        })),
      },
      p.revision,
    );
    const repo = new VisualRepository(store),
      first = draft(repo, p),
      second = draft(repo, p, 1);
    await accept(store, repo, p, first);
    await accept(store, repo, p, second);
    const cues = localCues(p, p.scenes[1].id),
      audio = p.scenes[1].audio;
    const next = store.update(p.id, p.revision, {
      title: p.title,
      idea: p.idea,
      theme: p.theme,
      speech: p.speech,
      scenes: p.scenes.map((s, i) =>
        i === 0 ? { ...s, narration: "修改后的第一句更长" } : s,
      ),
    });
    const visuals = repo.project(p.id);
    assert.equal(visuals.scenes[0].current, false);
    assert.equal(visuals.scenes[0].accepted!.id, first.id);
    assert.equal(visuals.scenes[1].current, true);
    assert.equal(visuals.scenes[1].accepted!.id, second.id);
    assert.deepEqual(next.scenes[1].audio, audio);
    assert.deepEqual(localCues(next, next.scenes[1].id), cues);
    assert.equal(next.scenes[0].audio, undefined);
    const historical = JSON.parse(
      String(
        store.db
          .prepare(
            "SELECT body FROM project_revisions WHERE projectId=? AND revision=?",
          )
          .get(p.id, p.revision)!.body,
      ),
    );
    assert.deepEqual(historical.scenes[0].audio, p.scenes[0].audio);
    assert.throws(
      () =>
        repo.accept(
          p.id,
          first.sceneId,
          visuals.scenes[0].head.version,
          first.id,
        ),
      /变化|失效/,
    );
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
test("a report for another input cannot check or accept a draft", async () => {
  const root = temporary();
  const store = new Store(root);
  try {
    const p = store.create(input()),
      repo = new VisualRepository(store),
      program = draft(repo, p);
    const bad = report(store, p, program, repo.project(p.id).kit, {
      cues: [],
      input: { programId: program.id, source: "wrong" },
    });
    await assert.rejects(
      repo.checked(program.id, bad, "runtime-test"),
      /匹配|属于|检查/,
    );
    assert.equal(repo.program(program.id).status, "draft");
    const pending = report(store, p, program, repo.project(p.id).kit, {
      status: "running",
    });
    await assert.rejects(
      repo.checked(program.id, pending, "runtime-test"),
      /完成|检查/,
    );
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
test("a report cannot substitute other pixels for a declared project image", async () => {
  const root = temporary();
  const store = new Store(root);
  try {
    const p = store.create(input()),
      repo = new VisualRepository(store),
      assetId = randomUUID();
    const bytes = await sharp({
      create: {
        width: 2,
        height: 2,
        channels: 4,
        background: { r: 255, g: 0, b: 0, alpha: 1 },
      },
    })
      .png()
      .toBuffer();
    writeFileSync(join(root, "assets", assetId), bytes);
    store.addAsset({
      id: assetId,
      projectId: p.id,
      name: "fixture.png",
      kind: "image",
      mime: "image/png",
      size: bytes.length,
      pages: [],
      createdAt: "2026-10-01",
    });
    const program = repo.draft(p.id, {
      headVersion:repo.project(p.id).scenes[0].head.version,
      sceneId: p.scenes[0].id,
      source: "export function render(d){d.clear();}",
      filmKitId: repo.project(p.id).kit.id,
      components: [],
      assetIds: [assetId],
      data: {},
    });
    const id = report(store, p, program, repo.project(p.id).kit);
    const row = store.db
      .prepare("SELECT body FROM workflow_runs WHERE id=?")
      .get(id)!;
    const run = JSON.parse(String(row.body));
    run.input.render.images = [
      {
        id: assetId,
        mime: "image/png",
        width: 1,
        height: 1,
        base64: Buffer.from("substituted").toString("base64"),
        sha256: createHash("sha256").update(bytes).digest("hex"),
      },
    ];
    store.db
      .prepare("UPDATE workflow_runs SET body=? WHERE id=?")
      .run(JSON.stringify(run), id);
    await assert.rejects(
      repo.checked(program.id, id, "runtime-test"),
      /图片|匹配/,
    );
    run.input.render.images = await prepareImages(store, p.id, [assetId]);
    store.db
      .prepare("UPDATE workflow_runs SET body=? WHERE id=?")
      .run(JSON.stringify(run), id);
    assert.equal(
      (await repo.checked(program.id, id, "runtime-test")).status,
      "checked",
    );
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
test("project and visual changes roll back together inside an existing transaction", () => {
  const root = temporary();
  const store = new Store(root);
  try {
    const created = store.create(input()),
      p = store.project(created.id),
      repo = new VisualRepository(store),
      old = repo.project(p.id);
    store.db.exec("BEGIN IMMEDIATE");
    const next = store.replace(
      {
        ...p,
        scenes: p.scenes.map((s, i) => (i ? s : { ...s, title: "改变标题" })),
      },
      p.revision,
    );
    assert.equal(next.revision, p.revision + 1);
    assert.notEqual(
      repo.project(p.id).scenes[0].accepted!.id,
      old.scenes[0].accepted!.id,
    );
    assert.equal(
      repo.project(p.id).scenes[1].accepted!.id,
      old.scenes[1].accepted!.id,
    );
    store.db.exec("ROLLBACK");
    assert.deepEqual(store.project(p.id), p);
    assert.deepEqual(repo.project(p.id), old);
    store.db.exec(
      "CREATE TRIGGER fail_visual_write BEFORE INSERT ON scene_programs BEGIN SELECT RAISE(ABORT,'fixture write failure'); END",
    );
    assert.throws(
      () =>
        store.replace(
          { ...p, scenes: p.scenes.map((s) => ({ ...s, title: "写入失败" })) },
          p.revision,
        ),
      /fixture/,
    );
    assert.deepEqual(store.project(p.id), p);
    assert.deepEqual(repo.project(p.id), old);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
test("checking a preset never regenerates it after an unrelated project-title edit", async () => {
  const root = temporary();
  const store = new Store(root);
  try {
    const p = store.create(input()),
      repo = new VisualRepository(store),
      initial = repo.project(p.id).scenes[0].accepted!;
    await repo.checked(
      initial.id,
      report(store, p, initial, repo.project(p.id).kit),
      "runtime-test",
    );
    store.replace({ ...p, title: "只改项目名称" }, p.revision);
    assert.equal(repo.project(p.id).scenes[0].accepted!.id, initial.id);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
test("FilmKit freezes with CAS and only changed component consumers become stale", async () => {
  const root = temporary();
  const store = new Store(root);
  try {
    const p = store.create(input()),
      repo = new VisualRepository(store);
    const create = (source: string) =>
      repo.createKit(p.id, {
        label: "物体",
        style: "whiteboard",
        components: [
          { name: "Node", source, sample: {} },
          { name: "Arrow", source: "export function render(d){}", sample: {} },
        ],
      });
    const freeze = (kit: FilmKit, expected: string) => {
      const id = randomUUID(),
        run = {
          projectId: p.id,
          status: "completed",
          input: {
            projectId: p.id,
            filmKitId: kit.id,
            render: {
              style: kit.style,
              components: kit.components.map(({ hash, ...c }) => c),
            },
          },
        };
      store.db
        .prepare("INSERT INTO workflow_runs VALUES(?,?,?,?,?)")
        .run(id, p.id, "completed", id, JSON.stringify(run));
      repo.checkKit(kit.id, id);
      return repo.freezeKit(p.id, kit.id, expected);
    };
    const original = repo.project(p.id).kit;
    const kit = create("export function render(d){d.circle(1,1,1);}");
    assert.throws(() => repo.freezeKit(p.id, kit.id, original.id), /检查/);
    freeze(kit, original.id);
    const first = draft(repo, p, 0, ["Node"]),
      second = draft(repo, p, 1, ["Arrow"]);
    await accept(store, repo, p, first);
    await accept(store, repo, p, second);
    const changed = create("export function render(d){d.circle(2,2,2);}");
    freeze(changed, kit.id);
    assert.equal(repo.project(p.id).scenes[0].current, false);
    assert.equal(repo.project(p.id).scenes[1].current, true);
    assert.throws(() => repo.freezeKit(p.id, kit.id, kit.id), /变化|冲突/);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
