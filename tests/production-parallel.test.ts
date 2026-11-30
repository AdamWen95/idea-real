import test from "node:test";
import assert from "node:assert/strict";
import { fixture, brief } from "./helpers/director.js";
import { DirectorService } from "../server/agent/service.js";
import { randomUUID } from "node:crypto";
test("separate page authors in one production may coexist, overlapping or unrelated runs cannot", () => {
  const f = fixture(),
    director = new DirectorService(f.store);
  try {
    let p = f.store.project(f.project.id);
    p = f.store.replace(
      {
        ...p,
        approved: true,
        scenes: p.scenes.map((s) => ({
          ...s,
          narration: "测试旁白。",
          audio: {
            hash: "fixture",
            duration: 2,
            clips: [{ assetId: randomUUID(), text: "测试旁白。", duration: 2 }],
          },
        })),
      },
      p.revision,
    );
    const parentId = randomUUID(),
      create = (ids: string[], parent = parentId) =>
        director.create(
          p.id,
          {
            requestId: randomUUID(),
            revision: p.revision,
            brief,
            budget: { maxCalls: 0, maxOutputTokens: 4096 },
            fromApproved: true,
            visualSceneIds: ids,
          },
          { parentId: parent, mode: "page" },
        );
    const first = create([p.scenes[0].id]);
    assert.doesNotThrow(() => create([p.scenes[1].id]));
    assert.doesNotThrow(() =>
      director.records.save({ ...first, status: "running" }),
    );
    assert.throws(() => create([p.scenes[0].id]), /已有导演/);
    assert.throws(() => create([p.scenes[2].id], randomUUID()), /已有导演/);
  } finally {
    f.clean();
  }
});
