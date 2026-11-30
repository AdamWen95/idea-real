import test from "node:test";
import assert from "node:assert/strict";
import { fixture, brief } from "./helpers/director.js";
import {
  creationDefaults,
  saveCreationDefaults,
} from "../server/creation-defaults.js";
import { ProductionRecords } from "../server/production/records.js";
import { SpeechProviderSchema } from "../shared/schema.js";

test("creation preferences persist and new runs snapshot pace without changing old ones", () => {
  const f = fixture();
  try {
    assert.deepEqual(creationDefaults(f.store), {
      speechMode: "local",
      playbackRate: 1,
    });
    const records = new ProductionRecords(f.store),
      input = {
        requestId: crypto.randomUUID(),
        revision: f.project.revision,
        brief,
        budget: { maxCalls: 0 },
      },
      old = records.create(f.project.id, input);
    records.patch(old.id, { status: "cancelled" });
    assert.throws(
      () =>
        saveCreationDefaults(f.store, {
          speechMode: "cloud",
          playbackRate: 1.2,
        }),
      /云端/,
    );
    const settings = f.store.setting<any>("providers");
    f.store.setSetting("providers", {
      ...settings,
      speech: SpeechProviderSchema.parse({
        enabled: true,
        protocol: "dashscope",
        baseUrl: "https://dashscope.aliyuncs.com/api/v1",
        model: "qwen3-tts-flash",
        voice: "Cherry",
      }),
    });
    f.store.setSetting("key.speech", "synthetic-protected-reference");
    saveCreationDefaults(f.store, { speechMode: "cloud", playbackRate: 1.2 });
    assert.deepEqual(creationDefaults(f.store), {
      speechMode: "cloud",
      playbackRate: 1.2,
    });
    const next = records.create(f.project.id, {
      ...input,
      requestId: crypto.randomUUID(),
    });
    assert.equal(next.defaultPlaybackRate, 1.2);
    assert.equal(records.get(old.id).defaultPlaybackRate, 1);
    assert.throws(() =>
      saveCreationDefaults(f.store, { speechMode: "cloud", playbackRate: 3 }),
    );
  } finally {
    f.clean();
  }
});
