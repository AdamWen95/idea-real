import test from "node:test";
import { removeProductionTables } from './helpers/legacy.js';
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Store } from "../server/store.js";
import { NarrationRepository } from "../server/narration/repository.js";
import { makeSpeech } from "../server/speech.js";
import { cueTrack } from "../server/cues.js";
import { VisualRepository } from "../server/visuals/repository.js";
test("whole-sentence Windows speech records samples and reuses unchanged sentences after text/rate/delete edits", async () => {
  const root = mkdtempSync(join(tmpdir(), "idea-cue-speech-")),
    store = new Store(root),
    repo = new NarrationRepository(store);
  try {
    let p = store.create({
      title: "逐句语音",
      scenes: [
        {
          id: crypto.randomUUID(),
          kind: "title",
          title: "测试",
          narration: "接收输入，保持完整的一句。处理信息。显示结果。",
        },
      ],
    });
    const synth = async () => {
      p = store.replace({ ...p, approved: true }, p.revision);
      const job = store.enqueue(p.id, p.revision, "speech", {});
      p = await makeSpeech(
        {
          store,
          job,
          signal: new AbortController().signal,
          progress: () => {},
        },
        p,
      );
      store.saveJob({ ...job, status: "completed" });
      return p.scenes[0].audio!.clips;
    };
    const first = await synth();
    assert.equal(first.length, 3);
    assert.equal(first[0].text, "接收输入，保持完整的一句。");
    assert.ok(
      first.every(
        (c) =>
          Number.isSafeInteger(c.samples) && c.duration === c.samples! / 48000,
      ),
    );
    let track = repo.get(p.id, p.scenes[0].id);
    const ids = track.cues.map((c) => c.id);
    p = repo.edit(
      p.id,
      track.sceneId,
      p.revision,
      track.version,
      track.cues.map((c, i) => ({
        ...c,
        text: i === 1 ? "仔细处理刚才输入的信息。" : c.text,
      })),
    ).project;
    const changed = await synth();
    assert.equal(changed[0].assetId, first[0].assetId);
    assert.equal(changed[2].assetId, first[2].assetId);
    assert.notEqual(changed[1].assetId, first[1].assetId);
    assert.deepEqual(
      cueTrack(p).map((c) => c.id),
      ids,
    );
    const { title, idea, theme, scenes, speech } = p;
    p = store.update(p.id, p.revision, {
      title,
      idea,
      theme,
      scenes,
      speech: { ...speech, rate: 1 },
    });
    const faster = await synth();
    assert.deepEqual(
      cueTrack(p).map((c) => c.id),
      ids,
    );
    assert.ok(faster.every((c, i) => c.assetId !== changed[i].assetId));
    track = repo.get(p.id, p.scenes[0].id);
    p = repo.edit(
      p.id,
      track.sceneId,
      p.revision,
      track.version,
      track.cues.filter((_, i) => i !== 1),
    ).project;
    const deleted = await synth();
    assert.deepEqual(
      deleted.map((c) => c.cueId),
      [ids[0], ids[2]],
    );
    assert.equal(deleted[1].assetId, faster[2].assetId);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
test("regenerating one upgraded page preserves all unmodified legacy audio and visual heads", async () => {
  const root = mkdtempSync(join(tmpdir(), "idea-legacy-audio-"));
  let store = new Store(root);
  try {
    let p = store.create({
      title: "旧两页",
      scenes: [0, 1].map((i) => ({
        id: crypto.randomUUID(),
        kind: "title",
        title: "第" + i + "页",
        narration: i ? "右侧页面，保留原来声音。" : "左侧页面，升级语义句子。",
      })),
    });
    const synth = async () => {
      const job = store.enqueue(p.id, p.revision, "speech", {});
      p = await makeSpeech(
        {
          store,
          job,
          signal: new AbortController().signal,
          progress: () => {},
        },
        p,
      );
      store.saveJob({ ...job, status: "completed" });
    };
    await synth();
    p = store.replace(
      {
        ...p,
        scenes: p.scenes.map((s, i) => ({
          ...s,
          audio: {
            ...s.audio!,
            hash: "legacy-" + i,
            clips: s.audio!.clips.map(({ cueId, samples, ...c }) => c),
          },
        })),
      },
      p.revision,
    );
    removeProductionTables(store.db);
    store.db.exec("DROP TABLE quality_events;DROP TABLE quality_attempts;DROP TABLE quality_runs;DROP TABLE narration_versions;PRAGMA user_version=4");
    store.close();
    store = new Store(root);
    const oldPage = JSON.stringify(p.scenes[1]),
      repo = new NarrationRepository(store),
      v = new VisualRepository(store),
      head = v.project(p.id).scenes[1].head;
    const track = repo.get(p.id, p.scenes[0].id);
    p = repo.upgrade(p.id, track.sceneId, p.revision, track.version).project;
    await synth();
    assert.equal(JSON.stringify(p.scenes[1]), oldPage);
    assert.deepEqual(v.project(p.id).scenes[1].head, head);
    assert.equal(v.project(p.id).scenes[1].current, true);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
