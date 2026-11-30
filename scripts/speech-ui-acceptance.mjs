import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
try {
  await page.goto("http://127.0.0.1:4327");
  await page.getByRole("button", { name: "新建手工项目" }).click();
  await page.getByLabel("项目名称").fill("配音交互验收");
  await page.getByRole("button", { name: "旁白", exact: true }).click();
  await page.getByLabel("旁白讲稿").fill("你好，这是一条本地中文配音。");
  await page.getByRole("button", { name: "确认分镜", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "分镜已确认" }).waitFor();
  await page.getByRole("button", { name: "制作配音", exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('[aria-label="项目名称"]').disabled,
  );
  assert.equal(await page.getByLabel("旁白讲稿").isDisabled(), true);
  await page.getByText("制作完成", { exact: true }).waitFor({ timeout: 30000 });
  await page.waitForFunction(
    () => !document.querySelector('[aria-label="项目名称"]').disabled,
  );
  await page.getByText("配音可用", { exact: true }).waitFor();
  const audio = page.waitForResponse(
    (r) => r.url().includes("/api/assets/") && r.status() === 200,
  );
  await page.getByRole("button", { name: "播放预览" }).click();
  await audio;
  await page.getByRole("button", { name: "暂停", exact: true }).click();
  await writeFile(
    ".local/evidence/speech-ui.json",
    JSON.stringify(
      {
        passed: true,
        lockedWhileRunning: true,
        completionRefreshed: true,
        audioLoaded: true,
      },
      null,
      2,
    ),
  );
  console.log(
    "Real local speech UI, edit lock, completion refresh and audio preview passed.",
  );
} finally {
  await browser.close();
}
