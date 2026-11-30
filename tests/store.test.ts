import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { Store } from "../server/store.js";
import { SceneSchema } from "../shared/schema.js";
test("revision conflicts retain the winning edit, jobs reject duplicates and recover after restart", () => {
  const root = mkdtempSync(join(tmpdir(), "ideareel-test-"));
  let s = new Store(root);
  try {
    const p = s.create({
      title: "中文项目",
      scenes: [
        SceneSchema.parse({ id: randomUUID(), kind: "title", title: "第一页" }),
      ],
    });
    const input = {
      title: "修改",
      idea: p.idea,
      theme: p.theme,
      scenes: p.scenes,
      speech: p.speech,
    };
    s.update(p.id, 1, input);
    assert.throws(() => s.update(p.id, 1, { ...input, title: "过期" }), /更新/);
    assert.equal(s.project(p.id).title, "修改");
    const j = s.enqueue(p.id, 2, "speech", {});
    assert.throws(() => s.enqueue(p.id, 2, "speech", {}), /已有任务/);
    j.status = "running";
    s.saveJob(j);
    s.close();
    s = new Store(root);
    s.recover();
    assert.equal(s.job(j.id).status, "interrupted");
    assert.equal(s.project(p.id).revision, 2);
  } finally {
    s.close();
    rmSync(root, { recursive: true, force: true });
  }
});
