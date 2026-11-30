import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../server/store.js";
import { exampleProject } from "../shared/example.js";
import { importAsset } from "../server/assets.js";
function pdf(text: string) {
  const stream = text ? `BT /F1 16 Tf 50 100 Td (${text}) Tj ET` : "";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let body = "%PDF-1.4\n";
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(body));
    body += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(body);
  body += `xref\n0 6\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)
    .join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(body);
}
test("real PDF extraction retains page numbers; image-only PDFs and failed writes create no asset", async () => {
  const root = mkdtempSync(join(tmpdir(), "ideareel-pdf-"));
  const store = new Store(root);
  try {
    const p = store.create(exampleProject());
    const a = await importAsset(
      store,
      p.id,
      "知识.pdf",
      pdf("Hello knowledge"),
    );
    assert.equal(a.pages[0].page, 1);
    assert.equal(a.pages[0].text, "Hello knowledge");
    await assert.rejects(
      importAsset(store, p.id, "扫描.pdf", pdf("")),
      /没有可提取/,
    );
    assert.equal(store.assets(p.id).length, 1);
    renameSync(join(root, "assets"), join(root, "assets-backup"));
    writeFileSync(join(root, "assets"), "blocked");
    await assert.rejects(
      importAsset(store, p.id, "写失败.txt", Buffer.from("不能写入")),
    );
    assert.equal(store.assets(p.id).length, 1);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
