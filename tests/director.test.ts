import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Store } from "../server/store.js";
import { exampleProject } from "../shared/example.js";
import { ProviderSchema } from "../shared/schema.js";
import { direct } from "../server/director.js";
test("director uses one configured request, records usage and rejects invalid or stale results", async () => {
  let content = JSON.stringify({
    scenes: [
      {
        kind: "title",
        title: "有效分镜",
        goal: "明确目标",
        items: [],
        narration: "",
        sources: [],
        dataConfirmed: false,
        durationHint: 12,
      },
    ],
  });
  let calls = 0;
  let during: (() => void) | undefined;
  const remote = createServer(async (req, res) => {
    calls++;
    let body = "";
    for await (const chunk of req) body += chunk;
    assert.equal(JSON.parse(body).model, "fixture-model");
    during?.();
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        choices: [{ message: { content } }],
        usage: { prompt_tokens: 100, completion_tokens: 20 },
      }),
    );
  });
  await new Promise<void>((r) => remote.listen(0, "127.0.0.1", r));
  const root = mkdtempSync(join(tmpdir(), "ideareel-director-"));
  const store = new Store(root);
  store.setSetting("providers", {
    text: ProviderSchema.parse({
      enabled: true,
      model: "fixture-model",
      baseUrl: `http://127.0.0.1:${(remote.address() as { port: number }).port}/v1`,
      inputPrice: 1,
      outputPrice: 2,
    }),
    speech: ProviderSchema.parse({}),
  });
  try {
    const p = store.create(exampleProject());
    const job = store.enqueue(p.id, p.revision, "storyboard", {});
    const ctx = {
      store,
      job,
      signal: new AbortController().signal,
      progress: () => {},
    };
    const next = await direct(ctx, p);
    assert.equal(next.scenes[0].title, "有效分镜");
    assert.equal(next.approved, false);
    assert.equal(calls, 1);
    assert.equal(store.calls(p.id)[0].cost, 0.00014);
    content = "not valid JSON";
    await assert.rejects(
      direct({ ...ctx, job: { ...job, revision: next.revision } }, next),
      /格式无效/,
    );
    assert.equal(store.project(p.id).revision, next.revision);
    content = JSON.stringify({
      scenes: [
        {
          kind: "image",
          title: "恶意来源",
          imageId: crypto.randomUUID(),
          items: [],
          sources: [],
          durationHint: 12,
        },
      ],
    });
    await assert.rejects(
      direct({ ...ctx, job: { ...job, revision: next.revision } }, next),
      /未通过/,
    );
    assert.equal(store.project(p.id).revision, next.revision);
    content = JSON.stringify({
      scenes: [
        {
          kind: "title",
          title: "迟到结果",
          items: [],
          sources: [],
          durationHint: 12,
        },
      ],
    });
    during = () => {
      store.replace({ ...next, title: "用户新编辑" }, next.revision);
    };
    await assert.rejects(
      direct({ ...ctx, job: { ...job, revision: next.revision } }, next),
      /更新/,
    );
    assert.equal(store.project(p.id).title, "用户新编辑");
  } finally {
    remote.closeAllConnections();
    await new Promise<void>((r) => remote.close(() => r()));
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
