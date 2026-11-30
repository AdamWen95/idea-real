import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { inspect } from "../server/sandbox/docker.js";
import { Store } from "../server/store.js";
import { SandboxService } from "../server/sandbox/service.js";
import { sandboxFixtures } from "../shared/sandbox-fixtures.js";
import { AppError } from "../server/errors.js";
import { once } from "node:events";
test("Docker access/context failures are not treated as an absent container", async () => {
  await assert.rejects(
    inspect("ideareel-missing-test-context", "ideareel-missing-container"),
    /无法|检查|确认/,
  );
});
for (const code of ["CONTAINER_CLEANUP", "CONTAINER_CREATE_UNCERTAIN"])
  test(`${code} suspends the next queued preview instead of silently starting it`, async () => {
    const root = mkdtempSync(join(tmpdir(), "ideareel-cleanup-"));
    const store = new Store(root);
    let fail!: (e: Error) => void;
    const pending = new Promise<never>((_, reject) => {
      fail = reject;
    });
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const service = new SandboxService(store, {
      runtime: async () => ({
        imageId: "sha256:" + "a".repeat(64),
        base: "fixture",
        context: "fixture",
        seccompHash: "b".repeat(64),
        runtimeHash: "c".repeat(64),
        sdkVersion: "phase5-sdk-1",
        builtAt: "fixture",
      }),
      execute: () => {
        entered();
        return pending;
      },
    });
    try {
      await service.recover();
      const first = await service.create(sandboxFixtures[0].input);
      const second = await service.create(sandboxFixtures[1].input);
      const finished = once(service.events, "idle");
      await started;
      fail(new AppError(503, "清理结果不明", code));
      await finished;
      assert.equal(service.records.get(first.id).status, "failed");
      assert.equal(service.records.get(second.id).status, "queued");
      assert.equal((await service.status()).available, false);
      await assert.rejects(
        service.create(sandboxFixtures[2].input),
        /清理|确认/,
      );
    } finally {
      await service.stop();
      store.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
test("sandbox refuses new tasks until startup recovery has finished", async () => {
  const root = mkdtempSync(join(tmpdir(), "ideareel-startup-"));
  const store = new Store(root);
  const service = new SandboxService(store);
  try {
    await assert.rejects(service.create(sandboxFixtures[0].input), /恢复/);
    assert.equal(service.records.list().length, 0);
  } finally {
    await service.stop();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
