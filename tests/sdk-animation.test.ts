import test from "node:test";
import assert from "node:assert/strict";
import { createSDK } from "../sandbox/runtime/sdk.mjs";
import { fakeCanvas } from "./helpers/canvas.js";
const cueId = "cue-" + "a".repeat(24),
  cues = [
    {
      id: cueId,
      sceneId: "s",
      assetId: "a",
      text: "出现并移动。",
      startSample: 48001,
      endSample: 96001,
      sceneStartSample: 0,
      sampleRate: 48000,
    },
  ];
const actions = [
  {
    id: "show",
    target: "circle",
    label: "出现",
    kind: "reveal",
    enabled: true,
    startFrame: 31,
    endFrame: 61,
  },
];
test("SDK voice actions use the same frame at linear play, random seeks and fresh engine construction", () => {
  const draw = (time: number) => {
    const engine = createSDK(fakeCanvas(), 17, cues, { actions });
    engine.begin(time);
    engine.api.reveal("show", () => engine.api.circle(200, 200, 20));
    const metrics = engine.metrics();
    return { state: engine.api.action("show"), metrics };
  };
  assert.equal(draw(1).state.progress, 0);
  assert.equal(draw(31 / 30).state.started, true);
  assert.equal(draw(46 / 30).state.progress, 0.5);
  assert.equal(draw(61 / 30).state.progress, 1);
  const engine = createSDK(fakeCanvas(), 17, cues, { actions });
  for (const t of [2.5, 1, 46 / 30, 0, 61 / 30]) {
    engine.begin(t);
    engine.api.reveal("show", () => engine.api.circle(200, 200, 20));
    assert.deepEqual(engine.metrics(), draw(t).metrics);
  }
  assert.equal(engine.api.cueStart(cueId), 31 / 30);
  assert.equal(engine.api.cueEnd(cueId, -1), 2);
});
test("integer counters reach their final displayed value only on the declared end frame", () => {
  const engine = createSDK(fakeCanvas(), 1, cues, { actions });
  engine.begin(60 / 30);
  assert.equal(engine.api.count("show", 0, 3, { integer: true }), 2);
  assert.equal(engine.api.count("show", 3, 0, { integer: true }), 1);
  engine.begin(61 / 30);
  assert.equal(engine.api.count("show", 0, 3, { integer: true }), 3);
  assert.equal(engine.api.count("show", 3, 0, { integer: true }), 0);
});
test("disabled actions do not draw, missing IDs fail, and motion/count/camera helpers derive from declared progress", () => {
  const input = [
    ...actions,
    {
      id: "off",
      target: "hidden",
      label: "停用",
      kind: "draw",
      enabled: false,
      startFrame: 0,
      endFrame: 0,
    },
  ];
  const engine = createSDK(fakeCanvas(), 1, cues, { actions: input });
  engine.begin(46 / 30);
  engine.api.reveal("off", () => {
    throw Error("disabled draw executed");
  });
  assert.throws(() => engine.api.action("missing"));
  assert.equal(engine.api.count("show", 8, 12), 10);
  engine.api.move("show", { x: 0, y: 0 }, { x: 100, y: 50 }, () =>
    engine.api.rect(20, 20, 10, 10),
  );
  const rectangle = engine.metrics().find((m) => m.kind === "rect")!;
  assert.equal(rectangle.x, 70);
  assert.equal(rectangle.y, 45);
  assert.throws(() => engine.api.cueStart(cueId, 61));
  assert.throws(() => engine.api.cueEnd("missing"));
});
