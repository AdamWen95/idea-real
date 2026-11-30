import { chromium } from "playwright-core";
import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
const base = process.env.IDEAREEL_URL ?? "http://127.0.0.1:4327";
const evidenceDir = process.env.IDEAREEL_EVIDENCE_DIR ?? ".local/evidence";
await mkdir(evidenceDir, { recursive: true });
const browser = await chromium.launch({
  executablePath:
    process.env.IDEAREEL_BROWSER ??
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
const projectTitle = `浏览器验收 · ${Date.now()}`;
page.on("pageerror", (e) => errors.push(e.message));
try {
  await page.goto(base);
  await page.getByRole("button", { name: "新建手工项目" }).waitFor();
  await page.screenshot({ path: `${evidenceDir}/home.png`, fullPage: true });
  await page.getByRole("button", { name: "体验完整示例" }).click();
  await page.getByLabel("项目名称").waitFor();
  await page.getByLabel("项目名称").fill(projectTitle);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "项目已保存" }).waitFor();
  await page.reload();
  await page.getByRole("button", { name: new RegExp(projectTitle) }).click();
  await page.getByLabel("项目名称").waitFor();
  assert.equal(await page.getByLabel("项目名称").inputValue(), projectTitle);
  await page.getByRole("button", { name: "确认分镜", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "分镜已确认" }).waitFor();
  await page.getByRole("button", { name: "旁白", exact: true }).click();
  await page.getByLabel("旁白讲稿").fill("这是浏览器验收中的手工旁白。");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "项目已保存" }).waitFor();
  assert.equal(
    await page.getByRole("button", { name: "导出影片" }).isDisabled(),
    true,
  );
  await page.getByRole("button", { name: "画面", exact: true }).click();
  await page.screenshot({ path: `${evidenceDir}/studio.png`, fullPage: true });
  await page.getByRole("button", { name: "服务设置", exact: false }).click();
  await page.getByRole("heading", { name: "让你的模型，加入创作" }).waitFor();
  await page.screenshot({
    path: `${evidenceDir}/settings.png`,
    fullPage: true,
  });
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.getByRole("button", { name: "我的项目", exact: false }).click();
  await page.getByRole("button", { name: new RegExp(projectTitle) }).click();
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    true,
    "page must fit viewport",
  );
  assert.deepEqual(errors, []);
  await writeFile(
    `${evidenceDir}/browser.json`,
    JSON.stringify(
      {
        passed: true,
        checks: [
          "create",
          "save",
          "reload",
          "approve",
          "edit invalidates approval",
          "settings",
          "1024px layout",
        ],
        pageErrors: errors,
      },
      null,
      2,
    ),
  );
  console.log("Browser acceptance passed (7 flows; no page errors).");
} finally {
  await browser.close();
}
