import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectEnvironment } from "../scripts/startup/environment.mjs";
import { prepareSource } from "../scripts/startup/prepare.mjs";
import { probeInstance } from "../scripts/startup/launch.mjs";
import { workspaceIdentity } from "../scripts/startup/identity.mjs";
import { runtimeHash } from "../scripts/runtime-hash.mjs";
import { applicationHash } from "../scripts/startup/environment.mjs";
import { createHash } from "node:crypto";
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:net';
import {acquireLease} from '../server/lease.js';

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "idea reel 中文-"));
  await writeFile(
    join(root, "package.json"),
    JSON.stringify({ dependencies: { sample: "1.0.0" }, devDependencies: {} }),
  );
  await writeFile(
    join(root, "package-lock.json"),
    JSON.stringify({
      packages: {
        "": { dependencies: { sample: "1.0.0" }, devDependencies: {} },
        "node_modules/sample": { version: "1.0.0" },
      },
    }),
  );
  return { root, clean: () => rm(root, { recursive: true, force: true }) };
}
const command = async (_file: string, args: string[]) => {
  if (args[0] === "context" && args[1] === "show") return "desktop-linux";
  if (args[0] === "context" && args[1] === "inspect")
    return JSON.stringify([
      {
        Endpoints: {
          docker: { Host: "npipe:////./pipe/dockerDesktopLinuxEngine" },
        },
      },
    ]);
  if (args.includes("info")) return "linux";
  throw Error("not installed");
};
test("source, runtime and dependency changes invalidate only the corresponding preparation state", async () => {
  const f = await fixture();
  try {
    const files: Record<string, string> = {
      "server/index.ts": "source-one",
      "web/index.html": "web",
      "scripts/build-server.mjs": "build",
      "scripts/build-sandbox.mjs": "sandbox",
      "sandbox/Dockerfile": "FROM fixture",
      "sandbox/seccomp.json": "{}",
      "sandbox/runtime/worker.mjs": "runtime-one",
      "node_modules/sample/package.json": '{"version":"1.0.0"}',
      "node_modules/.package-lock.json":
        '{"packages":{"node_modules/sample":{"version":"1.0.0"}}}',
      "node_modules/ffmpeg-static/ffmpeg.exe": "fixture",
      "node_modules/ffprobe-static/bin/win32/x64/ffprobe.exe": "fixture",
      "browser.exe": "fixture",
      "dist/server/index.js": "built",
      "dist/web/index.html": "built",
    };
    for (const [p, content] of Object.entries(files)) {
      await mkdir(join(f.root, p, ".."), { recursive: true });
      await writeFile(join(f.root, p), content);
    }
    await mkdir(join(f.root, ".local/sandbox"), { recursive: true });
    const imageId = "sha256:" + "a".repeat(64);
    await writeFile(
      join(f.root, ".local/sandbox/runtime.json"),
      JSON.stringify({
        imageId,
        context: "desktop-linux",
        sdkVersion: "phase5-sdk-1",
        runtimeHash: await runtimeHash(f.root),
        seccompHash: createHash("sha256").update("{}").digest("hex"),
      }),
    );
    await writeFile(
      join(f.root, ".local/setup-state.json"),
      JSON.stringify({ appHash: await applicationHash(f.root) }),
    );
    const ports = {
      platform: "win32",
      arch: "x64",
      nodeVersion: "24.19.0",
      env: { IDEAREEL_BROWSER: join(f.root, "browser.exe") },
      command: async (file: string, args: string[]) =>
        args.includes("image") ? imageId : command(file, args),
    };
    const ready = await inspectEnvironment(f.root, ports);
    assert.deepEqual(ready.blockers, []);
    assert.equal(ready.appReady, true);
    assert.equal(ready.runtimeReady, true);
    assert.equal(ready.dependenciesReady, true);
    const originalLock = await readFile(
        join(f.root, "package-lock.json"),
        "utf8",
      ),
      changedLock = JSON.parse(originalLock);
    changedLock.packages["node_modules/transitive"] = { version: "2.0.0" };
    await writeFile(
      join(f.root, "package-lock.json"),
      JSON.stringify(changedLock),
    );
    const dependencyChange = await inspectEnvironment(f.root, ports);
    assert.equal(dependencyChange.dependenciesReady, false);
    assert.equal(dependencyChange.appReady, false);
    await writeFile(join(f.root,'.local/setup-state.json'),JSON.stringify({appHash:ready.appHash,dependencyHash:ready.dependencyHash}));
    const upgraded:string[]=[];
    await prepareSource(f.root,{inspect:()=>inspectEnvironment(f.root,ports),log:()=>{},run:async args=>{
      upgraded.push(args.join(' '));
      if(args[0]==='ci'){
        await mkdir(join(f.root,'node_modules/transitive'),{recursive:true});
        await writeFile(join(f.root,'node_modules/transitive/package.json'),'{"version":"2.0.0"}');
        await writeFile(join(f.root,'node_modules/.package-lock.json'),JSON.stringify({packages:{'node_modules/sample':{version:'1.0.0'},'node_modules/transitive':{version:'2.0.0'}}}));
      }
    }});
    assert.deepEqual(upgraded,['ci --include=dev','run build']);
    assert.equal((await inspectEnvironment(f.root,ports)).dependenciesReady,true);
    assert.equal(JSON.parse(await readFile(join(f.root,'.local/setup-state.json'),'utf8')).dependencyHash,(await inspectEnvironment(f.root,ports)).dependencyHash);
    await writeFile(join(f.root, "package-lock.json"), originalLock);
    await writeFile(join(f.root, "server/index.ts"), "source-two");
    const changed = await inspectEnvironment(f.root, ports);
    assert.equal(changed.appReady, false);
    assert.equal(changed.runtimeReady, true);
    await writeFile(join(f.root, "sandbox/runtime/worker.mjs"), "runtime-two");
    assert.equal((await inspectEnvironment(f.root, ports)).runtimeReady, false);
    await writeFile(
      join(f.root, "node_modules/sample/package.json"),
      '{"version":"2.0.0"}',
    );
    assert.equal(
      (await inspectEnvironment(f.root, ports)).dependenciesReady,
      false,
    );
  } finally {
    await f.clean();
  }
});
test('another port cannot bypass the data-directory lease to repair a running workspace',async()=>{
 const f=await fixture();let release:(()=>Promise<void>)|undefined;
 try{
  const bin=join(f.root,'bin');await mkdir(bin);await writeFile(join(bin,'npm.cmd'),'@echo off\r\necho called>"%~dp0called.txt"\r\nexit /b 42\r\n');
  release=await acquireLease(f.root);
  const socket=createServer();await new Promise<void>(r=>socket.listen(0,'127.0.0.1',r));const port=(socket.address() as any).port;await new Promise<void>(r=>socket.close(()=>r()));
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>k.toLowerCase()!=='path')) as NodeJS.ProcessEnv;
  env.Path=bin+';'+(process.env.Path??process.env.PATH??'');env.IDEAREEL_PORT=String(port);env.IDEAREEL_DATA_DIR=f.root;
  await assert.rejects(promisify(execFile)(process.execPath,[join(process.cwd(),'scripts/ideareel.mjs'),'setup','--repair'],{env,windowsHide:true,timeout:20000}), (e:any)=>{assert.match(e.stderr,/同一目录|同一数据目录/);return true;});
  await assert.rejects(readFile(join(bin,'called.txt')));
 }finally{await release?.();await f.clean();}
});
test("doctor reports missing prerequisites without creating files or accepting a remote Docker context", async () => {
  const f = await fixture();
  try {
    const info = await inspectEnvironment(f.root, {
      platform: "win32",
      arch: "x64",
      nodeVersion: "24.19.0",
      env: { IDEAREEL_BROWSER: join(f.root, "missing.exe") },
      command,
    });
    assert.ok(info.blockers.some((c: any) => c.id === "browser"));
    assert.equal(info.dependenciesReady, false);
    assert.equal(info.runtimeReady, false);
    await assert.rejects(readFile(join(f.root, ".local/setup-state.json")));
    const remote = await inspectEnvironment(f.root, {
      platform: "win32",
      arch: "x64",
      nodeVersion: "24.19.0",
      env: {},
      command: async (file: string, args: string[]) =>
        args[1] === "inspect"
          ? JSON.stringify([
              { Endpoints: { docker: { Host: "ssh://remote" } } },
            ])
          : command(file, args),
    });
    assert.ok(remote.blockers.some((c: any) => c.id === "docker"));
  } finally {
    await f.clean();
  }
});
test("incorrect Node version and inconsistent lockfile stop before dependency installation", async () => {
  const f = await fixture();
  try {
    const old = await inspectEnvironment(f.root, {
      platform: "win32",
      arch: "x64",
      nodeVersion: "22.19.0",
      env: {},
      command,
    });
    assert.ok(old.blockers.some((c: any) => c.id === "node"));
    await writeFile(
      join(f.root, "package.json"),
      JSON.stringify({ dependencies: { sample: "2.0.0" } }),
    );
    const mismatch = await inspectEnvironment(f.root, {
      platform: "win32",
      arch: "x64",
      nodeVersion: "24.19.0",
      env: {},
      command,
    });
    assert.ok(mismatch.blockers.some((c: any) => c.id === "lockfile"));
  } finally {
    await f.clean();
  }
});
test("preparation checkpoints successful stages and retries only failed work, preserving data", async () => {
  const f = await fixture();
  try {
    await mkdir(join(f.root, ".local/data"), { recursive: true });
    await writeFile(join(f.root, ".local/data/user.txt"), "preserve");
    let dependenciesReady = false,
      runtimeReady = false,
      appReady = false,
      fail = true;
    const calls: string[] = [];
    const inspect = async () => ({
      blockers: [],
      checks: [],
      dependenciesReady,
      runtimeReady,
      appReady,
      dependencyHash: "deps",
      appHash: "app",
    });
    const run = async (args: string[]) => {
      calls.push(args.join(" "));
      if (args[0] === "ci") dependenciesReady = true;
      else if (args[1] === "sandbox:build") runtimeReady = true;
      else if (fail) throw Error("build failed");
      else appReady = true;
    };
    await assert.rejects(
      prepareSource(f.root, { inspect, run, log: () => {} }),
      /build failed/,
    );
    assert.deepEqual(calls, [
      "ci --include=dev",
      "run sandbox:build",
      "run build",
    ]);
    const checkpoint = JSON.parse(
      await readFile(join(f.root, ".local/setup-state.json"), "utf8"),
    );
    assert.equal(checkpoint.dependencyHash, "deps");
    assert.equal(checkpoint.appHash, undefined);
    fail = false;
    calls.length = 0;
    await prepareSource(f.root, { inspect, run, log: () => {} });
    assert.deepEqual(calls, ["run build"]);
    calls.length = 0;
    await prepareSource(f.root, { inspect, run, log: () => {} });
    assert.deepEqual(calls, []);
    assert.equal(
      await readFile(join(f.root, ".local/data/user.txt"), "utf8"),
      "preserve",
    );
  } finally {
    await f.clean();
  }
});
test("blocked preparation does not run installers or rewrite its success marker", async () => {
  const f = await fixture();
  try {
    let ran = false;
    await assert.rejects(
      prepareSource(f.root, {
        inspect: async () => ({
          blockers: [
            {
              id: "docker",
              label: "Docker",
              detail: "not ready",
              fix: "start Docker",
              required: true,
              ok: false,
            },
          ],
        }),
        run: async () => {
          ran = true;
        },
        log: () => {},
      }),
      /Docker/,
    );
    assert.equal(ran, false);
  } finally {
    await f.clean();
  }
});
test("instance detection reuses only a matching IdeaReel data identity and never treats a timeout as free", async () => {
  const f = await fixture();
  try {
    const identity = workspaceIdentity(f.root);
    const fake = (value: unknown) => async () =>
      new Response(JSON.stringify(value), {
        headers: { "content-type": "application/json" },
      });
    assert.equal(
      await probeInstance(
        "http://127.0.0.1:4327",
        identity,
        fake({ application: "ideareel", dataIdentity: identity, ok: true }),
      ),
      "same",
    );
    assert.equal(
      await probeInstance(
        "http://127.0.0.1:4327",
        identity,
        fake({ application: "ideareel", dataIdentity: "other", ok: true }),
      ),
      "foreign",
    );
    assert.equal(
      await probeInstance("http://127.0.0.1:4327", identity, async () => {
        throw Object.assign(Error(), { cause: { code: "ECONNREFUSED" } });
      }),
      "free",
    );
    assert.equal(
      await probeInstance("http://127.0.0.1:4327", identity, async () => {
        throw Object.assign(Error(), { name: "TimeoutError" });
      }),
      "foreign",
    );
  } finally {
    await f.clean();
  }
});
