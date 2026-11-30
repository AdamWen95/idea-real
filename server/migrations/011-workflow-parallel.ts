const conflict=`NEW.status='running' AND (
 (SELECT COUNT(*) FROM workflow_runs w WHERE w.status='running' AND w.id<>NEW.id)>=2
 OR EXISTS(SELECT 1 FROM workflow_runs w WHERE w.status='running' AND w.id<>NEW.id AND (json_extract(w.body,'$.kind')='sandbox-video' OR json_extract(NEW.body,'$.kind')='sandbox-video'))
)`;
export const parallelWorkflowSchema=`
DROP INDEX workflow_single_running;
CREATE UNIQUE INDEX workflow_one_video_running ON workflow_runs((1)) WHERE status='running' AND json_extract(body,'$.kind')='sandbox-video';
CREATE TRIGGER workflow_parallel_insert BEFORE INSERT ON workflow_runs WHEN ${conflict} BEGIN SELECT RAISE(ABORT,'workflow concurrency limit'); END;
CREATE TRIGGER workflow_parallel_update BEFORE UPDATE ON workflow_runs WHEN ${conflict} BEGIN SELECT RAISE(ABORT,'workflow concurrency limit'); END;
PRAGMA user_version=11;
`;
