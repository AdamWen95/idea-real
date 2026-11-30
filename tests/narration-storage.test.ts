import test from "node:test";
import { removeProductionTables } from './helpers/legacy.js';
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../server/store.js";
import { NarrationRepository } from "../server/narration/repository.js";
import { cueTrack } from "../server/cues.js";
import { ProjectInput } from "../shared/schema.js";
test("v4 upgrade keeps raw projects and old measured cue IDs; explicit semantic upgrade creates a reviewable revision", () => {
  const root = mkdtempSync(join(tmpdir(), "idea-narration-"));
  let store = new Store(root);
  try {
    let p = store.create({
      title: "旧项目",
      scenes: [
        {
          id: crypto.randomUUID(),
          kind: "title",
          title: "原文",
          narration: "第一句，后半句。最后一句。",
        },
      ],
    });
    p = store.replace(
      {
        ...p,
        scenes: p.scenes.map((s) => ({
          ...s,
          audio: {
            hash: "legacy",
            duration: 3,
            clips: ["第一句，", "后半句。", "最后一句。"].map((text) => ({
              text,
              duration: 1,
              assetId: crypto.randomUUID(),
            })),
          },
        })),
      },
      p.revision,
    );
    const body = store.db
        .prepare("SELECT body FROM projects WHERE id=?")
        .get(p.id)!.body,
      ids = cueTrack(p).map((c) => c.id);
    removeProductionTables(store.db);
    store.db.exec("DROP TABLE quality_events;DROP TABLE quality_attempts;DROP TABLE quality_runs;DROP TABLE narration_versions; PRAGMA user_version=4");
    store.close();
    store = new Store(root);
    assert.equal(
      store.db.prepare("SELECT body FROM projects WHERE id=?").get(p.id)!.body,
      body,
    );
    const repo = new NarrationRepository(store),
      track = repo.get(p.id, p.scenes[0].id);
    assert.equal(track.mode, "legacy");
    assert.deepEqual(
      track.cues.map((c) => c.id),
      ids,
    );
    assert.deepEqual(
      cueTrack(store.project(p.id)).map((c) => c.id),
      ids,
    );
    assert.ok(
      readdirSync(join(root, "backups")).some((p) =>
        p.startsWith("v4-before-v13-"),
      ),
    );
    const changed = repo.upgrade(
      p.id,
      p.scenes[0].id,
      p.revision,
      track.version,
    );
    assert.equal(changed.track.mode, "semantic");
    assert.equal(changed.track.cues.length, 2);
    assert.equal(changed.project.scenes[0].audio, undefined);
    assert.equal(
      store.db
        .prepare("SELECT count(*) n FROM narration_versions WHERE projectId=?")
        .get(p.id)!.n,
      2,
    );
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
for (const narration of ["长".repeat(1200), "短句。".repeat(161)])
  test(
    "migration retains previously valid unvoiced draft: " +
      narration.length +
      " chars",
    () => {
      const root = mkdtempSync(join(tmpdir(), "idea-long-draft-"));
      let store = new Store(root);
      try {
        const p = store.create({
          title: "旧长稿",
          scenes: [{ id: crypto.randomUUID(), kind: "title", title: "旧分镜" }],
        });
        p.scenes[0].narration = narration;
        assert.equal(ProjectInput.safeParse(p).success, false); // persisted metadata is not an update payload
        assert.equal(
          ProjectInput.safeParse({ title: p.title, scenes: p.scenes }).success,
          true,
        );
        const body = JSON.stringify(p);
        store.db
          .prepare("UPDATE projects SET body=? WHERE id=?")
          .run(body, p.id);
        removeProductionTables(store.db);
        store.db.exec("DROP TABLE quality_events;DROP TABLE quality_attempts;DROP TABLE quality_runs;DROP TABLE narration_versions;PRAGMA user_version=4");
        store.close();
        store = new Store(root);
        assert.equal(
          store.db.prepare("SELECT body FROM projects WHERE id=?").get(p.id)!
            .body,
          body,
        );
        const track = new NarrationRepository(store).get(p.id, p.scenes[0].id);
        assert.equal(track.mode, "legacy");
        assert.equal(track.cues.map((c) => c.text).join(""), narration);
      } finally {
        if (store.db.isOpen) store.close();
        rmSync(root, { recursive: true, force: true });
      }
    },
  );
test("sentence editing uses both track and project versions and retains stable IDs", () => {
  const root = mkdtempSync(join(tmpdir(), "idea-narration-"));
  const store = new Store(root);
  try {
    const p = store.create({
        title: "句子",
        scenes: [
          {
            id: crypto.randomUUID(),
            kind: "title",
            title: "测试",
            narration: "输入。处理。输出。",
          },
        ],
      }),
      repo = new NarrationRepository(store),
      t = repo.get(p.id, p.scenes[0].id);
    const rows = t.cues.map((c, i) => ({
      ...c,
      text: i === 1 ? "认真处理这条输入信息。" : c.text,
    }));
    const changed = repo.edit(p.id, t.sceneId, p.revision, t.version, rows);
    assert.deepEqual(
      changed.track.cues.map((c) => c.id),
      t.cues.map((c) => c.id),
    );
    assert.throws(
      () => repo.edit(p.id, t.sceneId, p.revision, t.version, rows),
      /变化/,
    );
    assert.equal(
      store.project(p.id).scenes[0].narration,
      changed.project.scenes[0].narration,
    );
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
