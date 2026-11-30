import { readFile, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
const base = "http://127.0.0.1:4327";
const { projectId } = JSON.parse(
  await readFile(".local/evidence/sample.json", "utf8"),
);
const { token } = await (await fetch(base + "/api/bootstrap")).json();
async function api(path, method = "GET", body) {
  const r = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json", "x-ideareel-token": token },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json();
  if (!r.ok) throw Error(JSON.stringify(data));
  return data;
}
const detail = await api(`/api/projects/${projectId}`);
const make = () =>
  api(`/api/projects/${projectId}/jobs`, "POST", {
    revision: detail.project.revision,
    kind: "export",
    captions: true,
  });
const cancelled = await make();
const until = async (predicate, timeout) => {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const d = await api(`/api/projects/${projectId}`);
    const job = d.jobs.find((j) => j.id === cancelled.id);
    if (predicate(job)) return job;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw Error("Timeout waiting for cancellation probe");
};
await until((j) => j.status === "running" && j.progress > 5, 30000);
const began = Date.now();
await api(`/api/jobs/${cancelled.id}/cancel`, "POST", {});
const result = await until(
  (j) => !["running", "queued"].includes(j.status),
  15000,
);
assert.equal(result.status, "cancelled");
const final = await make();
await writeFile(".local/evidence/export-job.json", JSON.stringify(final));
await writeFile(
  ".local/evidence/cancellation.json",
  JSON.stringify(
    {
      passed: true,
      jobId: cancelled.id,
      cancelMs: Date.now() - began,
      retryJobId: final.id,
    },
    null,
    2,
  ),
);
console.log(
  JSON.stringify({
    cancelled: true,
    cancelMs: Date.now() - began,
    finalExport: final.id,
  }),
);
