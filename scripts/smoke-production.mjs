import { writeFile, mkdir } from "node:fs/promises";
const base = process.env.IDEAREEL_URL ?? "http://127.0.0.1:4327";
const { token } = await (await fetch(`${base}/api/bootstrap`)).json();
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
const p = await api("/api/projects", "POST", { example: true });
const approved = await api(`/api/projects/${p.id}/approve`, "POST", {
  revision: p.revision,
});
const job = await api(`/api/projects/${p.id}/jobs`, "POST", {
  revision: approved.revision,
  kind: "speech",
});
await mkdir(".local/evidence", { recursive: true });
await writeFile(
  ".local/evidence/sample.json",
  JSON.stringify({ projectId: p.id, speechJobId: job.id }),
);
console.log(JSON.stringify({ projectId: p.id, speechJobId: job.id }));
