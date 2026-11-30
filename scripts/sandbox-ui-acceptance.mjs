import { chromium } from "playwright-core";
import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
const base = "http://127.0.0.1:4327";
await mkdir(".local/phase1/evidence", { recursive: true });
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1050 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let polls = 0;
try {
  await page.goto(base);
  await page.getByRole("button", { name: "隔离绘图", exact: false }).click();
  await page
    .getByText("隔离运行时可用", { exact: true })
    .waitFor({ timeout: 20000 });
  await page.route(/\/api\/sandbox\/runs\/[0-9a-f-]+$/, async (route) => {
    if (route.request().method() === "GET" && ++polls === 2) {
      await route.abort("failed");
      return;
    }
    await route.continue();
  });
  await page.getByRole("button", { name: "运行隔离预览", exact: true }).click();
  await page
    .getByRole("status")
    .filter({ hasText: "隔离预览完成" })
    .waitFor({ timeout: 45000 });
  assert.ok(polls >= 3, "polling must resume after a transient failure");
  await page.getByRole("img", { name: /隔离预览/ }).waitFor();
  await page.getByRole("button", { name: "4s", exact: true }).click();
  assert.match(
    await page.getByRole("img", { name: /隔离预览/ }).getAttribute("alt"),
    /4 秒/,
  );
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({
    path: ".local/phase1/evidence/workbench.png",
    fullPage: true,
  });
  await page.reload();
  await page.getByRole("button", { name: "隔离绘图", exact: false }).click();
  await page.locator(".sandbox-history button").first().click();
  await page.getByRole("img", { name: /隔离预览/ }).waitFor();
  await page
    .getByLabel("隔离页面代码")
    .fill("export function render(){for(;;){}}");
  await page.getByRole("button", { name: "运行隔离预览", exact: true }).click();
  await page.getByRole("button", { name: "取消预览", exact: true }).click();
  await page
    .getByRole("status")
    .filter({ hasText: /取消/ })
    .waitFor({ timeout: 15000 });
  assert.equal(
    await page
      .getByRole("button", { name: "运行隔离预览", exact: true })
      .isEnabled(),
    true,
  );
  await page.setViewportSize({ width: 1024, height: 900 });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  assert.deepEqual(errors, []);
  await writeFile(
    ".local/phase1/evidence/browser.json",
    JSON.stringify(
      {
        passed: true,
        flows: [
          "navigate",
          "render",
          "transient-poll-reconnect",
          "frame-selection",
          "reload-history",
          "cancel",
          "1024px-layout",
        ],
        polls,
        pageErrors: errors,
      },
      null,
      2,
    ),
  );
  console.log(
    "Sandbox browser acceptance: 7 flows passed; transient polling recovered.",
  );
} finally {
  await browser.close();
}
