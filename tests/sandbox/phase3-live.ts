import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { runtimeConfig } from "../../server/sandbox/config.js";
import { executeSandbox } from "../../server/sandbox/execute.js";
import { SandboxRequest } from "../../shared/sandbox.js";
import { SceneSchema } from "../../shared/schema.js";
import { presetData, presetSource } from "../../shared/presets.js";
const config = await runtimeConfig();
await mkdir(".local/phase3/evidence", { recursive: true });
const run = (
  source: string,
  extra: Record<string, unknown> = {},
  options: Record<string, unknown> = {},
) =>
  executeSandbox(
    config,
    SandboxRequest.parse({
      source,
      times: [0, 1],
      seed: 17,
      data: {},
      ...extra,
    }),
    [],
    {
      owner: "phase3-" + randomUUID(),
      signal: new AbortController().signal,
      ...options,
    },
  );
test("phase3 real Docker: components, images and all seven migrated preset programs render", async () => {
  const imageId = randomUUID();
  const image = await sharp({
    create: { width: 100, height: 80, channels: 3, background: "#bd8357" },
  })
    .png()
    .toBuffer();
  const { createHash } = await import("node:crypto");
  for (const kind of [
    "title",
    "points",
    "comparison",
    "flow",
    "timeline",
    "chart",
    "image",
  ] as const) {
    const scene = SceneSchema.parse({
      id: randomUUID(),
      kind,
      title: "中文图解 · " + kind,
      goal: "验证统一绘图程序",
      items: (kind === "title" ? [1] : [1, 2, 3]).map((n) => ({
        label:
          kind === "chart" && n === 1 ? "一二三四五六七八九十" : "项目" + n,
        detail: "完整的中文说明内容",
        value: n * 10,
      })),
      imageId: kind === "image" ? imageId : undefined,
    });
    const result = await run(presetSource(kind), {
      data: presetData(scene),
      render: {
        width: 960,
        height: 540,
        style: "whiteboard",
        components: [],
        images:
          kind === "image"
            ? [
                {
                  id: imageId,
                  mime: "image/png",
                  width: 100,
                  height: 80,
                  base64: image.toString("base64"),
                  sha256: createHash("sha256").update(image).digest("hex"),
                },
              ]
            : [],
      },
    });
    assert.equal(result.frames.length, 2);
    if (kind === "chart")
      assert.ok(
        JSON.stringify(result.metrics).includes("一二三四五六七八九十"),
      );
    await writeFile(
      `.local/phase3/evidence/preset-${kind}.png`,
      result.frames[1].png,
    );
  }
  const result = await run(
    'export function render(d,t){d.component("box",{x:100});}',
    {
      render: {
        width: 960,
        height: 540,
        style: "warm",
        images: [],
        components: [
          {
            name: "box",
            source:
              'export function render(d,t,p){d.rect(p.x,100,400,200,{fill:d.theme.colors.accent});d.text("共享组件",p.x+40,200);}',
            sample: { x: 100 },
          },
        ],
      },
    },
  );
  assert.equal(result.frames.length, 2);
});
test("phase3 real Docker: same logical metrics at preview/export sizes and bounded video stream", async () => {
  const source =
    'export function render(d,t){d.clear();d.camera({x:100,y:50,zoom:1.2},()=>{d.rect(200+t*50,200,400,220);d.text("一致的图解",240,330);});}';
  const preview = await run(source, {
    render: {
      width: 960,
      height: 540,
      style: "tech",
      components: [],
      images: [],
    },
  });
  const full = await run(source, {
    render: {
      width: 1920,
      height: 1080,
      style: "tech",
      components: [],
      images: [],
    },
  });
  assert.deepEqual(preview.metrics, full.metrics);
  let received = 0,
    largest = 0;
  const stream = await run(
    source,
    {
      render: {
        width: 960,
        height: 540,
        style: "tech",
        components: [],
        images: [],
      },
    },
    {
      range: { fps: 30, from: 0, count: 30 },
      sink: async (bytes: Buffer, index: number) => {
        assert.equal(index, received++);
        largest = Math.max(largest, bytes.length);
      },
    },
  );
  assert.equal(received, 30);
  assert.equal(stream.frames.length, 0);
  assert.ok(largest < 4 * 1024 * 1024);
  await writeFile(
    ".local/phase3/evidence/stream-runtime.json",
    JSON.stringify(
      {
        checkedAt: new Date().toISOString(),
        frames: received,
        maxFrameBytes: largest,
        sameLogicalMetrics: true,
        runtimeId: config.imageId,
      },
      null,
      2,
    ),
  );
});
test("phase3 errors never echo arbitrary image or credential-like text to model feedback", async () => {
  await assert.rejects(
    run(
      'export function render(){throw Error("private-fixture-do-not-return");}',
    ),
    (e) =>
      e instanceof Error &&
      !e.message.includes("private-fixture") &&
      e.message.includes("SCENE_RUNTIME_ERROR"),
  );
});
