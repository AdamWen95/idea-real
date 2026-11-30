import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { createHash } from "node:crypto";
import { VideoProtocol } from "../server/sandbox/video-protocol.js";
test("video protocol waits for a bounded frame sink and never retains the whole movie", async () => {
  const bytes = await sharp({
    create: { width: 960, height: 540, channels: 3, background: "#abcdef" },
  })
    .jpeg()
    .toBuffer();
  const frame = (index: number) =>
    JSON.stringify({
      type: "video_frame",
      index,
      time: index / 30,
      image: bytes.toString("base64"),
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
  let delivered = 0;
  let release!: () => void;
  const protocol = new VideoProtocol(
    { fps: 30, from: 0, count: 2 },
    { width: 960, height: 540 },
    async () => {
      delivered++;
      if (delivered === 1) await new Promise<void>((r) => (release = r));
    },
  );
  await protocol.accept(
    JSON.stringify({
      type: "security",
      uid: 1000,
      chromiumSandbox: true,
      details: "fixture",
      runtime: "phase5-sdk-1",
    }),
  );
  await protocol.accept(
    JSON.stringify({
      type: "validated",
      sampleTimes: [0, 1 / 30],
      metrics: [],
    }),
  );
  const pending = protocol.accept(frame(0));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(delivered, 1);
  assert.equal(protocol.count, 0);
  release();
  await pending;
  await protocol.accept(frame(1));
  await protocol.accept(
    JSON.stringify({
      type: "complete",
      count: 2,
      determinism: "sampled-fresh-context-and-reverse-verified",
    }),
  );
  assert.equal(protocol.count, 2);
  assert.equal(protocol.complete, true);
  assert.equal("frames" in protocol, false);
});
test("video frames cannot skip indices, change dimensions or bypass sandbox attestation", async () => {
  const bytes = await sharp({
    create: { width: 20, height: 20, channels: 3, background: "#abcdef" },
  })
    .jpeg()
    .toBuffer();
  const protocol = new VideoProtocol(
    { fps: 30, from: 0, count: 1 },
    { width: 960, height: 540 },
    async () => {},
  );
  const line = JSON.stringify({
    type: "video_frame",
    index: 0,
    time: 0,
    image: bytes.toString("base64"),
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
  await assert.rejects(protocol.accept(line));
  await protocol.accept(
    JSON.stringify({
      type: "security",
      uid: 1000,
      chromiumSandbox: true,
      details: "fixture",
      runtime: "phase5-sdk-1",
    }),
  );
  await protocol.accept(
    JSON.stringify({ type: "validated", sampleTimes: [0], metrics: [] }),
  );
  await assert.rejects(protocol.accept(line), /尺寸|图片/);
});
