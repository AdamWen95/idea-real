import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildApp } from "../server/app.js";
test("local API enforces Host, Origin, write token, optimistic editing and project asset ownership", async () => {
  const root = mkdtempSync(join(tmpdir(), "ideareel-api-"));
  const { app, token } = await buildApp(root);
  const headers = { host: "127.0.0.1:4327", "x-ideareel-token": token };
  try {
    assert.equal(
      (
        await app.inject({
          url: "/api/bootstrap",
          headers: { host: "evil.example" },
        })
      ).statusCode,
      403,
    );
    assert.equal(
      (
        await app.inject({
          url: "/api/bootstrap",
          headers: { ...headers, origin: "https://evil.example" },
        })
      ).statusCode,
      403,
    );
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: "/api/projects",
          headers: { host: headers.host },
          payload: {},
        })
      ).statusCode,
      403,
    );
    const created = await app.inject({
      method: "POST",
      url: "/api/projects",
      headers,
      payload: { example: true },
    });
    assert.equal(created.statusCode, 200);
    const p = created.json();
    const { title, idea, theme, scenes, speech } = p;
    const update = await app.inject({
      method: "PUT",
      url: `/api/projects/${p.id}`,
      headers,
      payload: { title, idea, theme, scenes, speech, revision: 1 },
    });
    assert.equal(update.statusCode, 200);
    assert.equal(
      (
        await app.inject({
          method: "PUT",
          url: `/api/projects/${p.id}`,
          headers,
          payload: { title, idea, theme, scenes, speech, revision: 1 },
        })
      ).statusCode,
      409,
    );
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: `/api/projects/${p.id}/jobs`,
          headers,
          payload: { revision: 2, kind: "export" },
        })
      ).statusCode,
      400,
    );
    assert.equal(
      (await app.inject({ url: "/api/settings", headers })).json().text.hasKey,
      false,
    );
    assert.equal(
      (
        await app.inject({
          url: "/api/assets/../../package.json/file",
          headers,
        })
      ).statusCode,
      404,
    );
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
