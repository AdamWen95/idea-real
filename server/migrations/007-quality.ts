export const qualitySchema = `
CREATE TABLE quality_runs (id TEXT PRIMARY KEY, requestId TEXT NOT NULL UNIQUE, projectId TEXT NOT NULL REFERENCES projects(id), status TEXT NOT NULL, version INTEGER NOT NULL, body TEXT NOT NULL);
CREATE TABLE quality_attempts (id TEXT PRIMARY KEY, runId TEXT NOT NULL REFERENCES quality_runs(id), body TEXT NOT NULL);
CREATE TABLE quality_events (sequence INTEGER PRIMARY KEY AUTOINCREMENT, runId TEXT NOT NULL REFERENCES quality_runs(id), body TEXT NOT NULL);
PRAGMA user_version=7;
`;
