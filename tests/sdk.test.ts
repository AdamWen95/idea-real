import test from "node:test";
import assert from "node:assert/strict";
import { createSDK } from "../sandbox/runtime/sdk.mjs";

import { fakeCanvas } from "./helpers/canvas.js";
const box = (node: any) =>
  [node.x, node.y, node.width, node.height].map((n: number) => Math.round(n * 1e6) / 1e6);

test("SDK scales actual drawing and reports the same logical bounds at both resolutions", () => {
  for (const width of [960, 1920]) {
    const canvas = fakeCanvas(width, (width * 9) / 16),
      sdk = createSDK(canvas, 7);
    sdk.begin(2);
    sdk.api.group({ x: 100, y: 80, scale: 2 }, () => sdk.api.rect(10, 20, 30, 40, { radius: 0 }));
    assert.deepEqual(box(sdk.metrics().at(-1)), [120, 120, 60, 80]);
    assert.deepEqual(canvas.calls.filter((c) => c.op === "fillRect").at(-1)?.matrix, [
      width / 960,
      0,
      0,
      width / 960,
      (100 * width) / 1920,
      (80 * width) / 1920,
    ]);
    assert.deepEqual(sdk.api.size, { width: 1920, height: 1080 });
  }
});

test("frame reset makes randomness, component time and metrics independent of seeking", () => {
  const sdk = createSDK(fakeCanvas(), 17, [], {
    components: {
      marker: (d: any, t: number, props: any) => d.rect(t * 10, props.y, 10, 10),
    },
  });
  const sample = (time: number) => {
    sdk.begin(time);
    sdk.api.component("marker", { y: sdk.api.random() * 10 });
    return sdk.metrics();
  };
  const first = sample(2);
  sample(5);
  assert.deepEqual(sample(2), first);
  assert.equal(first[0].x, 20);
  assert.throws(() => sdk.api.component("toString", {}), /component/i);
});

test("transforms, clipping and opacity restore after failure and report screen coordinates", () => {
  const canvas = fakeCanvas(),
    sdk = createSDK(canvas, 1);
  sdk.begin();
  assert.throws(
    () =>
      sdk.api.group({ x: 100, opacity: 0.25 }, () => {
        sdk.api.clip({ x: 0, y: 0, width: 20, height: 20 }, () => {
          sdk.api.rect(10, 10, 30, 30);
          throw Error("expected");
        });
      }),
    /expected/,
  );
  sdk.api.rect(0, 0, 10, 10, { radius: 0 });
  const [clipped, plain] = sdk.metrics();
  assert.deepEqual(box(clipped), [110, 10, 30, 30]);
  assert.equal(clipped.clipped, true);
  assert.deepEqual(box(plain), [0, 0, 10, 10]);
  assert.equal(canvas.calls.filter((c) => c.op === "fillRect").at(-1)?.alpha, 1);
  sdk.api.group({ rotate: Math.PI / 2 }, () => sdk.api.rect(10, 20, 30, 40));
  assert.deepEqual(box(sdk.metrics().at(-1)), [-60, 10, 40, 30]);
  sdk.api.camera({ x: 100, y: 50, zoom: 2 }, () => sdk.api.circle(110, 60, 5));
  assert.deepEqual(box(sdk.metrics().at(-1)), [10, 10, 20, 20]);
});

test("nested drawing and per-frame element budget are bounded and recoverable", () => {
  const sdk = createSDK(fakeCanvas(), 1);
  const nest = (n: number): void =>
    n ? sdk.api.group({}, () => nest(n - 1)) : sdk.api.rect(0, 0, 1, 1);
  sdk.begin();
  nest(8);
  assert.throws(() => nest(9), /nest|depth/i);
  sdk.begin();
  for (let i = 0; i < 2000; i++) sdk.api.rect(0, 0, 1, 1);
  assert.throws(() => sdk.api.circle(0, 0, 1), /element|node/i);
  sdk.api.clear();
  assert.equal(sdk.metrics().length, 0);
  assert.throws(() => sdk.api.circle(0, 0, 1), /element|node/i);
  sdk.begin();
  sdk.api.rect(0, 0, 1, 1);
  assert.equal(sdk.metrics().length, 1);
});

