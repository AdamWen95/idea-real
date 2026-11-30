import type { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { initialSchema } from "./001-initial.js";
import { workflowSchema } from "./002-workflows.js";
import { directorSchema } from "./003-director.js";
import { visualSchema } from "./004-visuals.js";
import { initializeVisuals } from "../visuals/initialize.js";
import { migrateLegacyDrafts } from "./006-legacy-drafts.js";
import { qualitySchema } from "./007-quality.js";
import { productionSchema } from "./008-production.js";
import { parallelDirectorSchema } from './009-director-parallel.js';
import { directorTriggerScopeSchema } from './010-director-trigger-scope.js';
import { parallelWorkflowSchema } from './011-workflow-parallel.js';
import { speechResponseSchema } from './012-speech-responses.js';
import { storyBeatSchema } from './013-story-beats.js';
export function migrate(db: DatabaseSync, root: string) {
  const current = Number(db.prepare("PRAGMA user_version").get()!.user_version);
  if (current > 13)
    throw Error("数据库版本高于当前应用，请使用对应版本或恢复完整备份。");
  if (current === 13) return;
  if (current > 0) {
    mkdirSync(join(root, "backups"), { recursive: true });
    db.prepare("VACUUM INTO ?").run(
      join(root, "backups", `v${current}-before-v13-${randomUUID()}.sqlite`),
    );
  }
  if (current === 0) db.exec(initialSchema);
  db.exec("BEGIN IMMEDIATE");
  try {
    if (current < 2) db.exec(workflowSchema);
    if (current < 3) db.exec(directorSchema);
    if (current < 4) {
      db.exec(visualSchema);
      initializeVisuals(db, root);
    }
    if (current < 6) migrateLegacyDrafts(db);
    if (current < 7) db.exec(qualitySchema);
    if(current<8)db.exec(productionSchema);
    if(current<9)db.exec(parallelDirectorSchema);
    if(current<10)db.exec(directorTriggerScopeSchema);
    if(current<11)db.exec(parallelWorkflowSchema);
    if (current < 12) db.exec(speechResponseSchema);
    db.exec(storyBeatSchema);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
