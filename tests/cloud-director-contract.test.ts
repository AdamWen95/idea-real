import test from "node:test";
import assert from "node:assert/strict";
import { fixture, brief } from "./helpers/director.js";
import { DirectorService } from "../server/agent/service.js";
import {
  checkSpokenDuration,
  guideForNarration,
} from "../server/agent/timing.js";
import { createProject } from "../server/create-project.js";
import { Store } from "../server/store.js";
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
test("1.2 output pace uses 72 source seconds for a 60 second film", () => {
  const f = fixture();
  try {
    const p = f.store.replace(
      {
        ...f.project,
        approved: true,
        scenes: f.project.scenes
          .slice(0, 5)
          .map((s) => ({
            ...s,
            narration: "测试",
            audio: {
              hash: "fixture",
              duration: 14,
              clips: [
                {
                  assetId: crypto.randomUUID(),
                  text: "测试",
                  samples: 672000,
                  duration: 14,
                },
              ],
            },
          })),
      },
      1,
    );
    const director = new DirectorService(f.store);
    let r = director.create(p.id, {
      requestId: crypto.randomUUID(),
      revision: p.revision,
      brief,
      budget: { maxCalls: 0 },
    });
    r = director.records.save({ ...r, phase: "narration", playbackRate: 1.2 });
    const guide = guideForNarration(director.records, r);
    assert.equal(guide.narrationGuide!.targetSeconds, 72);
    const result = checkSpokenDuration(
      director.records,
      { ...guide, phase: "visuals" },
      p,
      "speech",
    );
    assert.equal(result.timingReport!.state, "within");
    assert.equal(result.timingRepairs, undefined);
  } finally {
    f.clean();
  }
});
test("idea creation is idempotent, retains full Chinese text, and uses saved cloud defaults", () => {
  const f = fixture();
  try {
    f.store.setSetting("creation.defaults", {
      speechMode: "cloud",
      playbackRate: 1.2,
    });
    const input = {
      requestId: crypto.randomUUID(),
      idea: "中文资料。".repeat(1000),
      title: "新的想法",
    };
    const p = createProject(f.store, input);
    assert.equal(p.idea, input.idea);
    assert.equal(p.speech.mode, "cloud");
    assert.equal(createProject(f.store, input).id, p.id);
    assert.throws(
      () => createProject(f.store, { ...input, idea: "不同想法" }),
      /已|请求/,
    );
    assert.equal(f.store.calls(p.id).length, 0);
  } finally {
    f.clean();
  }
});
test("v11 upgrade creates raw-speech cache while preserving projects, settings and rollback backup", () => {
  const f = fixture(),
    root = f.store.root;
  const prior = f.store.db.prepare("SELECT * FROM projects").all();
  f.store.setSetting("key.speech", "encrypted-test-reference");
  f.store.db.exec("DROP TABLE speech_responses;PRAGMA user_version=11");
  f.store.close();
  const upgraded = new Store(root);
  try {
    assert.equal(
      upgraded.db.prepare("PRAGMA user_version").get()!.user_version,
      13,
    );
    assert.deepEqual(
      upgraded.db.prepare("SELECT * FROM projects").all(),
      prior,
    );
    assert.equal(upgraded.setting("key.speech"), "encrypted-test-reference");
    assert.deepEqual(upgraded.db.prepare("PRAGMA foreign_key_check").all(), []);
    const file = readdirSync(join(root, "backups")).find((x) =>
      x.startsWith("v11-before-v13-"),
    )!;
    const backup = new DatabaseSync(join(root, "backups", file), {
      readOnly: true,
    });
    assert.equal(backup.prepare("PRAGMA user_version").get()!.user_version, 11);
    backup.close();
  } finally {
    upgraded.close();
    rmSync(root, { recursive: true, force: true });
  }
});
