// JSON contracts now allow scene.beats and FilmKit library selections in saved
// tool calls. No existing JSON is rewritten: missing beats means unplanned.
// The version fence prevents older strict-schema applications opening new data.
export const storyBeatSchema = "PRAGMA user_version=13;";
