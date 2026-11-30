import { createHash } from "node:crypto";
// Persisted v0.4 audio/scene programs use these IDs until an explicit semantic upgrade.
export function legacyCueId(sceneId: string, text: string, occurrence: number) {
  return (
    "cue-" +
    createHash("sha256")
      .update(JSON.stringify([sceneId, text, occurrence]))
      .digest("hex")
      .slice(0, 24)
  );
}
