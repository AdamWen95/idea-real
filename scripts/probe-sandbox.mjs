import { readFile, writeFile, mkdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
const runtime = JSON.parse(
  await readFile(".local/sandbox/runtime.json", "utf8"),
);
const input = {
  source:
    'export function render(P,t){P.text("隔离绘图 · 时间驱动",140,240,{size:64});P.rect(140,400,1200*P.progress(t,0,3),80);}',
  times: [0, 2, 1],
  seed: 1,
  data: {},
  cues: [],
};
const r = spawnSync(
  "docker",
  [
    "--context",
    runtime.context,
    "run",
    "--rm",
    "-i",
    "--name",
    `ideareel-probe-${Date.now()}`,
    "--label",
    "cn.ideareel.sandbox=1",
    "--env",
    "DEBUG=pw:browser",
    "--network",
    "none",
    "--read-only",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--security-opt",
    `seccomp=${resolve("sandbox/seccomp.json")}`,
    "--user",
    "1000:1000",
    "--pids-limit",
    "256",
    "--memory",
    "4g",
    "--memory-swap",
    "4g",
    "--cpus",
    "2",
    "--shm-size",
    "256m",
    "--tmpfs",
    "/tmp:rw,nosuid,nodev,size=536870912,mode=1777",
    runtime.imageId,
  ],
  {
    input: JSON.stringify(input),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: 60000,
    windowsHide: true,
  },
);
await mkdir(".local/phase1/probe", { recursive: true });
await writeFile(".local/phase1/probe/stderr.txt", r.stderr ?? "");
const messages = (r.stdout ?? "")
  .trim()
  .split("\n")
  .filter(Boolean)
  .map((x) => JSON.parse(x));
for (const m of messages)
  if (m.type === "frame")
    await writeFile(
      `.local/phase1/probe/frame-${m.index}.png`,
      Buffer.from(m.png, "base64"),
    );
console.log(
  JSON.stringify(
    {
      exit: r.status,
      messages: messages.map(({ png, ...m }) => m),
      stderr: r.stderr?.slice(-4000),
    },
    null,
    2,
  ),
);
process.exit(r.status ?? 1);
