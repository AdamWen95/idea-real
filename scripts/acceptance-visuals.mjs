import { chromium } from "playwright-core";
import { writeFile, mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
const base = process.env.IDEAREEL_URL ?? "http://127.0.0.1:4327";
const evidence = ".local/phase3/browser";
await mkdir(evidence, { recursive: true });
let token = "";
async function api(path, method = "GET", body) {
  const r = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json", "x-ideareel-token": token },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const d = await r.json();
  if (!r.ok) throw Error(d.error);
  return d;
}
token = (await api("/api/bootstrap")).token;
const title = "画面版本浏览器验收 · " + Date.now();
let p = await api("/api/projects", "POST", { title });
p = await api(`/api/projects/${p.id}`, "PUT", {
  ...Object.fromEntries(
    ["title", "idea", "theme", "speech", "revision"].map((k) => [k, p[k]]),
  ),
  scenes: p.scenes.map((s) => ({
    ...s,
    narration: "这是画面版本测试。先检查，再接纳，失败时保留原来画面。",
  })),
});
p = await api(`/api/projects/${p.id}/approve`, "POST", {
  revision: p.revision,
});
const speech = await api(`/api/projects/${p.id}/jobs`, "POST", {
  revision: p.revision,
  kind: "speech",
});
let detail;
for (let i = 0; i < 120; i++) {
  detail = await api(`/api/projects/${p.id}`);
  const j = detail.jobs.find((j) => j.id === speech.id);
  if (j.status === "completed") break;
  if (!["queued", "running"].includes(j.status)) throw Error(j.message);
  await new Promise((r) => setTimeout(r, 500));
}
assert.ok(detail.project.scenes[0].audio);
p = detail.project;
const audioBefore = JSON.stringify(p.scenes[0].audio);
const browser = await chromium.launch({
  executablePath:
    process.env.IDEAREEL_BROWSER ??
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1100 } }),
  errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.setDefaultTimeout(120000);
try {
  await page.goto(base);
  await page.getByRole("button", { name: new RegExp(title) }).click();
  await page.locator(".visual-frame").first().waitFor();
  await page.getByLabel("整片风格").selectOption("tech");
  await page.getByText(/视觉约定 v2/).waitFor();
  await page.getByRole("button", { name: "编辑绘图代码" }).click();
  await page
    .getByLabel("绘图代码")
    .fill(
      "export function render(d,t){d.clear();d.text('版本验收',160,160,{size:64,weight:700});d.circle(400+t*20,460,120,{fill:d.theme.colors.accent});}",
    );
  await page.getByRole("button", { name: "保存为新草稿" }).click();
  const accept = page.getByRole("button", { name: "接纳此画面" });
  await accept.waitFor();
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll("button")).some(
      (b) => b.textContent === "接纳此画面" && !b.disabled,
    ),
  );
  const draft = (await api(`/api/projects/${p.id}/visuals`)).scenes[0].draft;
  await accept.click();
  await page.getByText(`正在使用 v${draft.version}`, { exact: true }).waitFor();
  const accepted = (await api(`/api/projects/${p.id}/visuals`)).scenes[0]
    .accepted.id;
  await page.getByRole("button", { name: "编辑绘图代码" }).click();
  await page
    .getByLabel("绘图代码")
    .fill(
      "export function render(){throw Error('intentional-browser-fixture')}",
    );
  await page.getByRole("button", { name: "保存为新草稿" }).click();
  await page
    .getByRole("alert")
    .filter({ hasText: "SCENE_RUNTIME_ERROR" })
    .first()
    .waitFor();
  assert.equal(
    (await api(`/api/projects/${p.id}/visuals`)).scenes[0].accepted.id,
    accepted,
  );
  assert.equal(await accept.isDisabled(), true);
  const v = await api(`/api/projects/${p.id}/visuals`),
    previous = v.scenes[0].history.find(
      (x) => x.kind === "preset" && x.filmKitId === v.kit.id,
    );
  await page.getByLabel("画面版本", { exact: true }).selectOption(previous.id);
  await page.getByRole("button", { name: "回退到此画面" }).click();
  assert.equal(
    (await api(`/api/projects/${p.id}/visuals`)).scenes[0].accepted.id,
    previous.id,
  );
  await page.getByRole("button", { name: "制作 4 秒短预览" }).click();
  await page.getByRole("link", { name: "播放 / 下载 MP4" }).first().waitFor();
  await page.getByLabel("画面版本", { exact: true }).selectOption(accepted);
  assert.equal(await page.getByRole("link", { name: "打开视频 ↗" }).count(), 0);
  assert.equal(
    JSON.stringify(
      (await api(`/api/projects/${p.id}`)).project.scenes[0].audio,
    ),
    audioBefore,
  );
  await page.screenshot({
    path: evidence + "/visual-versions.png",
    fullPage: true,
  });
  await page.reload();
  await page.getByRole("button", { name: new RegExp(title) }).click();
  assert.equal(await page.getByLabel("整片风格").inputValue(), "tech");
  assert.deepEqual(errors, []);
  await writeFile(
    evidence + "/visual-versions.json",
    JSON.stringify(
      {
        checkedAt: new Date().toISOString(),
        projectId: p.id,
        checks: [
          "theme freeze",
          "draft check",
          "accept",
          "failed draft retains accepted",
          "rollback",
          "4 second preview",
          "audio preserved",
          "reload",
        ],
        pageErrors: errors,
      },
      null,
      2,
    ),
  );
  console.log("Visual browser acceptance passed: 9 flows, no page errors.");
} finally {
  await browser.close();
}
