import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers/director.js";
import { ProductionRecords } from "../server/production/records.js";
import {
  reserveProduction,
  settleProduction,
} from "../server/production/budget.js";
import { randomUUID } from "node:crypto";
test("shared budget reserves before parallel children, counts unknown calls and survives recovery", () => {
  const f = fixture();
  try {
    const records = new ProductionRecords(f.store),
      run = records.create(f.project.id, {
        requestId: randomUUID(),
        revision: f.project.revision,
        brief: {
          audience: "初学者",
          conclusion: "理解缓存",
          duration: 90,
          style: "清晰图解",
          constraints: "",
          assetIds: [],
        },
        budget: { maxCalls: 2, maxOutputTokens: 4096, totalOutputTokens: 8192 },
        vision: true,
      });
    records.save({ ...run, status: "running" });
    records.link(run.id, "a", "director");
    records.link(run.id, "b", "quality");
    reserveProduction(f.store, "a", {
      id: "one",
      model: "fixture",
      reservedTokens: 4096,
    });
    reserveProduction(f.store, "b", {
      id: "two",
      model: "fixture",
      reservedTokens: 4096,
    });
    assert.throws(
      () =>
        reserveProduction(f.store, "a", {
          id: "three",
          model: "fixture",
          reservedTokens: 4096,
        }),
      /额度/,
    );
    settleProduction(f.store, "one", { status: "uncertain" });
    new ProductionRecords(f.store).recover();
    assert.equal(records.attempts(run.id).length, 2);
    assert.equal(records.get(run.id).status, "uncertain");
  } finally {
    f.clean();
  }
});
