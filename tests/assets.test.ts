import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { Store } from "../server/store.js";
import { exampleProject } from "../shared/example.js";
import { importAsset, validateReferences } from "../server/assets.js";
test("imports preserve Chinese sources and reject corrupt, oversized and cross-project assets", async () => {
  const root = mkdtempSync(join(tmpdir(), "ideareel-assets-"));
  const store = new Store(root);
  try {
    const p = store.create(exampleProject());
    const a = await importAsset(
      store,
      p.id,
      "中文讲稿.md",
      Buffer.from("# 知识\n清晰表达。"),
    );
    assert.equal(a.pages[0].text, "# 知识\n清晰表达。");
    await assert.rejects(
      importAsset(store, p.id, "坏.pdf", Buffer.from("not pdf")),
      /格式/,
    );
    await assert.rejects(
      importAsset(store, p.id, "坏.png", Buffer.from("not png")),
      /损坏/,
    );
    await assert.rejects(
      importAsset(store, p.id, "大.txt", Buffer.alloc(21 * 1024 * 1024)),
      /20 MB/,
    );
    await assert.rejects(
      importAsset(store, p.id, "空.txt", Buffer.from("  ")),
      /没有/,
    );
    await assert.rejects(
      importAsset(store, p.id, "GBK.txt", Buffer.from([0xff, 0xfe, 0xab])),
      /UTF-8/,
    );
    const image = await sharp({
      create: { width: 20, height: 20, channels: 3, background: "#ff0000" },
    })
      .png()
      .toBuffer();
    const img = await importAsset(store, p.id, "图.png", image);
    assert.equal(img.mime, "image/png");
    const other = store.create(exampleProject());
    assert.throws(
      () =>
        validateReferences(store, other.id, [
          { ...other.scenes[0], imageId: img.id },
        ]),
      /不属于/,
    );
    assert.throws(
      () =>
        validateReferences(store, p.id, [
          { ...p.scenes[0], sources: [{ assetId: a.id, page: 9 }] },
        ]),
      /页码/,
    );
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