test("invalid numeric values are rejected before Canvas can silently retain stale state", () => {
  const sdk = createSDK(fakeCanvas(), 1);
  for (const action of [
    () => sdk.api.rect(0, 0, -1, 1),
    () => sdk.api.circle(0, 0, -1),
    () => sdk.api.line(0, 0, 1, 1, { width: NaN }),
    () => sdk.api.text("x", 0, 0, { size: Infinity }),
    () => sdk.api.text("x", 0, 0, { weight: NaN }),
    () => sdk.api.group({ opacity: -1 }, () => {}),
    () => sdk.api.group({ scale: 0 }, () => {}),
    () => sdk.api.camera({ zoom: 0 }, () => {}),
    () => sdk.begin(NaN),
  ])
    assert.throws(action);
  assert.throws(() => createSDK(fakeCanvas(100, 100), 1), /aspect|16:9/i);
  sdk.begin();
  sdk.api.rect(0, 0, 0, 0);
  assert.equal(sdk.metrics()[0].width, 0);
});

test("paragraph wraps by measured width, honors newline and refuses silent truncation", () => {
  const canvas = fakeCanvas(),
    sdk = createSDK(canvas, 1);
  sdk.begin();
  sdk.api.paragraph("甲乙丙丁\n戊己", 10, 20, 20, { size: 20, lineHeight: 30, maxLines: 3 });
  assert.deepEqual(
    canvas.calls.filter((c) => c.op === "fillText").map((c) => c.args.slice(0, 3)),
    [
      ["甲乙", 10, 20],
      ["丙丁", 10, 50],
      ["戊己", 10, 80],
    ],
  );
  const before = sdk.metrics().length;
  assert.throws(
    () => sdk.api.paragraph("甲乙丙丁", 0, 0, 20, { size: 20, maxLines: 1 }),
    /line|overflow/i,
  );
  assert.equal(sdk.metrics().length, before);
  assert.throws(() => sdk.api.paragraph("甲", 0, 0, 2, { size: 20 }), /width|overflow/i);
});

test("registered decoded images support contain and cover without URL loading", () => {
  const canvas = fakeCanvas(),
    image = { width: 200, height: 100 },
    registry = { photo: image };
  const sdk = createSDK(canvas, 1, [], { images: registry });
  sdk.begin();
  sdk.api.image("photo", 10, 20, 100, 100, { fit: "contain" });
  assert.deepEqual(canvas.calls.filter((c) => c.op === "drawImage").at(-1)?.args, [
    image,
    10,
    45,
    100,
    50,
  ]);
  assert.deepEqual(box(sdk.metrics().at(-1)), [10, 45, 100, 50]);
  sdk.api.image("photo", 10, 20, 100, 100, { fit: "cover" });
  assert.deepEqual(canvas.calls.filter((c) => c.op === "drawImage").at(-1)?.args, [
    image,
    50,
    0,
    100,
    100,
    10,
    20,
    100,
    100,
  ]);
  for (const id of ["https://outside/image.png", "toString", "missing"])
    assert.throws(() => sdk.api.image(id, 0, 0, 10, 10), /registered|image/i);
  assert.throws(() =>
    createSDK(fakeCanvas(), 1, [], { images: { bad: { width: Infinity, height: 1 } } }),
  );
});

test("paths and arrow connectors validate geometry and emit useful logical bounds", () => {
  const OriginalPath = globalThis.Path2D;
  globalThis.Path2D = class {
    constructor(public source: string) {}
  } as any;
  try {
    const sdk = createSDK(fakeCanvas(), 1);
    sdk.begin();
    sdk.api.path("M10 20h30v40z", { fill: "#fff" });
    assert.deepEqual(box(sdk.metrics()[0]), [10, 20, 30, 40]);
    assert.throws(() => sdk.api.path("M0 0 LNaN 20", {}), /path|number/i);
    assert.throws(() => sdk.api.path("M0 0 L1e999 20", {}), /path|number|coordinate/i);
    sdk.api.connector(100, 100, 200, 100, { headSize: 10 });
    const bounds = sdk.metrics().slice(1);
    assert.ok(bounds.some((n) => n.x <= 190 && n.x + n.width >= 200 && n.height > 0));
  } finally {
    globalThis.Path2D = OriginalPath;
  }
});

