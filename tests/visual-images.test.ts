import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers/director.js";
import { prepareImages } from "../server/visuals/images.js";
import { importAsset } from "../server/assets.js";
import sharp from "sharp";
import { writeFile } from "node:fs/promises";
import { assetPath } from "../server/assets.js";
test("renderer images are bounded project-owned normalized PNGs, never URL or SVG inputs", async () => {
  const f = fixture();
  try {
    const jpeg = await sharp({
      create: { width: 2000, height: 1400, channels: 3, background: "#abcdef" },
    })
      .jpeg()
      .toBuffer();
    const asset = await importAsset(
      f.store,
      f.project.id,
      "自备图片.jpg",
      jpeg,
    );
    const [image] = await prepareImages(f.store, f.project.id, [asset.id]);
    assert.equal(image.mime, "image/png");
    assert.ok(image.width <= 1920 && image.height <= 1080);
    assert.equal(image.id, asset.id);
    assert.equal(
      (await sharp(Buffer.from(image.base64, "base64")).metadata()).format,
      "png",
    );
    await assert.rejects(
      prepareImages(f.store, crypto.randomUUID(), [asset.id]),
      /属于/,
    );
    await writeFile(
      assetPath(f.store, asset.id),
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
    );
    await assert.rejects(
      prepareImages(f.store, f.project.id, [asset.id]),
      /格式/,
    );
  } finally {
    f.clean();
  }
});
