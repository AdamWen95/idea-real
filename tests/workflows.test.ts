import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Store } from "../server/store.js";
import { Workflows } from "../server/workflows.js";
import { acquireLease } from "../server/lease.js";
import { sandboxFixtures } from "../shared/sandbox-fixtures.js";
import { DEFAULT_LIMITS } from "../server/sandbox/config.js";
test("run steps and hashes survive restart, duplicates are rejected, completed runs cannot be revived", () => {
  const root = mkdtempSync(join(tmpdir(), "ideareel-runs-"));
  let store = new Store(root);
  let records = new Workflows(store);
  try {
    const input = {
      kind: "sandbox-preview" as const,
      inputHash: "fixture-hash",
      runtimeId: "sha256:fixture",
      input: sandboxFixtures[0].input,
      cues: [],
      limits: DEFAULT_LIMITS,
    };
    const run = records.create(input);
    assert.throws(() => records.create(input), /相同/);
    records.transition(run.id, "queued", "running");
    records.step(run.id, "frame", "running", "test");
    store.close();
    store = new Store(root);
    records = new Workflows(store);
    records.recover();
    assert.equal(records.get(run.id).status, "interrupted");
    assert.equal(records.get(run.id).inputHash, "fixture-hash");
    const steps = records.steps(run.id);
    assert.ok(steps[1].sequence > steps[0].sequence);
    assert.throws(
      () => records.transition(run.id, "interrupted", "running"),
      /已结束/,
    );
    assert.equal(records.transition(run.id, "running", "completed"), undefined);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
test("a workspace lease prevents a second instance from recovering the first instance runs", async () => {
  const root = mkdtempSync(join(tmpdir(), "ideareel-lease-"));
  const release = await acquireLease(root);
  try {
    await assert.rejects(acquireLease(root), /已有工作台/);
    await release();
    const again = await acquireLease(root);
    await again();
  } finally {
    await release();
    rmSync(root, { recursive: true, force: true });
  }
});
test("simultaneous instance claims have exactly one OS mutex owner", async () => {
  const root = mkdtempSync(join(tmpdir(), "ideareel-race-lock-"));
  const claims = await Promise.allSettled([
    acquireLease(root),
    acquireLease(root),
  ]);
  try {
    assert.equal(claims.filter((x) => x.status === "fulfilled").length, 1);
    assert.equal(claims.filter((x) => x.status === "rejected").length, 1);
  } finally {
    for (const c of claims) if (c.status === "fulfilled") await c.value();
    rmSync(root, { recursive: true, force: true });
  }
});