test("code preserves indentation and formula draws structured fraction and scripts", () => {
  const canvas = fakeCanvas(),
    sdk = createSDK(canvas, 1);
  sdk.begin();
  sdk.api.code("a()\n  b()", 10, 20, 300, { size: 20 });
  assert.ok(canvas.calls.some((c) => c.op === "fillText" && c.args[0] === "  b()"));
  sdk.api.formula({ fraction: { numerator: "a", denominator: "b" } }, 100, 200, { size: 40 });
  sdk.api.formula({ base: "x", sup: "2", sub: "i" }, 300, 200, { size: 40 });
  const texts = canvas.calls.filter((c) => c.op === "fillText");
  const a = texts.find((c) => c.args[0] === "a")!,
    b = texts.find((c) => c.args[0] === "b")!;
  assert.ok(a.args[2] < b.args[2]);
  assert.ok(
    texts.find((c) => c.args[0] === "2")!.args[2] < texts.find((c) => c.args[0] === "x")!.args[2],
  );
  assert.throws(() => sdk.api.formula({ latex: "\\input{secret}" }, 0, 0), /formula|expression/i);
});

test("style contracts affect typography, geometry and strokes and cannot be mutated", () => {
  const scenes = ["whiteboard", "tech", "warm"].map((style) => {
    const canvas = fakeCanvas(),
      sdk = createSDK(canvas, 42, [], { style });
    sdk.begin();
    sdk.api.text("主题", 50, 100);
    sdk.api.line(0, 0, 200, 100);
    return { canvas, sdk };
  });
  assert.equal(new Set(scenes.map(({ sdk }) => sdk.api.theme.fontFamily)).size, 3);
  assert.ok(scenes[1].sdk.api.theme.gridSize > 0);
  assert.ok(scenes[2].sdk.api.theme.jitter > 0);
  assert.throws(() => {
    scenes[0].sdk.api.theme.colors.ink = "red";
  });
  assert.ok(scenes[2].canvas.calls.some((c) => c.op === "quadraticCurveTo"));
});

test("caption is a trusted bottom overlay independent of scene transforms", () => {
  const canvas = fakeCanvas(),
    sdk = createSDK(canvas, 1);
  sdk.begin();
  sdk.api.group({ x: 2000, opacity: 0 }, () => sdk.api.rect(1, 1, 10, 10));
  sdk.caption("旁白字幕");
  const caption = sdk.metrics().find((n) => n.kind === "caption")!;
  assert.ok(caption.y >= 900 && caption.y + caption.height <= 1080);
  const text = canvas.calls.filter((c) => c.op === "fillText").at(-1)!;
  assert.equal(text.alpha, 1);
  assert.deepEqual(text.matrix, [1, 0, 0, 1, 0, 0]);
  assert.equal(sdk.api.caption, undefined);
});

test("clear discards obscured metrics and drawing callbacks cannot reset an active group", () => {
  const sdk = createSDK(fakeCanvas(), 1);
  sdk.begin();
  sdk.api.rect(0, 0, 10, 10);
  sdk.api.clear();
  sdk.api.circle(20, 20, 5);
  assert.equal(sdk.metrics().length, 1);
  assert.equal(sdk.metrics()[0].kind, "circle");
  assert.throws(() => sdk.api.group({}, () => sdk.api.clear()), /root|scope/i);
  assert.throws(() => sdk.api.group({}, async () => {}), /synchronous/i);
});

test("component input snapshots and cue timings cannot be mutated by a caller", () => {
  const cue = {
    id: "cue-a",
    startSample: 96000,
    endSample: 144000,
    sceneStartSample: 48000,
    sampleRate: 48000,
  };
  const original = { position: { x: 25 } },
    parts: Record<string, any> = {
      shape: (d: any, _t: number, props: any) => {
        assert.throws(() => {
          props.position.x = 999;
        });
        d.rect(props.position.x, 0, 10, 10);
      },
    };
  const sdk = createSDK(fakeCanvas(), 1, [cue], { components: parts });
  parts.shape = () => {
    throw Error("registry changed");
  };
  cue.startSample = 0;
  sdk.begin();
  sdk.api.component("shape", original);
  assert.equal(original.position.x, 25);
  assert.deepEqual(box(sdk.metrics()[0]), [25, 0, 10, 10]);
  assert.equal(sdk.api.cue("cue-a").start, 1);
  assert.equal(sdk.api.cue("cue-a").end, 2);
  assert.throws(() => {
    sdk.api.cue("cue-a").start = 999;
  });
  assert.throws(() => createSDK(fakeCanvas(), 1, [{ ...cue, startSample: 48000.5 }]), /sample/i);
});

