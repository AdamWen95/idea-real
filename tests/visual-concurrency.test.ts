import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers/director.js";
import { SandboxService } from "../server/sandbox/service.js";
import { VisualRenderer } from "../server/visuals/render.js";
test("two preview panels share one pending render and both receive its id", async () => {
  const f = fixture();
  const runtime = async () => ({
    imageId: "sha256:" + "a".repeat(64),
    base: "fixture",
    context: "fixture",
    seccompHash: "b".repeat(64),
    runtimeHash: "c".repeat(64),
    sdkVersion: "phase5-sdk-1" as const,
    builtAt: "fixture",
  });
  const sandbox = new SandboxService(f.store, {
    runtime: async () => {
      await new Promise((r) => setTimeout(r, 20));
      return runtime();
    },
  });
  sandbox.kick = () => {};
  const renderer = new VisualRenderer(f.store, sandbox, runtime);
  try {
    await sandbox.recover();
    const id = renderer.repo.project(f.project.id).scenes[0].accepted!.id;
    const callbacks: string[] = [];
    const results = await Promise.allSettled([
      renderer.check(id, [1], (r) => callbacks.push(r.id)),
      renderer.check(id, [1], (r) => callbacks.push(r.id)),
    ]);
    assert.ok(
      results.every((r) => r.status === "fulfilled"),
      JSON.stringify(results),
    );
    assert.equal(sandbox.records.list().length, 1);
    assert.equal(callbacks.length, 2);
    assert.equal(callbacks[0], callbacks[1]);
  } finally {
    await sandbox.stop();
    await renderer.stop();
    f.clean();
  }
});
