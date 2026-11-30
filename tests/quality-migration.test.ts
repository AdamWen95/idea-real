import test from "node:test";
import { removeProductionTables } from './helpers/legacy.js';
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../server/store.js";
import { exampleProject } from "../shared/example.js";
test("v6 to v13 preserves raw project/key/visual rows with backup and rollback on schema failure", () => {
  for (const fail of [false, true]) {
    const root = mkdtempSync(join(tmpdir(), "ideareel-quality-migrate-"));
    let store: Store | undefined;
    try {
      store = new Store(root);
      store.create(exampleProject());
      store.setSetting("key.text", "encrypted-fixture-only");
      removeProductionTables(store.db);
      store.db.exec(
        "DROP TABLE quality_events;DROP TABLE quality_attempts;DROP TABLE quality_runs;PRAGMA user_version=6",
      );
      if (fail) store.db.exec("CREATE TABLE quality_attempts(blocker TEXT)");
      const original = store.db.prepare("SELECT * FROM projects").all(),
        visuals = store.db.prepare("SELECT * FROM scene_programs").all();
      store.close();
      store = undefined;
      if (fail) assert.throws(() => new Store(root));
      else store = new Store(root);
      const db = store?.db ?? new DatabaseSync(join(root, "idea-reel.sqlite"));
      assert.equal(
        db.prepare("PRAGMA user_version").get()!.user_version,
        fail ? 6 : 13,
      );
      assert.deepEqual(db.prepare("SELECT * FROM projects").all(), original);
      assert.deepEqual(
        db.prepare("SELECT * FROM scene_programs").all(),
        visuals,
      );
      const backup = readdirSync(join(root, "backups")).find((x) =>
        x.startsWith("v6-before-v13-"),
      );
      assert.ok(backup);
      const old = new DatabaseSync(join(root, "backups", backup!));
      assert.equal(old.prepare("PRAGMA user_version").get()!.user_version, 6);
      old.close();
      if (!store) db.close();
    } finally {
      store?.close();
      rmSync(root, { recursive: true, force: true });
    }
  }
});
