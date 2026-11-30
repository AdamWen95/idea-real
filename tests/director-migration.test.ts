import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { initialSchema } from "../server/migrations/001-initial.js";
import { workflowSchema } from "../server/migrations/002-workflows.js";
import { Store } from "../server/store.js";
test("v2 upgrade preserves workflow rows, creates v2 backup and validates foreign keys", () => {
  const root = mkdtempSync(join(tmpdir(), "ideareel-v3-"));
  let store: Store | undefined;
  try {
    const old = new DatabaseSync(join(root, "idea-reel.sqlite"));
    old.exec(initialSchema);
    old.exec(workflowSchema);
    old.prepare("INSERT INTO workflow_runs VALUES(?,?,?,?,?)").run(
      "old-run",
      null,
      "completed",
      "hash",
      JSON.stringify({
        id: "old-run",
        status: "completed",
        message: "保留截图",
      }),
    );
    const original = old.prepare("SELECT * FROM workflow_runs").all();
    old.close();
    store = new Store(root);
    assert.equal(
      store.db.prepare("PRAGMA user_version").get()!.user_version,
      13,
    );
    assert.deepEqual(
      store.db.prepare("SELECT * FROM workflow_runs").all(),
      original,
    );
    assert.deepEqual(store.db.prepare("PRAGMA foreign_key_check").all(), []);
    const files = readdirSync(join(root, "backups"));
    assert.equal(files.length, 1);
    const backup = new DatabaseSync(join(root, "backups", files[0]), {
      readOnly: true,
    });
    assert.equal(backup.prepare("PRAGMA user_version").get()!.user_version, 2);
    assert.deepEqual(
      backup.prepare("SELECT * FROM workflow_runs").all(),
      original,
    );
    backup.close();
    store.close();
    store = new Store(root);
    assert.equal(readdirSync(join(root, "backups")).length, 1);
  } finally {
    store?.close();
    rmSync(root, { recursive: true, force: true });
  }
});
test("migration 3 failure does not leave partial director schema or version", () => {
  const root = mkdtempSync(join(tmpdir(), "ideareel-v3-rollback-"));
  try {
    const old = new DatabaseSync(join(root, "idea-reel.sqlite"));
    old.exec(initialSchema);
    old.exec(workflowSchema);
    old.exec("CREATE TABLE director_events(blocker TEXT)");
    old.close();
    assert.throws(() => new Store(root));
    const check = new DatabaseSync(join(root, "idea-reel.sqlite"));
    assert.equal(check.prepare("PRAGMA user_version").get()!.user_version, 2);
    assert.equal(
      check
        .prepare(
          "SELECT count(*) n FROM sqlite_master WHERE name='director_runs'",
        )
        .get()!.n,
      0,
    );
    check.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
