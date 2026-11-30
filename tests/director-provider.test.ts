import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { DirectorService } from "../server/agent/service.js";
import { fixture, brief, tool } from "./helpers/director.js";
import { providerRequest } from "../server/providers.js";

test("real HTTP adapter validates tool protocol, usage, failed auth, rate limits, malformed data and timeout without retry", async () => {
  const f = fixture();
  let count = 0,
    mode = "ok";
  let requestBody: Record<string, unknown> = {};
  const key = "test-secret-must-never-be-stored";
  const remote = createServer(async (req, res) => {
    count++;
    let raw = "";
    for await (const c of req) raw += c;
    requestBody = JSON.parse(raw);
    assert.equal(req.headers.authorization, `Bearer ${key}`);
    if (mode === "timeout") return;
    if (mode === "401" || mode === "429") {
      res.writeHead(Number(mode));
      res.end(key);
      return;
    }
    if (mode === "malformed") {
      res.end("{broken:" + key);
      return;
    }
    const output = tool("request_user", { message: `请核对 ${key}` });
    if (mode === "parallel")
      output.choices[0].message.tool_calls.push({
        ...output.choices[0].message.tool_calls[0],
        id: crypto.randomUUID(),
      });
    if (mode === "invalid")
      output.choices[0].message.tool_calls[0].function.arguments =
        JSON.stringify({ message: "合法", shell: "rm" });
    res.setHeader("x-request-id", key);
    res.end(
      JSON.stringify({
        ...output,
        usage: { prompt_tokens: 120, completion_tokens: 30 },
      }),
    );
  });
  await new Promise<void>((r) => remote.listen(0, "127.0.0.1", r));
  const settings = f.store.setting<{
    text: Record<string, unknown>;
    speech: unknown;
  }>("providers")!;
  settings.text.baseUrl = `http://127.0.0.1:${(remote.address() as { port: number }).port}/v1`;
  settings.text.inputPrice = 1;
  settings.text.outputPrice = 2;
  f.store.setSetting("providers", settings);
  const service = new DirectorService(f.store, {
    key: async () => key,
    request: (config, secret, suffix, body, signal) =>
      providerRequest(config, secret, suffix, body, signal, false, 60),
  });
  try {
    for (const scenario of [
      "ok",
      "401",
      "429",
      "malformed",
      "parallel",
      "invalid",
      "timeout",
    ]) {
      mode = scenario;
      const r = service.create(f.project.id, {
        requestId: crypto.randomUUID(),
        revision: 1,
        brief,
        budget: { maxCalls: 2, maxOutputTokens: 512 },
      });
      const before = count;
      await service.start(r.id, r.version);
      await service.idle();
      assert.equal(count, before + 1, `${mode} must issue exactly one request`);
      const latest = service.records.get(r.id);
      const attempts = service.records.attempts(r.id);
      assert.equal(attempts.length, 1);
      assert.equal(requestBody.max_completion_tokens, 512);
      assert.equal(requestBody.parallel_tool_calls, false);
      assert.ok(Array.isArray(requestBody.tools));
      if (mode === "ok") {
        assert.equal(latest.status, "awaiting_user");
        assert.equal(latest.message, "请核对 [REDACTED]");
        assert.equal(attempts[0].cost, 0.00018);
      } else if (mode === "invalid")
        assert.equal(latest.status, "awaiting_user");
      else
        assert.equal(
          latest.status,
          mode === "timeout" ? "uncertain" : "failed",
        );
      const stored = JSON.stringify({
        run: latest,
        attempts,
        events: service.records.history(r.id),
      });
      assert.equal(stored.includes(key), false);
      service.pause(r.id, latest.version, true);
    }
  } finally {
    await service.stop();
    remote.closeAllConnections();
    await new Promise<void>((r) => remote.close(() => r()));
    f.clean();
  }
});
