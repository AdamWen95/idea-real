import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buildApp } from "../server/app.js";
import { brief } from "./helpers/director.js";
test("director HTTP actions require write credentials, validate schemas and reject stale versions", async () => {
  const root = mkdtempSync(join(tmpdir(), "ideareel-agent-api-"));
  const { app, token, director, store } = await buildApp(root);
  const headers = { host: "127.0.0.1:4327", "x-ideareel-token": token };
  try {
    const p = store.create({
      title: "API 验收",
      scenes: [{ id: crypto.randomUUID(), kind: "title", title: "初始" }],
    });
    const payload = {
      requestId: crypto.randomUUID(),
      revision: 1,
      brief,
      budget: { maxCalls: 0, maxOutputTokens: 1024 },
    };
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: `/api/projects/${p.id}/director`,
          headers: { host: headers.host },
          payload,
        })
      ).statusCode,
      403,
    );
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: `/api/projects/${p.id}/director`,
          headers: { ...headers, origin: "https://evil.example" },
          payload,
        })
      ).statusCode,
      403,
    );
    const response = await app.inject({
      method: "POST",
      url: `/api/projects/${p.id}/director`,
      headers,
      payload,
    });
    assert.equal(response.statusCode, 200);
    const r = response.json();
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: `/api/projects/${p.id}/director`,
          headers,
          payload,
        })
      ).json().id,
      r.id,
    );
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: `/api/director/runs/${r.id}/budget`,
          headers,
          payload: {
            version: r.version,
            budget: { maxCalls: 999, maxOutputTokens: 1024 },
          },
        })
      ).statusCode,
      400,
    );
    const next = await app.inject({
      method: "POST",
      url: `/api/director/runs/${r.id}/budget`,
      headers,
      payload: {
        version: r.version,
        budget: { maxCalls: 1, maxOutputTokens: 1024 },
      },
    });
    assert.equal(next.statusCode, 200);
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: `/api/director/runs/${r.id}/cancel`,
          headers,
          payload: { version: r.version },
        })
      ).statusCode,
      409,
    );
    const roles = await app.inject({
      method: "PUT",
      url: "/api/director/roles",
      headers,
      payload: { director: { model: "", tools: true, apiKey: "must-reject" } },
    });
    assert.equal(roles.statusCode, 400);
    const settings = await app.inject({ url: "/api/director/roles", headers });
    assert.equal(settings.json().director.tools, false);
    assert.equal(director.records.attempts(r.id).length, 0);
    const detail = (
      await app.inject({ url: `/api/director/runs/${r.id}`, headers })
    ).json();
    assert.equal(detail.events.length, 2);
    assert.ok(detail.events[1].sequence > detail.events[0].sequence);
    assert.equal(
      director.records.history(r.id, detail.events[0].sequence).length,
      1,
    );
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
