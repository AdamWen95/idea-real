export const visualSchema = `
CREATE TABLE filmkit_versions(id TEXT PRIMARY KEY,projectId TEXT NOT NULL REFERENCES projects(id),version INTEGER NOT NULL,status TEXT NOT NULL,body TEXT NOT NULL,UNIQUE(projectId,version));
CREATE TABLE project_visual_settings(projectId TEXT PRIMARY KEY REFERENCES projects(id),kitId TEXT NOT NULL REFERENCES filmkit_versions(id));
CREATE TABLE scene_programs(id TEXT PRIMARY KEY,projectId TEXT NOT NULL REFERENCES projects(id),sceneId TEXT NOT NULL,version INTEGER NOT NULL,status TEXT NOT NULL,body TEXT NOT NULL,UNIQUE(projectId,sceneId,version));
CREATE TABLE scene_visual_heads(projectId TEXT NOT NULL REFERENCES projects(id),sceneId TEXT NOT NULL,version INTEGER NOT NULL,draftId TEXT NOT NULL REFERENCES scene_programs(id),acceptedId TEXT REFERENCES scene_programs(id),PRIMARY KEY(projectId,sceneId));
CREATE TABLE program_dependencies(programId TEXT NOT NULL REFERENCES scene_programs(id),kind TEXT NOT NULL,dependencyKey TEXT NOT NULL,hash TEXT NOT NULL,PRIMARY KEY(programId,kind,dependencyKey));
CREATE INDEX visual_dependency_lookup ON program_dependencies(kind,dependencyKey);
CREATE TABLE project_revisions(projectId TEXT NOT NULL REFERENCES projects(id),revision INTEGER NOT NULL,body TEXT NOT NULL,PRIMARY KEY(projectId,revision));
PRAGMA user_version=4;
`;
