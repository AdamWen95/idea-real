import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { fixture, tool, brief } from "./helpers/director.js";
import { DirectorService } from "../server/agent/service.js";
import { VisualRenderer } from "../server/visuals/render.js";
import { ProductionService } from "../server/production/service.js";
test("production planner retries invalid bounded fields within the same ledger", async () => {
  const f = fixture();
  let calls = 0;
  const director = new DirectorService(f.store, {
      key: async () => "",
      request: async () => {
        calls++;
        return {
          data: tool("propose_storyboard", {
            summary: "模拟提案",
            scenes: [
              {
                kind: "title",
                title: "主题",
                goal: calls === 1 ? "长".repeat(101) : "明确目标",
                items: [],
                sources: [],
              },
            ],
          }),
        };
      },
    }),
    renderer = new VisualRenderer(f.store, {
      events: new EventEmitter(),
    } as any),
    production = new ProductionService(
      f.store,
      director,
      {} as any,
      renderer,
      {} as any,
    );
  try {
    const r = production.create(f.project.id, {
      requestId: randomUUID(),
      revision: f.project.revision,
      brief,
      budget: { maxCalls: 3, maxOutputTokens: 4096, totalOutputTokens: 12288 },
    });
    production.start(r.id, r.version);
    for (
      let i = 0;
      i < 100 && production.records.get(r.id).status === "running";
      i++
    )
      await new Promise((r) => setTimeout(r, 5));
    assert.equal(production.records.get(r.id).status, "awaiting_approval");
    assert.equal(calls, 2);
    assert.equal(production.records.attempts(r.id).length, 2);
  } finally {
    await production.stop();
    await director.stop();
    f.clean();
  }
});
test("planning child and parent link are atomic; proposal stops for exact user approval", async () => {
  const f = fixture();
  let calls = 0;
  const director = new DirectorService(f.store, {
    key: async () => "",
    request: async () => {
      calls++;
      return {
        data: tool("propose_storyboard", {
          summary: "模拟分镜提案",
          scenes: Array.from({ length: 5 }, (_, i) => ({
            kind: "title",
            title: `测试第${i + 1}页`,
            goal: "解释一个步骤",
            durationHint: 18,
            items: [],
            sources: [],
          })),
        }),
      };
    },
  });
  const renderer = new VisualRenderer(f.store, {
      events: new EventEmitter(),
    } as any),
    production = new ProductionService(
      f.store,
      director,
      {} as any,
      renderer,
      {} as any,
    );
  try {
    const r = production.create(f.project.id, {
      requestId: randomUUID(),
      revision: f.project.revision,
      brief,
      budget: { maxCalls: 2, maxOutputTokens: 4096, totalOutputTokens: 8192 },
      vision: false,
    });
    production.start(r.id, r.version);
    for (
      let i = 0;
      i < 100 && production.records.get(r.id).status === "running";
      i++
    )
      await new Promise((r) => setTimeout(r, 5));
    const done = production.records.get(r.id);
    assert.equal(done.status, "awaiting_approval");
    assert.equal(calls, 1);
    assert.equal(production.records.attempts(r.id).length, 1);
    assert.ok(done.plannerId);
    assert.ok(
      production.records
        .children(r.id)
        .some((x) => x.childId === done.plannerId),
    );
    assert.equal(f.store.project(f.project.id).revision, f.project.revision);
  } finally {
    await production.stop();
    await director.stop();
    f.clean();
  }
});
