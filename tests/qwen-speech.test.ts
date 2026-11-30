import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type RequestListener } from "node:http";
import { SpeechProviderSchema } from "../shared/schema.js";
import { qwenSpeech } from "../server/qwen-speech.js";
import { callProvider } from "../server/calls.js";
import { fixture } from "./helpers/director.js";
import { getSettings, publicSettings } from "../server/settings.js";

const event = (data: unknown) => `data: ${JSON.stringify(data)}\r\n\r\n`;
async function mock(handler: RequestListener) {
  const server = createServer(handler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const config = SpeechProviderSchema.parse({
    enabled: true,
    protocol: "dashscope",
    baseUrl: `http://127.0.0.1:${(server.address() as any).port}/api/v1`,
    model: "qwen3-tts-flash",
    voice: "Cherry",
    inputPrice: 80,
    currency: "CNY",
  });
  return {
    server,
    config,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}
test("Qwen stream joins PCM chunks and retains request ID and provider character count", async () => {
  let count = 0;
  const pcm = Buffer.from([1, 0, 2, 0, 3, 0, 4, 0]);
  const remote = await mock(async (req, res) => {
    count++;
    assert.equal(
      req.url,
      "/api/v1/services/aigc/multimodal-generation/generation",
    );
    assert.equal(req.headers["x-dashscope-sse"], "enable");
    let raw = "";
    for await (const chunk of req) raw += chunk;
    assert.deepEqual(JSON.parse(raw), {
      model: "qwen3-tts-flash",
      input: { text: "你好", voice: "Cherry", language_type: "Chinese" },
    });
    res.writeHead(200, { "content-type": "text/event-stream" });
    const stream =
      event({
        request_id: "fixture-qwen-1",
        output: {
          audio: { data: pcm.subarray(0, 4).toString("base64") },
          finish_reason: null,
        },
      }) +
      event({
        request_id: "fixture-qwen-1",
        output: {
          audio: { data: pcm.subarray(4).toString("base64") },
          finish_reason: null,
        },
      }) +
      event({
        request_id: "fixture-qwen-1",
        output: {
          audio: {
            data: "",
            url: "https://must-not-be-fetched.invalid/audio.wav",
          },
          finish_reason: "stop",
        },
        usage: { characters: 2 },
      });
    for (let i = 0; i < stream.length; i += 7)
      res.write(stream.slice(i, i + 7));
    res.end();
  });
  try {
    const r = await qwenSpeech(
      remote.config,
      "synthetic-secret",
      "你好",
      new AbortController().signal,
    );
    assert.equal(count, 1);
    assert.equal(r.requestId, "fixture-qwen-1");
    assert.equal(r.characters, 2);
    assert.equal(r.data.toString("ascii", 0, 4), "RIFF");
    assert.equal(r.data.readUInt32LE(24), 24000);
    assert.deepEqual(r.data.subarray(44), pcm);
  } finally {
    await remote.close();
  }
});
test("Qwen failures never retry, suppress provider secrets, and unfinished streams are uncertain", async () => {
  let mode = "auth",
    count = 0;
  const remote = await mock((_req, res) => {
    count++;
    if (mode === "auth") {
      res.writeHead(401, { "x-request-id": "fixture-auth" });
      res.end("synthetic-secret");
    } else if (mode === "rate") {
      res.writeHead(429);
      res.end("synthetic-secret");
    } else if (mode === "timeout") {
      return;
    } else {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(
        event({
          request_id: "fixture-stream",
          output: {
            audio: { data: mode === "bad" ? "invalid!" : "AAAA" },
            finish_reason: mode === "bad" ? "stop" : null,
          },
        }),
      );
    }
  });
  try {
    for (const [next, code] of [
      ["auth", "PROVIDER_HTTP"],
      ["rate", "PROVIDER_HTTP"],
      ["bad", "PROVIDER_INVALID"],
      ["truncated", "PROVIDER_UNCERTAIN"],
      ["timeout", "PROVIDER_UNCERTAIN"],
    ]) {
      mode = next;
      const before = count;
      await assert.rejects(
        qwenSpeech(
          remote.config,
          "synthetic-secret",
          "测试",
          new AbortController().signal,
          30,
        ),
        (e: any) => {
          assert.equal(e.code, code);
          assert.doesNotMatch(e.message, /synthetic-secret/);
          return true;
        },
      );
      assert.equal(count, before + 1);
    }
    const before = count;
    await assert.rejects(
      qwenSpeech(
        remote.config,
        "synthetic-secret",
        "字".repeat(601),
        new AbortController().signal,
      ),
      /600/,
    );
    assert.equal(count, before);
  } finally {
    await remote.close();
  }
});
test("Qwen call ledger uses reported characters including zero and preserves legacy provider defaults", async () => {
  const f = fixture();
  let chars = 3;
  const remote = await mock((_req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(
      event({
        request_id: "fixture-ledger",
        output: {
          audio: { data: Buffer.alloc(480).toString("base64") },
          finish_reason: "stop",
        },
        usage: { characters: chars },
      }),
    );
  });
  try {
    assert.equal(getSettings(f.store).speech.protocol, "openai-speech");
    assert.equal(publicSettings(f.store).speech.hasKey, false);
    for (const value of [3, 0]) {
      chars = value;
      const job = f.store.enqueue(
        f.project.id,
        f.project.revision,
        "speech",
        {},
      );
      const data = await callProvider(
        {
          store: f.store,
          job,
          signal: new AbortController().signal,
          progress() {},
        },
        "speech",
        remote.config,
        "synthetic-secret",
        { input: "测试文本" },
        4,
      );
      assert.ok(Buffer.isBuffer(data));
      const call = f.store.calls(f.project.id).find((x) => x.jobId === job.id)!;
      assert.equal(call.status, "completed");
      assert.equal(call.characters, value);
      assert.equal(call.cost, (value * 80) / 1e6);
      assert.equal(call.requestId, "fixture-ledger");
      assert.doesNotMatch(JSON.stringify(call), /synthetic-secret/);
      f.store.saveJob({ ...job, status: "completed" });
    }
  } finally {
    await remote.close();
    f.clean();
  }
});
