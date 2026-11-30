import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  mkdtempSync,
  rmSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Store } from "../server/store.js";
import { SceneSchema, type Project } from "../shared/schema.js";
import { randomUUID } from "node:crypto";
import { initialSchema } from "../server/migrations/001-initial.js";
import { workflowSchema } from "../server/migrations/002-workflows.js";
import { directorSchema } from "../server/migrations/003-director.js";
import { VisualRepository } from "../server/visuals/repository.js";
const retained = {
  id: "91000000-0000-4000-8000-000000000001",
  revision: 9,
  title: "必须保留",
  idea: "",
  theme: "light",
  speech: { mode: "local", voice: "", rate: 0 },
  scenes: [
    SceneSchema.parse({
      id: "91000000-0000-4000-8000-000000000002",
      kind: "title",
      title: "原分镜",
    }),
  ],
  approved: false,
  createdAt: "2026-10-01T00:00:00Z",
  updatedAt: "2026-10-01T00:00:00Z",
  example: false,
};
function v1(root: string) {
  const db = new DatabaseSync(join(root, "idea-reel.sqlite"));
  db.exec(`CREATE TABLE projects(id TEXT PRIMARY KEY,revision INTEGER NOT NULL,body TEXT NOT NULL);
 CREATE TABLE assets(id TEXT PRIMARY KEY,projectId TEXT NOT NULL REFERENCES projects(id),body TEXT NOT NULL);
 CREATE TABLE jobs(id TEXT PRIMARY KEY,projectId TEXT NOT NULL REFERENCES projects(id),status TEXT NOT NULL,body TEXT NOT NULL);
 CREATE TABLE calls(id TEXT PRIMARY KEY,projectId TEXT NOT NULL REFERENCES projects(id),body TEXT NOT NULL);
 CREATE TABLE settings(key TEXT PRIMARY KEY,body TEXT NOT NULL); PRAGMA user_version=1;`);
  db.prepare("INSERT INTO projects VALUES(?,?,?)").run(
    retained.id,
    9,
    JSON.stringify(retained),
  );
  db.prepare("INSERT INTO settings VALUES(?,?)").run(
    "key.text",
    JSON.stringify("encrypted-fixture"),
  );
  return db;
}
test("v1 upgrade creates backup and new run tables without rewriting existing project or secrets", () => {
  const root = mkdtempSync(join(tmpdir(), "ideareel-migrate-"));
  v1(root).close();
  let store: Store | undefined;
  try {
    store = new Store(root);
    assert.equal(
      store.db.prepare("PRAGMA user_version").get()!.user_version,
      13,
    );
    assert.deepEqual(store.project(retained.id), retained);
    assert.equal(store.setting("key.text"), "encrypted-fixture");
    const backups = readdirSync(join(root, "backups"));
    assert.equal(backups.length, 1);
    const old = new DatabaseSync(join(root, "backups", backups[0]), {
      readOnly: true,
    });
    assert.equal(old.prepare("PRAGMA user_version").get()!.user_version, 1);
    old.close();
    assert.equal(
      store.db.prepare("SELECT COUNT(*) n FROM workflow_runs").get()!.n,
      0,
    );
  } finally {
    store?.close();
    rmSync(root, { recursive: true, force: true });
  }
});
test("migration failure rolls back new tables and keeps old schema version", () => {
  const root = mkdtempSync(join(tmpdir(), "ideareel-rollback-"));
  const db = v1(root);
  db.exec("CREATE TABLE workflow_steps(blocker TEXT)");
  db.close();
  let unexpected: Store | undefined;
  try {
    assert.throws(() => {
      unexpected = new Store(root);
    });
    const old = new DatabaseSync(join(root, "idea-reel.sqlite"));
    assert.equal(old.prepare("PRAGMA user_version").get()!.user_version, 1);
    assert.equal(
      old
        .prepare(
          "SELECT COUNT(*) n FROM sqlite_master WHERE name='workflow_runs'",
        )
        .get()!.n,
      0,
    );
    assert.equal(
      old.prepare("SELECT revision FROM projects").get()!.revision,
      9,
    );
    old.close();
  } finally {
    unexpected?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

function migrationInput() {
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

test("v3 migration preserves original project, calls and exported bytes and rejects malformed projects", () => {
  for (const malformed of [false, true]) {
    const root = mkdtempSync(join(tmpdir(), "ideareel-visual-migrate-"));
    let store: Store | undefined;
    try {
      const db = new DatabaseSync(join(root, "idea-reel.sqlite"));
      db.exec(initialSchema);
      db.exec(workflowSchema);
      db.exec(directorSchema);
      const p = {
        ...migrationInput(),
        id: randomUUID(),
        revision: 7,
        approved: true,
        idea: "",
        theme: "light",
        speech: { mode: "local", voice: "", rate: 0 },
        createdAt: "2026-10-01",
        updatedAt: "2026-10-01",
        example: false,
      } as Project;
      const body = JSON.stringify(malformed ? { ...p, scenes: undefined } : p);
      db.prepare("INSERT INTO projects VALUES(?,?,?)").run(p.id, 7, body);
      db.prepare("INSERT INTO calls VALUES(?,?,?)").run(
        "call",
        p.id,
        '{"status":"uncertain","cost":null}',
      );
      db.close();
      mkdirSync(join(root, "exports"));
      writeFileSync(join(root, "exports", "old.mp4"), "old-export");
      if (malformed) {
        assert.throws(() => {
          store = new Store(root);
        }, /迁移|项目|分镜/);
        const old = new DatabaseSync(join(root, "idea-reel.sqlite"));
        assert.equal(old.prepare("PRAGMA user_version").get()!.user_version, 3);
        assert.equal(
          old.prepare("SELECT body FROM projects").get()!.body,
          body,
        );
        old.close();
      } else {
        store = new Store(root);
        assert.equal(
          store.db.prepare("PRAGMA user_version").get()!.user_version,
          13,
        );
        assert.equal(
          store.db.prepare("SELECT body FROM projects").get()!.body,
          body,
        );
        assert.equal(
          store.db.prepare("SELECT body FROM calls").get()!.body,
          '{"status":"uncertain","cost":null}',
        );
        assert.equal(
          store.db.prepare("SELECT COUNT(*) n FROM scene_visual_heads").get()!
            .n,
          2,
        );
      }
      assert.equal(
        readFileSync(join(root, "exports", "old.mp4"), "utf8"),
        "old-export",
      );
    } finally {
      store?.close();
      rmSync(root, { recursive: true, force: true });
    }
  }
});
test("migration creates all seven presets and imports old checked programs only as drafts including deleted-scene history", () => {
  const root = mkdtempSync(join(tmpdir(), "ideareel-visual-migrate-"));
  let store: Store | undefined;
  try {
    const db = new DatabaseSync(join(root, "idea-reel.sqlite"));
    db.exec(initialSchema);
    db.exec(workflowSchema);
    db.exec(directorSchema);
    const kinds = [
      "title",
      "points",
      "comparison",
      "flow",
      "timeline",
      "chart",
      "image",
    ];
    const p = {
      ...migrationInput(),
      id: randomUUID(),
      revision: 8,
      approved: true,
      idea: "",
      theme: "dark",
      speech: { mode: "local", voice: "", rate: 0 },
      createdAt: "2026-10-01",
      updatedAt: "2026-10-01",
      example: false,
      scenes: kinds.map((kind) =>
        SceneSchema.parse({ id: randomUUID(), kind, title: kind }),
      ),
    };
    db.prepare("INSERT INTO projects VALUES(?,?,?)").run(
      p.id,
      p.revision,
      JSON.stringify(p),
    );
    const deletedScene = randomUUID(),
      run = {
        id: randomUUID(),
        projectId: p.id,
        programs: [p.scenes[0].id, deletedScene].map((sceneId) => ({
          id: randomUUID(),
          sceneId,
          projectRevision: 6,
          source: "export function render(d){d.clear();}",
          checked: true,
          createdAt: "2026-10-01",
        })),
      };
    const originalRun = JSON.stringify(run);
    db.prepare("INSERT INTO director_runs VALUES(?,?,?,?,?,?)").run(
      run.id,
      randomUUID(),
      p.id,
      "completed",
      2,
      originalRun,
    );
    db.close();
    store = new Store(root);
    const repo = new VisualRepository(store),
      visuals = repo.project(p.id);
    assert.equal(visuals.kit.style, "tech");
    assert.deepEqual(
      visuals.scenes.map((s) => s.accepted!.presetKind),
      kinds,
    );
    assert.ok(
      visuals.scenes.every((s) => s.accepted!.kind === "preset" && s.current),
    );
    const imported = store.db
      .prepare(
        "SELECT status,body FROM scene_programs WHERE json_extract(body,'$.kind')='generated'",
      )
      .all();
    assert.equal(imported.length, 2);
    assert.ok(imported.every((row) => row.status === "draft"));
    const orphan = imported
      .map((row) => JSON.parse(String(row.body)))
      .find((program) => program.sceneId === deletedScene);
    assert.match(orphan.error, /删除|历史/);
    assert.equal(
      store.db.prepare("SELECT body FROM director_runs WHERE id=?").get(run.id)!
        .body,
      originalRun,
    );
    assert.deepEqual(store.db.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    store?.close();
    rmSync(root, { recursive: true, force: true });
  }
});
