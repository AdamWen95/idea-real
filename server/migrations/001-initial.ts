// Historical schema version 1, moved verbatim from Store. Never edit after release.
export const initialSchema = `BEGIN;
   CREATE TABLE projects(id TEXT PRIMARY KEY, revision INTEGER NOT NULL, body TEXT NOT NULL);
   CREATE TABLE assets(id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id), body TEXT NOT NULL);
   CREATE TABLE jobs(id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id), status TEXT NOT NULL, body TEXT NOT NULL);
   CREATE TABLE calls(id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id), body TEXT NOT NULL);
   CREATE TABLE settings(key TEXT PRIMARY KEY, body TEXT NOT NULL);
   PRAGMA user_version=1; COMMIT;`;
