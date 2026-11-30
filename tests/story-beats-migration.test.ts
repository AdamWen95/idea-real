import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Store } from "../server/store.js";
import { exampleProject } from "../shared/example.js";
import { migrate } from "../server/migrations/index.js";
import { randomUUID } from "node:crypto";

test("v12 JSON upgrade preserves all projects, visual hashes and attempts; backup is recoverable and upgrade idempotent", () => {
  const root = mkdtempSync(join(tmpdir(), "ideareel-story-migration-"));
  let store: Store | undefined;
  try {
    store = new Store(root);
    const project = store.project(store.create(exampleProject()).id);
    store.setSetting("synthetic-setting", "preserve-me");
    const runId = randomUUID(), attemptId = randomUUID(), callId = randomUUID();
    store.db.prepare("INSERT INTO director_runs VALUES(?,?,?,?,?,?)").run(runId, randomUUID(), project.id, "completed", 1, JSON.stringify({ id: runId, projectId: project.id, status: "completed", budget: { maxCalls: 3 } }));
    store.db.prepare("INSERT INTO director_attempts VALUES(?,?,?)").run(attemptId, runId, JSON.stringify({ id: attemptId, runId, status: "uncertain", outputTokens: 17, cost: null }));
    store.db.prepare("INSERT INTO calls VALUES(?,?,?)").run(callId, project.id, JSON.stringify({ id: callId, projectId: project.id, status: "uncertain", kind: "speech", characters: 12, cost: null }));
    store.db.exec("PRAGMA user_version=12");
    const tables = ["projects", "scene_programs", "filmkit_versions", "settings", "director_runs", "director_attempts", "calls"];
    const before = tables.map(table => store!.db.prepare(`SELECT * FROM ${table}`).all());
    store.close(); store = new Store(root);
    assert.equal(store.db.prepare("PRAGMA user_version").get()!.user_version, 13);
    assert.deepEqual(tables.map(table => store!.db.prepare(`SELECT * FROM ${table}`).all()), before);
    assert.deepEqual(store.project(project.id), project);
    assert.equal(store.db.prepare("PRAGMA integrity_check").get()!.integrity_check, "ok");
    assert.deepEqual(store.db.prepare("PRAGMA foreign_key_check").all(), []);
    const backups = readdirSync(join(root, "backups"));
    assert.equal(backups.length, 1);
    assert.match(backups[0], /^v12-before-v13-/);
    const backup = new DatabaseSync(join(root, "backups", backups[0]), { readOnly: true });
    try {
      assert.equal(backup.prepare("PRAGMA user_version").get()!.user_version, 12);
      assert.deepEqual(tables.map(table => backup.prepare(`SELECT * FROM ${table}`).all()), before);
    } finally { backup.close(); }
    migrate(store.db, root);
    assert.equal(readdirSync(join(root, "backups")).length, 1);
    store.db.exec("PRAGMA user_version=14");
    assert.throws(() => migrate(store!.db, root), /高于当前/);
  } finally { store?.close(); rmSync(root, { recursive: true, force: true }); }
});
