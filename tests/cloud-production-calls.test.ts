import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { fixture, brief } from "./helpers/director.js";
import { SpeechProviderSchema } from "../shared/schema.js";
import { ProductionRecords } from "../server/production/records.js";
import { callProvider } from "../server/calls.js";
import { settleProduction } from "../server/production/budget.js";
import { makeSpeech } from "../server/speech.js";
import { assetPath } from "../server/assets.js";
import { unlink } from "node:fs/promises";

async function setup() {
  const f = fixture();
  let calls = 0,
    broken = false;
  const remote = createServer(async (req, res) => {
    for await (const _ of req) {
    }
    calls++;
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(
      "data: " +
        JSON.stringify({
          request_id: `fixture-${calls}`,
          output: {
            audio: { data: Buffer.alloc(4800).toString("base64") },
            finish_reason: null,
          },
        }) +
        "\n\n",
    );
    if (!broken)
      res.write(
        "data: " +
          JSON.stringify({
            request_id: `fixture-${calls}`,
            output: { audio: { data: "" }, finish_reason: "stop" },
            usage: { characters: 4 },
          }) +
          "\n\n",
      );
    res.end();
  });
  await new Promise<void>((r) => remote.listen(0, "127.0.0.1", r));
  const config = SpeechProviderSchema.parse({
    enabled: true,
    baseUrl: `http://127.0.0.1:${(remote.address() as any).port}/api/v1`,
    protocol: "dashscope",
    model: "qwen3-tts-flash",
    voice: "Cherry",
    inputPrice: 80,
    currency: "CNY",
  });
  f.store.setSetting("providers", {
    text: f.store.setting<any>("providers").text,
    speech: config,
  });
  f.store.setSetting("key.speech", "synthetic-key-reference");
  const p = f.store.replace(
    {
      ...f.project,
      approved: true,
      speech: { mode: "cloud", voice: "", rate: 0 },
      scenes: [
        { ...f.project.scenes[0], narration: "你好。", audio: undefined },
      ],
    },
    f.project.revision,
  );
  const records = new ProductionRecords(f.store),
    r = records.create(p.id, {
      requestId: crypto.randomUUID(),
      revision: p.revision,
      brief,
      budget: {
        maxCalls: 4,
        maxOutputTokens: 4096,
        totalOutputTokens: 8192,
        maxSpeechCalls: 2,
        maxSpeechCharacters: 100,
        maxSpeechCost: 0.008,
      },
      fromApproved: true,
    });
  records.patch(r.id, { status: "running" });
  const job = f.store.enqueue(p.id, p.revision, "speech", {});
  records.link(r.id, job.id, "job");
  const ctx = {
    store: f.store,
    job,
    signal: new AbortController().signal,
    progress: () => {},
  };
  return {
    ...f,
    ctx,
    p,
    records,
    r,
    config,
    get calls() {
      return calls;
    },
    break: () => {
      broken = true;
    },
    async close() {
      remote.closeAllConnections();
      await new Promise<void>((r) => remote.close(() => r()));
      f.clean();
    },
  };
}
test("native response is durable before normalization; a lost audio asset reuses bytes without another paid call", async () => {
  const f = await setup();
  try {
    const p = await makeSpeech(f.ctx, f.p, {
      key: async () => "synthetic-secret",
    });
    assert.equal(f.calls, 1);
    assert.equal(f.records.attempts(f.r.id).length, 1);
    const attempt = f.records.attempts(f.r.id)[0];
    assert.equal(attempt.kind, "speech");
    assert.equal(attempt.characters, 4);
    assert.equal(attempt.cost, 0.00032);
    assert.equal(f.store.calls(f.p.id)[0].id, attempt.id);
    await unlink(assetPath(f.store, p.scenes[0].audio!.clips[0].assetId));
    f.store.saveJob({
      ...f.ctx.job,
      status: "completed",
      result: { revision: p.revision },
    });
    const job = f.store.enqueue(p.id, p.revision, "speech", {});
    f.records.link(f.r.id, job.id, "job");
    const restored = await makeSpeech({ ...f.ctx, job }, p, {
      key: async () => "synthetic-secret",
    });
    assert.ok(restored.scenes[0].audio);
    assert.equal(f.calls, 1);
    assert.equal(f.records.attempts(f.r.id).length, 1);
    assert.ok(
      !JSON.stringify(f.records.attempts(f.r.id)).includes("synthetic-secret"),
    );
  } finally {
    await f.close();
  }
});
test("truncated speech persists one uncertain attempt and blocks further dispatch until explicit reconciliation", async () => {
  const f = await setup();
  try {
    f.break();
    const call = () =>
      callProvider(
        f.ctx,
        "speech",
        f.config,
        "synthetic-secret",
        { input: "你好" },
        2,
        "fingerprint",
      );
    await assert.rejects(
      call(),
      (e) => (e as any).code === "PROVIDER_UNCERTAIN",
    );
    assert.equal(f.calls, 1);
    assert.equal(f.records.attempts(f.r.id)[0].status, "uncertain");
    await assert.rejects(call(), (e) => (e as any).code === "ACK_REQUIRED");
    assert.equal(f.calls, 1);
    settleProduction(f.store, f.records.attempts(f.r.id)[0].id, {
      acknowledgedAt: new Date().toISOString(),
    });
    await assert.rejects(call());
    assert.equal(f.calls, 2);
    assert.equal(f.records.attempts(f.r.id).length, 2);
  } finally {
    await f.close();
  }
});
test("paused parent and changed voice prevent a speech request before reserving or sending", async () => {
  const f = await setup();
  try {
    f.records.patch(f.r.id, { status: "paused" });
    const call = () =>
      callProvider(
        f.ctx,
        "speech",
        f.config,
        "synthetic-secret",
        { input: "你好" },
        2,
        "fingerprint",
      );
    await assert.rejects(
      call(),
      (e) => (e as any).code === "PRODUCTION_STOPPED",
    );
    f.records.patch(f.r.id, { status: "running" });
    f.store.setSetting("providers", {
      text: f.store.setting<any>("providers").text,
      speech: { ...f.config, voice: "another" },
    });
    await assert.rejects(
      call(),
      (e) => (e as any).code === "REVISION_CONFLICT",
    );
    assert.equal(f.calls, 0);
    assert.equal(f.records.attempts(f.r.id).length, 0);
  } finally {
    await f.close();
  }
});
