export const directorSchema = `
CREATE TABLE director_runs(id TEXT PRIMARY KEY,requestId TEXT NOT NULL UNIQUE,projectId TEXT NOT NULL REFERENCES projects(id),status TEXT NOT NULL,version INTEGER NOT NULL,body TEXT NOT NULL);
CREATE UNIQUE INDEX director_open_project ON director_runs(projectId) WHERE status NOT IN ('completed','cancelled','stale');
CREATE TABLE director_events(sequence INTEGER PRIMARY KEY AUTOINCREMENT,runId TEXT NOT NULL REFERENCES director_runs(id),body TEXT NOT NULL);
CREATE INDEX director_events_run ON director_events(runId,sequence);
CREATE TABLE director_attempts(id TEXT PRIMARY KEY,runId TEXT NOT NULL REFERENCES director_runs(id),body TEXT NOT NULL);
CREATE INDEX director_attempts_run ON director_attempts(runId);
PRAGMA user_version=3;
`;
