// In UPDATE triggers SQLite resolves OLD specially. An alias named `old` made
// the correlated JSON scopes refer to the trigger row instead of its peer.
const conflict=`NEW.status NOT IN ('completed','cancelled','stale') AND EXISTS (
 SELECT 1 FROM director_runs existing_run WHERE existing_run.projectId=NEW.projectId AND existing_run.id<>NEW.id AND existing_run.status NOT IN ('completed','cancelled','stale')
 AND NOT (
  COALESCE(json_extract(NEW.body,'$.pipeline.mode'),'')='page' AND COALESCE(json_extract(existing_run.body,'$.pipeline.mode'),'')='page'
  AND COALESCE(json_extract(NEW.body,'$.pipeline.parentId'),'')=COALESCE(json_extract(existing_run.body,'$.pipeline.parentId'),'')
  AND NOT EXISTS(SELECT 1 FROM json_each(NEW.body,'$.visualSceneIds') a JOIN json_each(existing_run.body,'$.visualSceneIds') b ON a.value=b.value)
 ))`;
export const directorTriggerScopeSchema=`
DROP TRIGGER director_parallel_insert;
DROP TRIGGER director_parallel_update;
CREATE TRIGGER director_parallel_insert BEFORE INSERT ON director_runs WHEN ${conflict} BEGIN SELECT RAISE(ABORT,'director scope conflict'); END;
CREATE TRIGGER director_parallel_update BEFORE UPDATE ON director_runs WHEN ${conflict} BEGIN SELECT RAISE(ABORT,'director scope conflict'); END;
PRAGMA user_version=10;
`;
