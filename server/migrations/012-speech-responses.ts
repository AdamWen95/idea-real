export const speechResponseSchema = `
CREATE TABLE speech_responses (
 projectId TEXT NOT NULL REFERENCES projects(id),
 fingerprint TEXT NOT NULL,
 callId TEXT NOT NULL,
 audio BLOB NOT NULL,
 PRIMARY KEY(projectId,fingerprint)
);
PRAGMA user_version=12;
`;
