import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  voices,
  windows,
  saveSettings,
  getKey,
  publicSettings,
} from "../server/settings.js";
import { Store } from "../server/store.js";
import { ProviderSchema } from "../shared/schema.js";
import { probe } from "../server/media.js";
test(
  "Windows runtime enumerates Chinese voices and produces real speech",
  { skip: process.platform !== "win32" },
  async () => {
    const root = mkdtempSync(join(tmpdir(), "ideareel-voice-"));
    try {
      const list = await voices();
      const voice = list.find((v) => v.culture === "zh-CN");
      assert.ok(voice);
      const file = join(root, "test.wav");
      await windows({
        action: "speak",
        voice: voice.name,
        rate: 0,
        text: "你好，这是本地中文配音测试。",
        target: file,
      });
      const info = await probe(file);
      assert.ok(Number(info.format.duration) > 1);
      assert.equal(info.streams[0].codec_type, "audio");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);
test(
  "DPAPI secrets roundtrip without being returned by settings or stored in plaintext",
  { skip: process.platform !== "win32" },
  async () => {
    const root = mkdtempSync(join(tmpdir(), "ideareel-secret-"));
    const store = new Store(root);
    try {
      await saveSettings(store, {
        text: {
          ...ProviderSchema.parse({}),
          apiKey: "synthetic-not-a-real-key-123",
        },
        speech: ProviderSchema.parse({}),
      });
      assert.equal(await getKey(store, "text"), "synthetic-not-a-real-key-123");
      assert.equal(publicSettings(store).text.hasKey, true);
      assert.doesNotMatch(JSON.stringify(publicSettings(store)), /synthetic/);
      assert.ok(
        !readFileSync(join(root, "idea-reel.sqlite-wal")).includes(
          Buffer.from("synthetic-not-a-real-key-123"),
        ),
      );
    } finally {
      store.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);
