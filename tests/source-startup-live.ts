import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { browserPath } from "../server/media.js";
import { workspaceIdentity } from "../scripts/startup/identity.mjs";
const evidence = ".local/source-startup",
  info = JSON.parse(
    await readFile(join(evidence, "acceptance-root.json"), "utf8"),
  ),
  base = `http://127.0.0.1:${info.port}`;
const get = async (path: string) => {
  const r = await fetch(base + path);
  assert.equal(r.ok, true);
  return r.json();
};
const health = await get("/api/health"),
  settings = await get("/api/settings"),
  defaults = await get("/api/creation-defaults");
assert.equal(health.application, "ideareel");
assert.equal(
  health.dataIdentity,
  workspaceIdentity(join(info.root, ".local/data")),
);
assert.equal(settings.text.hasKey, false);
assert.equal(settings.speech.hasKey, false);
assert.equal(settings.text.enabled, false);
assert.equal(settings.speech.enabled, false);
assert.equal(settings.text.baseUrl, "");
assert.equal(settings.text.model, "");
assert.deepEqual(defaults, { speechMode: "local", playbackRate: 1 });
const browser = await chromium.launch({
  executablePath: browserPath(),
  headless: true,
});
try {
  const page = await browser.newPage({
      viewport: { width: 1450, height: 1100 },
    }),
    errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base);
  await page.getByRole("button", { name: "服务设置", exact: false }).click();
  await page
    .getByRole("heading", { name: "导演与画面作者", exact: true })
    .waitFor();
  const lengths = await page
    .locator("input[type=password]")
    .evaluateAll((nodes) =>
      nodes.map((n) => (n as HTMLInputElement).value.length),
    );
  assert.ok(lengths.length >= 2);
  assert.ok(lengths.every((n) => n === 0));
  await mkdir(evidence, { recursive: true });
  await page.screenshot({
    path: join(evidence, "fresh-settings.png"),
    fullPage: true,
  });
  const token = (await get("/api/bootstrap")).token,
    created = await fetch(base + "/api/projects", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-ideareel-token": token,
      },
      body: JSON.stringify({
        requestId: crypto.randomUUID(),
        title: "源码启动验收 · 中文资料",
        idea: "只验证本地保存，不生成视频。",
      }),
    });
  assert.equal(created.ok, true);
  const project = await created.json(),
    detail = await get("/api/projects/" + project.id);
  assert.equal(detail.project.idea, "只验证本地保存，不生成视频。");
  assert.deepEqual(detail.jobs, []);
  assert.deepEqual(detail.calls, []);
  assert.deepEqual(errors, []);
  const result = {
    checkedAt: new Date().toISOString(),
    sourceRoot: info.root,
    port: info.port,
    health,
    emptyCredentials: true,
    defaults,
    projectId: project.id,
    localSavePassed: true,
    externalCalls: 0,
    browserErrors: errors,
    hostPrerequisitesPreinstalled: true,
    dependencyAndDockerCachesMayBeReused: true,
  };
  await writeFile(
    join(evidence, "fresh-source-result.json"),
    JSON.stringify(result, null, 2),
  );
  console.log({
    passed: true,
    emptyCredentials: true,
    localSavePassed: true,
    browserErrors: errors.length,
    externalCalls: 0,
  });
} finally {
  await browser.close();
}
