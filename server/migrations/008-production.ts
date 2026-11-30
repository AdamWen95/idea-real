export const productionSchema = `
CREATE TABLE production_runs(id TEXT PRIMARY KEY,requestId TEXT NOT NULL UNIQUE,projectId TEXT NOT NULL REFERENCES projects(id),status TEXT NOT NULL,version INTEGER NOT NULL,body TEXT NOT NULL);
CREATE TABLE production_children(childId TEXT PRIMARY KEY,parentId TEXT NOT NULL REFERENCES production_runs(id),kind TEXT NOT NULL);
CREATE TABLE production_attempts(id TEXT PRIMARY KEY,parentId TEXT NOT NULL REFERENCES production_runs(id),body TEXT NOT NULL);
CREATE TABLE production_events(sequence INTEGER PRIMARY KEY AUTOINCREMENT,parentId TEXT NOT NULL REFERENCES production_runs(id),body TEXT NOT NULL);
CREATE TABLE page_quality_cache(key TEXT PRIMARY KEY,projectId TEXT NOT NULL,programId TEXT NOT NULL,qualityId TEXT NOT NULL,reportId TEXT NOT NULL,createdAt TEXT NOT NULL);
CREATE TABLE page_media_cache(key TEXT PRIMARY KEY,projectId TEXT NOT NULL,body TEXT NOT NULL);
PRAGMA user_version=8;
`;
