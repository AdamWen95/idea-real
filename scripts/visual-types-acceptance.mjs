import sharp from "sharp";
import { writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
const base = "http://127.0.0.1:4327";
const { token } = await (await fetch(base + "/api/bootstrap")).json();
async function api(path, method = "GET", body) {
  const r = await fetch(base + path, {
    method,
    headers: {
      "x-ideareel-token": token,
      ...(body instanceof FormData
        ? {}
        : { "content-type": "application/json" }),
    },
    body:
      body === undefined
        ? undefined
        : body instanceof FormData
          ? body
          : JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw Error(JSON.stringify(data));
  return data;
}
let p = await api("/api/projects", "POST", { title: "图表与图片验收" });
const textForm = new FormData();
textForm.append(
  "file",
  new Blob(["测试夹具：一二三四五六七八九十=12，另一组=8。"], {
    type: "text/plain",
  }),
  "测试数值.txt",
);
const text = await api(`/api/projects/${p.id}/assets`, "POST", textForm);
const png = await sharp({
  create: { width: 960, height: 540, channels: 3, background: "#247a73" },
})
  .composite([
    {
      input: Buffer.from(
        '<svg width="960" height="540"><rect x="100" y="100" width="200" height="300" rx="24" fill="#f1b977"/><circle cx="620" cy="250" r="150" fill="#eae5da"/></svg>',
      ),
    },
  ])
  .png()
  .toBuffer();
const imageForm = new FormData();
imageForm.append(
  "file",
  new Blob([png], { type: "image/png" }),
  "图解素材.png",
);
const image = await api(`/api/projects/${p.id}/assets`, "POST", imageForm);
p = await api(`/api/projects/${p.id}`, "PUT", {
  title: p.title,
  idea: "离线渲染验收夹具",
  theme: "dark",
  speech: p.speech,
  revision: p.revision,
  scenes: [
    {
      id: crypto.randomUUID(),
      kind: "chart",
      title: "完整标签与数值",
      goal: "图表只展示已确认的资料数值。",
      narration: "这是图表测试，两个数值来自已引用的资料。",
      items: [
        { label: "一二三四五六七八九十", detail: "", value: 12 },
        { label: "另一组", detail: "", value: 8 },
      ],
      sources: [{ assetId: text.id, page: 1 }],
      dataConfirmed: true,
      durationHint: 6,
    },
    {
      id: crypto.randomUUID(),
      kind: "image",
      title: "自己的素材，也能入镜",
      goal: "图片从本地素材目录读取。",
      narration: "这张图片保存在本机，图文分镜使用同一套预览和导出逻辑。",
      items: [],
      sources: [{ assetId: image.id }],
      imageId: image.id,
      dataConfirmed: false,
      durationHint: 6,
    },
  ],
});
p = await api(`/api/projects/${p.id}/approve`, "POST", {
  revision: p.revision,
});
async function job(kind) {
  const j = await api(`/api/projects/${p.id}/jobs`, "POST", {
    revision: p.revision,
    kind,
  });
  const start = Date.now();
  while (Date.now() - start < 180000) {
    const d = await api(`/api/projects/${p.id}`);
    const current = d.jobs.find((x) => x.id === j.id);
    if (!["queued", "running"].includes(current.status)) {
      assert.equal(current.status, "completed", current.message);
      p = d.project;
      return current;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw Error("Timed out");
}
await job("speech");
const exported = await job("export");
await writeFile(
  ".local/evidence/visual-types.json",
  JSON.stringify(
    {
      passed: true,
      projectId: p.id,
      exportId: exported.id,
      result: exported.result,
    },
    null,
    2,
  ),
);
console.log(
  JSON.stringify({
    chartAndImageExport: "passed",
    ...exported.result,
    exportId: exported.id,
  }),
);
