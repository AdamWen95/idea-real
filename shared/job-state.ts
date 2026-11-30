import type { Job } from "./schema.js";
export function mergeJob(jobs: Job[], incoming: Job): Job[] {
  const old = jobs.find((j) => j.id === incoming.id);
  const rank = (j: Job) =>
    j.status === "queued" ? 0 : j.status === "running" ? 1 : 2;
  if (
    old &&
    (old.updatedAt > incoming.updatedAt ||
      (old.updatedAt === incoming.updatedAt && rank(old) > rank(incoming)))
  )
    return jobs;
  return [incoming, ...jobs.filter((j) => j.id !== incoming.id)].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
}
