import type { Store } from "../store.js";
import type { VisualRenderer } from "../visuals/render.js";
import { QualityRecords } from "../quality/records.js";
import { digest, localCues } from "../visuals/fingerprint.js";
import { directorConfig } from "../agent/config.js";
import type { VisualProgram } from "../../shared/visuals.js";
export function qualityKey(
  store: Store,
  program: VisualProgram,
  runtimeId: string,
  vision: boolean,
) {
  const p = store.project(program.projectId),
    config = directorConfig(store);
  return digest({
    policy: "production-qa-story-2",
    projectId: p.id,
    programId: program.id,
    source: program.sourceHash,
    data: program.data,
    actions: program.actions,
    dependencies: program.dependencies,
    cues: localCues(p, program.sceneId),
    runtimeId,
    vision,
    reviewer: vision
      ? {
          model: config.roles.reviewer.model,
          base: config.provider.baseUrl,
          protocol: config.roles.protocol,
          ...(config.roles.reviewer.reasoningEffort !== undefined ? {reasoningEffort:config.roles.reviewer.reasoningEffort} : {}),
        }
      : null,
  });
}
export async function cachedQuality(renderer: VisualRenderer, key: string) {
  const row = renderer.store.db
    .prepare("SELECT * FROM page_quality_cache WHERE key=?")
    .get(key);
  if (!row) return;
  const records = new QualityRecords(renderer.store),
    run = records.get(String(row.qualityId)),
    report = run.reports.find((r) => r.id === row.reportId);
  if (
    !report ||
    report.issues.some((i) => ["error", "judgment"].includes(i.severity)) ||
    !report.frames.length
  )
    return;
  try {
    for (const frame of report.frames)
      await renderer.sandbox.artifact(frame.runId, frame.artifactId);
  } catch {
    return;
  }
  return { run, report };
}
export function saveQualityCache(
  store: Store,
  key: string,
  program: VisualProgram,
  qualityId: string,
  reportId: string,
) {
  store.db
    .prepare(
      "INSERT INTO page_quality_cache VALUES(?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET qualityId=excluded.qualityId,reportId=excluded.reportId,createdAt=excluded.createdAt",
    )
    .run(
      key,
      program.projectId,
      program.id,
      qualityId,
      reportId,
      new Date().toISOString(),
    );
}
