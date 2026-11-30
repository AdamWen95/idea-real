import test from "node:test";
import assert from "node:assert/strict";
import { currentVisualMedia, scenePreviewJob } from "../shared/visual-media.js";
import type { Job } from "../shared/schema.js";
import type { VisualProject } from "../shared/visuals.js";
test("old video is not current after changing only an accepted visual", () => {
  const job: Job = {
    id: "j",
    projectId: "p",
    kind: "preview",
    progress: 100,
    message: "ok",
    payload: {},
    createdAt: "",
    updatedAt: "",
    status: "completed",
    revision: 4,
    result: { programIds: ["old"] },
  };
  const visual = {
    scenes: [{ current: true, accepted: { id: "new" } }],
  } as VisualProject;
  assert.equal(currentVisualMedia(job, 4, visual), false);
  job.result!.programIds = ["new"];
  assert.equal(currentVisualMedia(job, 4, visual), true);
  visual.scenes[0].current = false;
  assert.equal(currentVisualMedia(job, 4, visual), false);
});
test("selected short preview must belong to the currently inspected program", () => {
  const old: Job = {
    id: "old-job",
    projectId: "p",
    kind: "scene-preview",
    progress: 100,
    message: "ok",
    payload: { programId: "old-program" },
    createdAt: "",
    updatedAt: "",
    status: "completed",
    revision: 1,
  };
  assert.equal(scenePreviewJob([old], "new-program", old.id), undefined);
  assert.equal(scenePreviewJob([old], "old-program", old.id)?.id, old.id);
});
