import test from "node:test";
import assert from "node:assert/strict";
import type { Job } from "../shared/schema.js";
import { mergeJob } from "../shared/job-state.js";
test("late enqueue response cannot downgrade an already-completed job event", () => {
  const queued: Job = {
    id: "job",
    projectId: "project",
    revision: 1,
    kind: "speech",
    status: "queued",
    progress: 0,
    message: "queued",
    payload: {},
    createdAt: "2026-10-16T00:00:00Z",
    updatedAt: "2026-10-16T00:00:00Z",
  };
  const completed = {
    ...queued,
    status: "completed" as const,
    progress: 100,
    message: "done",
  };
  assert.equal(mergeJob([completed], queued)[0].status, "completed");
  assert.equal(mergeJob([queued], completed)[0].status, "completed");
  assert.equal(
    mergeJob([{ ...completed, updatedAt: "2026-10-16T00:00:01Z" }], {
      ...queued,
      status: "running",
    })[0].status,
    "completed",
  );
});
