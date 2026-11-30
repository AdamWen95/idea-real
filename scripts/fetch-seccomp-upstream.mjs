import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
await mkdir("sandbox", { recursive: true });
const [repo, ref, file, target] = [
  "microsoft/playwright",
  "v1.64.1",
  "utils/docker/seccomp_profile.json",
  "sandbox/seccomp-upstream.json",
];
const url = `https://api.github.com/repos/${repo}/contents/${file}?ref=${ref}`;
const r = await fetch(url, {
  headers: { Accept: "application/vnd.github+json" },
  signal: AbortSignal.timeout(30000),
});
if (!r.ok) throw Error(`${r.status}: ${file}`);
const metadata = await r.json();
const bytes = Buffer.from(metadata.content, "base64");
await writeFile(target, bytes);
const evidence = {
  repo,
  ref,
  file,
  gitBlob: metadata.sha,
  sha256: createHash("sha256").update(bytes).digest("hex"),
  bytes: bytes.length,
};
console.log(JSON.stringify(evidence, null, 2));
