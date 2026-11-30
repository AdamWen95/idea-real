import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { buildApp } from "../server/app.js";
import { browserPath } from "../server/media.js";
import { mkdir, writeFile } from "node:fs/promises";
const evidence = ".local/cloud-director/ui";
await mkdir(evidence, { recursive: true });
const ctx = await buildApp(`${evidence}/data-${Date.now()}`, 4347);
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  ctx.store.setSetting("creation.defaults", {
    speechMode: "cloud",
    playbackRate: 1.2,
  });
  await ctx.app.listen({ host: "127.0.0.1", port: 4347 });
  browser = await chromium.launch({
    executablePath: browserPath(),
    headless: true,
  });
  const page = await browser.newPage({
      viewport: { width: 1450, height: 1100 },
    }),
    errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("http://127.0.0.1:4347");
  await page
    .getByRole("button", { name: "用 AI 导演制作视频", exact: false })
    .click();
  let drop = true;
  await page.route("**/api/projects", async (route) => {
    if (route.request().method() === "POST" && drop) {
      drop = false;
      await route.fetch();
      await route.abort("connectionreset");
    } else await route.continue();
  });
  const input = page.getByLabel("视频想法", { exact: true }),
    button = page.getByRole("button", {
      name: "下一步：制作要求与调用预算",
      exact: true,
    }),
    idea = "同样的想法也可以再创作一次";
  await input.fill(idea);
  await button.click();
  await page.getByRole("alert").waitFor();
  assert.equal(ctx.store.projects().length, 1);
  await button.click();
  await page
    .getByRole("button", { name: "授权以上预算并开始制作", exact: true })
    .waitFor();
  assert.equal(ctx.store.projects().length, 1);
  await input.fill(idea);
  await button.click();
  await page.waitForFunction(
    () =>
      document.querySelectorAll('select[aria-label="选择项目"] option')
        .length === 3,
  );
  assert.equal(ctx.store.projects().length, 2);
  assert.ok(
    ctx.store
      .projects()
      .every((p) => p.idea === idea && p.speech.mode === "cloud"),
  );
  assert.equal(ctx.store.projects().reduce((n,p)=>n+ctx.store.calls(p.id).length,0), 0);
  assert.deepEqual(errors, []);
  await page.screenshot({
    path: evidence + "/idea-budget-browser.png",
    fullPage: true,
  });
  await writeFile(
    evidence + "/result.json",
    JSON.stringify(
      {
        checkedAt: new Date().toISOString(),
        passed: true,
        lostResponseRetryProjects: 1,
        sameIdeaNewProjects: 2,
        calls: 0,
        browserErrors: errors,
      },
      null,
      2,
    ),
  );
  console.log({
    passed: true,
    lostResponseRetryProjects: 1,
    sameIdeaNewProjects: 2,
    calls: 0,
  });
} finally {
  await browser?.close();
  await ctx.app.close();
}
