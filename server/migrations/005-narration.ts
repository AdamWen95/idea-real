import type { DatabaseSync } from "node:sqlite";
import { syncNarration } from "../narration/repository.js";
export function migrateNarration(db: DatabaseSync) {
  db.exec(
    "CREATE TABLE narration_versions(projectId TEXT NOT NULL,sceneId TEXT NOT NULL,version INTEGER NOT NULL,body TEXT NOT NULL,PRIMARY KEY(projectId,sceneId,version),FOREIGN KEY(projectId) REFERENCES projects(id));",
  );
  for (const row of db.prepare("SELECT body FROM projects").all())
    syncNarration(db, JSON.parse(String(row.body)), true);
  db.exec("PRAGMA user_version=5");
}
