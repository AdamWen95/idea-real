import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../server/store.js";
import { JobRunner } from "../server/jobs.js";
import { exampleProject } from "../shared/example.js";
import { normalizeAudio } from "../server/media.js";
import { exportMovie } from "../server/exports.js";
import { assetPath } from "../server/assets.js";
test("queued cancellation prevents execution and invalid audio fails validation", async () => {
  const root = mkdtempSync(join(tmpdir(), "ideareel-jobs-"));
  const store = new Store(root);
  const runner = new JobRunner(store);
  try {
    const p = store.create(exampleProject());
    const job = store.enqueue(p.id, 1, "speech", {});
    runner.cancel(job.id);
    runner.kick();
    assert.equal(store.job(job.id).status, "cancelled");
    assert.equal(store.calls(p.id).length, 0);
    const input = join(root, "bad.wav");
    writeFileSync(input, "This is not audio");
    await assert.rejects(
      normalizeAudio(
        input,
        join(root, "out.wav"),
        new AbortController().signal,
      ),
      /处理失败/,
    );
  } finally {
    await runner.stop();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
test("an already cancelled export does not start a render worker or create output", async () => {
  const root = mkdtempSync(join(tmpdir(), "ideareel-cancel-"));
  const store = new Store(root);
  try {
    const p = store.create(exampleProject());
    p.approved = true;
    p.scenes = p.scenes.slice(0, 1);
    const id = crypto.randomUUID();
    store.addAsset({
      id,
      projectId: p.id,
      name: "fixture",
      kind: "audio",
      mime: "audio/wav",
      size: 3,
      pages: [],
      createdAt: new Date().toISOString(),
    });
    writeFileSync(assetPath(store, id), "bad");
    p.scenes[0].audio = {
      hash: "fixture",
      duration: 1,
      clips: [{ assetId: id, text: "测试", duration: 1 }],
    };
    const job = store.enqueue(p.id, 1, "export", {});
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      exportMovie(
        { store, job, signal: controller.signal, progress: () => {} },
        p,
      ),
      (e) => (e as { code: string }).code === "CANCELLED",
    );
    assert.equal(
      existsSync(join(root, "exports", job.id)),
      false,
      "cancelled work must not spawn and create output",
    );
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
