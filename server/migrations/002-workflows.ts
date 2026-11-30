// Append-only migration: workflow metadata does not rewrite projects/audio/keys.
export const workflowSchema = `
 CREATE TABLE workflow_runs(id TEXT PRIMARY KEY, projectId TEXT REFERENCES projects(id), status TEXT NOT NULL, inputHash TEXT NOT NULL, body TEXT NOT NULL);
 CREATE TABLE workflow_steps(sequence INTEGER PRIMARY KEY AUTOINCREMENT, runId TEXT NOT NULL REFERENCES workflow_runs(id), body TEXT NOT NULL);
 CREATE TABLE workflow_artifacts(id TEXT PRIMARY KEY, runId TEXT NOT NULL REFERENCES workflow_runs(id), body TEXT NOT NULL);
 CREATE INDEX workflow_steps_run ON workflow_steps(runId,sequence);
 CREATE INDEX workflow_artifacts_run ON workflow_artifacts(runId);
 CREATE UNIQUE INDEX workflow_active_input ON workflow_runs(inputHash) WHERE status IN ('queued','running');
 CREATE UNIQUE INDEX workflow_single_running ON workflow_runs((1)) WHERE status='running';
 PRAGMA user_version=2;`;
