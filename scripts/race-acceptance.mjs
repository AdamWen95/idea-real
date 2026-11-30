import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const page = await browser.newPage();
try {
  await page.goto("http://127.0.0.1:4327");
  await page.getByRole("button", { name: "新建手工项目" }).click();
  await page.getByLabel("项目名称").fill("提交时的标题");
  await page.route("**/api/projects/*", async (route) => {
    if (route.request().method() === "PUT")
      await new Promise((r) => setTimeout(r, 700));
    await route.continue();
  });
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByLabel("项目名称").fill("保存过程中输入的新标题");
  await page.waitForTimeout(1200);
  assert.equal(
    await page.getByLabel("项目名称").inputValue(),
    "保存过程中输入的新标题",
    "late save response must preserve new input",
  );
  assert.equal(
    await page.getByRole("button", { name: "保存", exact: true }).isEnabled(),
    true,
  );
  console.log("Delayed save preserves newer user edits.");
} finally {
  await browser.close();
}
