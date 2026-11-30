import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { ProviderSchema } from "../shared/schema.js";
import { endpoint, providerRequest } from "../server/providers.js";
test("provider endpoint rejects embedded credentials and preserves configured API prefix", () => {
  const c = ProviderSchema.parse({
    baseUrl: "https://api.example.test/v1/",
    model: "chosen",
    enabled: true,
  });
  assert.equal(
    endpoint(c, "chat/completions"),
    "https://api.example.test/v1/chat/completions",
  );
  assert.throws(
    () =>
      endpoint(
        { ...c, baseUrl: "https://secret@example.test/v1" },
        "chat/completions",
      ),
    /凭据/,
  );
});
test("HTTP provider errors never retry and cannot expose response secrets; timeout is uncertain", async () => {
  let count = 0;
  const server = createServer((req, res) => {
    count++;
    if (req.url === "/slow") {
      setTimeout(() => res.end("{}"), 100);
      return;
    }
    res.writeHead(req.url === "/auth" ? 401 : 429, {
      "content-type": "application/json",
      "x-request-id": "fixture-request-1",
    });
    res.end('{"error":"SECRET-FROM-PROVIDER"}');
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const c = ProviderSchema.parse({
    baseUrl: `http://127.0.0.1:${port}`,
    model: "chosen",
    enabled: true,
  });
  try {
    await assert.rejects(
      providerRequest(
        c,
        "not-a-real-key",
        "rate",
        {},
        new AbortController().signal,
      ),
      (e) => {
        assert.match((e as Error).message, /429/);
        assert.doesNotMatch((e as Error).message, /SECRET/);
        assert.equal(
          (e as { providerRequestId: string }).providerRequestId,
          "fixture-request-1",
        );
        return true;
      },
    );
    assert.equal(count, 1);
    await assert.rejects(
      providerRequest(c, "synthetic", "auth", {}, new AbortController().signal),
      (e) => {
        assert.match((e as Error).message, /401/);
        assert.equal(
          (e as { providerRequestId: string }).providerRequestId,
          "fixture-request-1",
        );
        return true;
      },
    );
    assert.equal(count, 2);
    await assert.rejects(
      providerRequest(
        c,
        "",
        "slow",
        {},
        new AbortController().signal,
        false,
        10,
      ),
      (e) => (e as { code: string }).code === "PROVIDER_UNCERTAIN",
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});
