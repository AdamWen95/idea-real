import test from "node:test";
import assert from "node:assert/strict";
import { nextRender } from "../server/sandbox/scheduling.js";
test("at most two previews, exclusive video and fair video queue", () => {
  const p = { kind: "sandbox-preview", id: "p" } as any,
    v = { kind: "sandbox-video", id: "v" } as any;
  assert.equal(nextRender([p], [p], 2), p);
  assert.equal(nextRender([p], [p, p], 2), undefined);
  assert.equal(nextRender([p], [v], 2), undefined);
  assert.equal(nextRender([v, p], [p], 2), undefined);
  assert.equal(nextRender([v, p], [], 2), v);
  assert.equal(nextRender([p], [p], 1), undefined);
});
