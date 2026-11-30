// Migration 8 was already applied before the integration test exposed the old
// project-wide unique index. Preserve its history and converge in a new migration.
const conflict=`NEW.status NOT IN ('completed','cancelled','stale') AND EXISTS (
 SELECT 1 FROM director_runs old WHERE old.projectId=NEW.projectId AND old.id<>NEW.id AND old.status NOT IN ('completed','cancelled','stale')
 AND NOT (
  COALESCE(json_extract(NEW.body,'$.pipeline.mode'),'')='page' AND COALESCE(json_extract(old.body,'$.pipeline.mode'),'')='page'
  AND COALESCE(json_extract(NEW.body,'$.pipeline.parentId'),'')=COALESCE(json_extract(old.body,'$.pipeline.parentId'),'')
  AND NOT EXISTS(SELECT 1 FROM json_each(NEW.body,'$.visualSceneIds') a JOIN json_each(old.body,'$.visualSceneIds') b ON a.value=b.value)
 ))`;
export const parallelDirectorSchema=`
DROP INDEX director_open_project;
CREATE UNIQUE INDEX director_open_project ON director_runs(projectId) WHERE status NOT IN ('completed','cancelled','stale') AND COALESCE(json_extract(body,'$.pipeline.mode'),'')<>'page';
CREATE TRIGGER director_parallel_insert BEFORE INSERT ON director_runs WHEN ${conflict} BEGIN SELECT RAISE(ABORT,'director scope conflict'); END;
CREATE TRIGGER director_parallel_update BEFORE UPDATE ON director_runs WHEN ${conflict} BEGIN SELECT RAISE(ABORT,'director scope conflict'); END;
PRAGMA user_version=9;
`;