test("chart labels are measured before rendering and an overflowing label leaves no partial chart", () => {
  const canvas = fakeCanvas(),
    sdk = createSDK(canvas, 1);
  const actualMeasure = canvas.ctx.measureText;
  canvas.ctx.measureText = function (value: string) {
    const measured = actualMeasure.call(this, value);
    return { ...measured, width: value === "宽" ? 300 : measured.width };
  };
  sdk.begin();
  assert.throws(
    () => sdk.api.chart("bar", [{ label: "宽", value: 1 }], 0, 0, 200, 200),
    /label|width/i,
  );
  assert.equal(sdk.metrics().length, 0);
});

test("chart progress grows positive and negative geometry within a fixed domain", () => {
  const sdk = createSDK(fakeCanvas(), 1);
  const data = [
    { label: "A", value: -10 },
    { label: "B", value: 10 },
  ];
  for (const progress of [0, 0.5, 1]) {
    sdk.begin();
    const domain = sdk.api.chart("bar", data, 0, 0, 400, 300, { progress });
    assert.deepEqual(domain, { min: -10, max: 10, baseline: 138 });
    const bars = sdk.metrics().filter((node) => node.kind === "rect");
    assert.deepEqual(
      bars.map((node) => node.height),
      [118 * progress, 118 * progress],
    );
    assert.deepEqual(
      bars.map((node) => node.y),
      [138, 138 - 118 * progress],
    );
    sdk.begin();
    assert.deepEqual(sdk.api.chart("line", data, 0, 0, 400, 300, { progress }), domain);
    assert.deepEqual(
      sdk
        .metrics()
        .filter((node) => node.kind === "circle")
        .map((node) => node.y + 5),
      [138 + 118 * progress, 138 - 118 * progress],
    );
  }
  sdk.begin();
  sdk.api.chart("bar", data, 0, 0, 400, 300);
  assert.deepEqual(
    sdk
      .metrics()
      .filter((node) => node.kind === "rect")
      .map((node) => node.height),
    [118, 118],
  );
  sdk.begin();
  assert.deepEqual(
    sdk.api.chart("bar", [{ label: "zero", value: 0 }], 0, 0, 400, 300, { progress: 0.5 }),
    { min: 0, max: 0, baseline: 256 },
  );
  assert.equal(sdk.metrics().find((node) => node.kind === "rect")?.height, 0);
});

test("chart rejects invalid progress and per-item colors before rendering", () => {
  const sdk = createSDK(fakeCanvas(), 1),
    data = [{ label: "A", value: 10 }];
  assert.throws(() => sdk.api.chart("bar", [{ label: "?" }], 0, 0, 400, 300), /value|data/i);
  assert.throws(() => sdk.api.chart("pie", [1, 2], 0, 0, 400, 300), /chart|type/i);
  for (const progress of [-0.1, 1.1, NaN, Infinity, null]) {
    sdk.begin();
    assert.throws(() => sdk.api.chart("bar", data, 0, 0, 400, 300, { progress }), /progress/i);
    assert.equal(sdk.metrics().length, 0);
  }
  sdk.begin();
  assert.throws(
    () => sdk.api.chart("line", [{ ...data[0], color: "url(secret)" }], 0, 0, 400, 300),
    /color/i,
  );
  assert.equal(sdk.metrics().length, 0);
});

test("per-item chart color overrides the default for bars, points and incoming segments", () => {
  const canvas = fakeCanvas(),
    sdk = createSDK(canvas, 1);
  const data = [
    { label: "A", value: 10, color: "#aa0000" },
    { label: "B", value: 20 },
  ];
  sdk.begin();
  sdk.api.chart("bar", data, 0, 0, 400, 300, { color: "#0000aa", labelSize: 24 });
  assert.deepEqual(
    canvas.calls.filter((call) => call.op === "fill").map((call) => call.fillStyle),
    ["#aa0000", "#0000aa"],
  );
  canvas.calls.length = 0;
  sdk.begin();
  sdk.api.chart("line", data.slice().reverse(), 0, 0, 400, 300, { color: "#0000aa" });
  assert.deepEqual(
    canvas.calls.filter((call) => call.op === "fill").map((call) => call.fillStyle),
    ["#0000aa", "#aa0000"],
  );
  assert.equal(canvas.calls.filter((call) => call.op === "stroke").at(-1)?.strokeStyle, "#aa0000");
});

