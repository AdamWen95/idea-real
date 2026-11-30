import type { DatabaseSync } from "node:sqlite";
import { syncNarration } from "../narration/repository.js";
// v5 is retained as executed history. This convergence migration also bootstraps
// pre-v5 databases: the original v5 rejected otherwise-valid long unvoiced drafts.
export function migrateLegacyDrafts(db: DatabaseSync) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS narration_versions(projectId TEXT NOT NULL,sceneId TEXT NOT NULL,version INTEGER NOT NULL,body TEXT NOT NULL,PRIMARY KEY(projectId,sceneId,version),FOREIGN KEY(projectId) REFERENCES projects(id));",
  );
  for (const row of db.prepare("SELECT body FROM projects").all())
    syncNarration(db, JSON.parse(String(row.body)), true, true);
  db.exec("PRAGMA user_version=6");
}
