import { chromium } from "playwright-core";
import { readFile, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
const { id } = JSON.parse(
  await readFile(".local/evidence/export-job.json", "utf8"),
);
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const page = await browser.newPage();
try {
  await page.goto(`http://127.0.0.1:4327/api/exports/${id}/video.mp4`, {
    waitUntil: "domcontentloaded",
  });
  await page.waitForFunction(() => {
    const v = document.querySelector("video");
    return v && v.readyState >= 2;
  });
  await page.evaluate(async () => {
    const v = document.querySelector("video");
    v.muted = true;
    await v.play();
  });
  await page.waitForFunction(
    () => document.querySelector("video").currentTime > 0.5,
  );
  const info = await page.evaluate(() => {
    const v = document.querySelector("video");
    v.pause();
    return {
      width: v.videoWidth,
      height: v.videoHeight,
      duration: v.duration,
      currentTime: v.currentTime,
      error: v.error?.message ?? null,
    };
  });
  assert.equal(info.width, 1920);
  assert.equal(info.height, 1080);
  assert.equal(info.error, null);
  await writeFile(
    ".local/evidence/playback.json",
    JSON.stringify({ passed: true, ...info }, null, 2),
  );
  console.log(JSON.stringify({ playback: "passed", ...info }));
} finally {
  await browser.close();
}
