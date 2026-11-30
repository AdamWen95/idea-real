import test from "node:test";
import assert from "node:assert/strict";
import { writeFile, mkdir } from "node:fs/promises";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../../server/store.js";
import { SandboxService } from "../../server/sandbox/service.js";
import { randomUUID } from "node:crypto";
import {
  runtimeConfig,
  DEFAULT_LIMITS,
  sandboxArgs,
} from "../../server/sandbox/config.js";
import { executeSandbox } from "../../server/sandbox/execute.js";
import { docker, inspect, removeOwned } from "../../server/sandbox/docker.js";
import { SandboxRequest } from "../../shared/sandbox.js";
import { sandboxFixtures } from "../../shared/sandbox-fixtures.js";
const owner = "integration-" + randomUUID();
const config = await runtimeConfig();
const render = (
  source: string,
  extra: Partial<Parameters<typeof executeSandbox>[3]> = {},
) =>
  executeSandbox(
    config,
    SandboxRequest.parse({ source, times: [0, 2, 1], seed: 17 }),
    [],
    { owner, signal: new AbortController().signal, ...extra },
  );
const evidenceDir=process.env.IDEAREEL_EVIDENCE_DIR??".local/phase1/evidence";
await mkdir(evidenceDir, { recursive: true });
test("real sandbox: independent restarts and arbitrary seeking produce identical PNGs; effective limits are enforced", async () => {
  const input = sandboxFixtures[0].input;
  const first = await executeSandbox(config, input, [], {
    owner,
    signal: new AbortController().signal,
  });
  const second = await executeSandbox(
    config,
    { ...input, times: [4, 2, 1, 0] },
    [],
    { owner, signal: new AbortController().signal },
  );
  assert.deepEqual(
    first.frames.map((f) => f.sha256),
    second.frames.reverse().map((f) => f.sha256),
  );
  assert.notEqual(first.frames[0].sha256, first.frames[3].sha256);
  assert.equal(first.security.uid, 1000);
  assert.match(first.security.details, /PID namespaces\s+Yes/);
  assert.match(first.security.details, /Seccomp-BPF sandbox\s+Yes/);
  assert.equal(first.isolation.network, "none");
  assert.equal(first.isolation.memory, 4294967296);
  assert.equal(first.isolation.memorySwap, 4294967296);
  assert.equal(first.isolation.nanoCpus, 2000000000);
  assert.equal(first.isolation.pids, 256);
  assert.equal(first.isolation.readonly, true);
  assert.deepEqual(first.isolation.capDrop, ["ALL"]);
  assert.ok(first.isolation.securityOpt.includes("no-new-privileges"));
  await writeFile(
    `${evidenceDir}/isolation.json`,
    JSON.stringify(
      {
        imageId: config.imageId,
        security: first.security,
        isolation: first.isolation,
        hashes: first.frames.map((f) => f.sha256),
      },
      null,
      2,
    ),
  );
  for (const f of first.frames)
    await writeFile(`${evidenceDir}/structure-${f.index}.png`, f.png);
});
test("real sandbox: all three independent benchmark scenes render without model calls", async () => {
  for (const fixture of sandboxFixtures.slice(1)) {
    const result = await executeSandbox(config, fixture.input, [], {
      owner,
      signal: new AbortController().signal,
    });
    assert.equal(result.frames.length, 4);
    await writeFile(
      `${evidenceDir}/${fixture.id}.png`,
      result.frames.at(-1)!.png,
    );
  }
});
test("untrusted code cannot read host files, call local API, access credentials or start workers", async () => {
  const source = `export async function render(P){
 if(typeof process!=='undefined'||typeof require!=='undefined')throw Error('Node globals leaked');
 for(const url of ['file:///C:/Windows/win.ini','http://host.docker.internal:4327/api/bootstrap','https://example.com']){
  let blocked=false;try{await fetch(url);}catch{blocked=true;}if(!blocked)throw Error('Unexpected network/file access');
 }
 let blocked=false;try{await import('node:fs');}catch{blocked=true;}if(!blocked)throw Error('Node import available');
 const workerURL=URL.createObjectURL(new Blob(['for(;;){}'],{type:'text/javascript'}));
 let denied=0;for(let i=0;i<300;i++){try{const w=new Worker(workerURL);await new Promise((resolve,reject)=>{w.onerror=()=>{denied++;resolve();};w.onmessage=()=>reject(Error('Worker ran'));});w.terminate();}catch{denied++;}}
 URL.revokeObjectURL(workerURL);if(denied!==300)throw Error('Worker limit bypass');P.text('宿主、网络、凭据与 worker 访问已拒绝',140,300);
 }`;
  const result = await render(source);
  assert.equal(result.frames.length, 3);
  assert.equal(
    result.isolation.mounts.filter((m: any) => m.Type === "bind").length,
    0,
  );
});
test("stateful nondeterministic code is rejected before any frame is published", async () => {
  await assert.rejects(
    render(
      "let counter=0; export function render(P){ P.text(String(++counter),140,300); }",
    ),
    (e) => (e as { code: string }).code === "NON_DETERMINISTIC",
  );
});
test("module-initialization entropy must not pass a same-page-only check", async () => {
  await assert.rejects(
    render(
      "const marker=import.meta.url.slice(-20); export function render(P){P.text(marker,140,300);}",
    ),
    (e) => (e as { code: string }).code === "NON_DETERMINISTIC",
  );
});
test("infinite loop is terminated by a bounded host deadline", async () => {
  const start = Date.now();
  await assert.rejects(
    render("export function render(){ for(;;){} }", {
      limits: { ...DEFAULT_LIMITS, wallMs: 4000 },
    }),
    (e) => (e as { code: string }).code === "SANDBOX_TIMEOUT",
  );
  assert.ok(Date.now() - start < 15000);
});
test("cancellation stops the owned render container and does not publish a success", async () => {
  const controller = new AbortController();
  await assert.rejects(
    render("export function render(P,t){P.text(String(t),140,300);}", {
      signal: controller.signal,
      progress: () => controller.abort(),
    }),
    (e) => (e as { code: string }).code === "CANCELLED",
  );
});
test("memory stress is contained by a smaller test-only memory limit", async () => {
  await assert.rejects(
    render(
      "export function render(){const arrays=[];for(;;){const a=new Uint8Array(64*1024*1024);a.fill(1);arrays.push(a);}}",
      { limits: { ...DEFAULT_LIMITS, memoryMB: 768, wallMs: 20000 } },
    ),
    (e) => (e as { code: string }).code === "SANDBOX_MEMORY",
  );
});
test("restart recovery stops an orphaned owned container and preserves the interrupted run", async () => {
  const root = mkdtempSync(join(tmpdir(), "ideareel-orphan-"));
  let store = new Store(root);
  let service = new SandboxService(store);
  const run = service.records.create({
    kind: "sandbox-preview",
    inputHash: "orphan-fixture",
    runtimeId: config.imageId,
    input: sandboxFixtures[0].input,
    cues: [],
    limits: DEFAULT_LIMITS,
  });
  const name = `ideareel-sandbox-${run.id}`;
  const scope = service.owner;
  try {
    service.records.transition(run.id, "queued", "running");
    const created = await docker(sandboxArgs(config, name, scope, run.id));
    assert.equal(created.code, 0);
    const running = docker(
      ["--context", config.context, "start", "--attach", "--interactive", name],
      {
        input: JSON.stringify({
          source: "export function render(){for(;;){}}",
          times: [0],
          seed: 1,
          data: {},
          cues: [],
        }),
        timeout: 30000,
      },
    );
    void running.catch(() => {});
    for (let i = 0; i < 20; i++) {
      if ((await inspect(config.context, name))?.State?.Running) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    store.close();
    store = new Store(root);
    service = new SandboxService(store);
    await service.recover();
    await running;
    assert.equal(service.records.get(run.id).status, "interrupted");
    assert.equal(await inspect(config.context, name), undefined);
    assert.equal((await service.status()).available, true);
  } finally {
    await removeOwned(config.context, name, scope, run.id);
    await service.stop();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
test("no owned test containers survive success, error, cancellation, or resource exhaustion", async () => {
  const result = await docker([
    "--context",
    config.context,
    "ps",
    "--all",
    "--filter",
    `label=cn.ideareel.workspace=${owner}`,
    "--format",
    "{{.ID}}",
  ]);
  assert.equal(result.code, 0);
  assert.equal(result.stdout.trim(), "");
});
