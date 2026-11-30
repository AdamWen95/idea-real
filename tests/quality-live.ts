import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { buildApp } from "../server/app.js";
import { ProviderSchema } from "../shared/schema.js";
import { browserPath } from "../server/media.js";
import { localCues } from "../server/visuals/fingerprint.js";
const folder = ".local/phase5/integration";
await mkdir(folder, { recursive: true });
const fixed = `export function render(d){d.clear();d.text('自动质检验收',120,150,{size:54});d.reveal('show',()=>{d.rect(450,350,900,300,{fill:d.theme.colors.panel});d.text('保留这段知识',600,500,{size:48});});}`;
const evidence = [];
for (const protocol of ["responses", "chat-completions"] as const) {
  let requests = 0,
    images = 0;
  const ctx = await buildApp(
    resolve(`${folder}/${protocol}-${Date.now()}`),
    4340,
    {
      quality: {
        key: async () => "local-fixture-key",
        request: async (_config, _key, _suffix, body: any) => {
          requests++;
          const user =
              protocol === "responses" ? body.input[1] : body.messages[1],
            prompt = user.content[0].text;
          images += user.content.filter(
            (c: any) => c.type === "input_image" || c.type === "image_url",
          ).length;
          const data = prompt.includes("当前任务只修复本页")
            ? {
                source: fixed,
                actions: actions,
                explanation: "将画外标签移回安全区，保留全部文字。",
              }
            : { summary: "这是模拟截图响应，未调用真实视觉模型。", issues: [] };
          return {
            data:
              protocol === "responses"
                ? {
                    status: "completed",
                    output: [
                      {
                        type: "message",
                        status: "completed",
                        content: [
                          { type: "output_text", text: JSON.stringify(data) },
                        ],
                      },
                    ],
                    usage: { input_tokens: 100, output_tokens: 100 },
                  }
                : {
                    choices: [
                      {
                        finish_reason: "stop",
                        message: { content: JSON.stringify(data) },
                      },
                    ],
                    usage: { prompt_tokens: 100, completion_tokens: 100 },
                  },
          };
        },
      },
    },
  );
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  let actions: any[] = [];
  try {
    ctx.store.setSetting("providers", {
      text: ProviderSchema.parse({
        enabled: true,
        baseUrl: "http://127.0.0.1:9/v1",
        model: "local-mock",
      }),
      speech: ProviderSchema.parse({}),
    });
    ctx.store.setSetting("director.roles", {
      protocol,
      reviewer: { model: "", tools: false, vision: true },
    });
    await ctx.sandbox.recover();
    await ctx.app.listen({ host: "127.0.0.1", port: 4340 });
    let p = ctx.store.create({
      title: `第五阶段模拟接口 · ${protocol}`,
      scenes: [
        {
          id: crypto.randomUUID(),
          kind: "title",
          title: "自动质检验收",
          narration: "请看图中的知识标签。这段内容需要完整保留。",
        },
      ],
    });
    p = ctx.store.replace({ ...p, approved: true }, p.revision);
    const speech = ctx.store.enqueue(p.id, p.revision, "speech", {});
    ctx.runner.kick();
    for (
      let i = 0;
      i < 240 &&
      ["queued", "running"].includes(ctx.store.job(speech.id).status);
      i++
    )
      await new Promise((r) => setTimeout(r, 100));
    assert.equal(ctx.store.job(speech.id).status, "completed");
    p = ctx.store.project(p.id);
    const cue = localCues(p, p.scenes[0].id)[0],
      v = ctx.visuals.repo.project(p.id),
      head = v.scenes[0].head;
    actions = [
      {
        id: "show",
        target: "label",
        label: "展示知识标签",
        kind: "reveal",
        enabled: true,
        from: { cueId: cue.id, edge: "start", offsetFrames: 0 },
        to: { cueId: cue.id, edge: "start", offsetFrames: 0 },
      },
    ];
    const bad = ctx.visuals.repo.draft(p.id, {
      headVersion: head.version,
      sceneId: p.scenes[0].id,
      filmKitId: v.kit.id,
      components: [],
      assetIds: [],
      data: {},
      actions,
      source: fixed.replace("600,500", "1850,500"),
    });
    const before = JSON.stringify(ctx.store.project(p.id));
    browser = await chromium.launch({
      executablePath: browserPath(),
      headless: true,
    });
    const page = await browser.newPage({
        viewport: { width: 1600, height: 1100 },
      }),
      errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("http://127.0.0.1:4340");
    await page.getByRole("button", { name: new RegExp(p.title) }).click();
    const panel = page.locator(".quality-panel");
    await panel.getByLabel("截图评审", { exact: true }).check();
    await panel.getByLabel("允许自动修复", { exact: true }).check();
    await panel.getByLabel("质检调用上限").fill("3");
    await panel
      .getByRole("button", { name: "开始本页质检", exact: true })
      .click();
    await panel
      .getByText("检查已完成，视觉结果和不确定项请参阅报告。", { exact: false })
      .waitFor({ timeout: 180000 });
    const run = ctx.quality.records.list(p.id)[0];
    assert.equal(run.status, "completed");
    assert.equal(run.rounds, 1);
    assert.equal(requests, 3);
    assert.equal(images, 2, 'two static review rounds send one distinct frame each');
    assert.equal(run.reports.length, 2);
    assert.ok(run.reports[0].issues.some((i) => i.code === "OUT_OF_BOUNDS"));
    assert.ok(!run.reports[1].issues.some((i) => i.severity === "error"));
    assert.equal(JSON.stringify(ctx.store.project(p.id)), before);
    assert.equal(
      ctx.visuals.repo.project(p.id).scenes[0].accepted?.id,
      head.acceptedId,
    );
    await panel.getByLabel("检查轮次").selectOption(run.reports[0].id);
    await panel
      .getByRole("button", { name: /确定性错误/ })
      .first()
      .click();
    await panel.getByLabel("检查轮次").selectOption(run.reports[1].id);
    await panel.getByAltText("修复前").waitFor();
    await panel.screenshot({ path: `${folder}/${protocol}-report.png` });
    await page.reload();
    await page.getByRole("button", { name: new RegExp(p.title) }).click();
    await page
      .locator(".quality-panel")
      .getByText("本次检查完成", { exact: false })
      .waitFor();
    assert.equal(ctx.quality.records.list(p.id).length, 1);
    assert.deepEqual(errors, []);
    evidence.push({
      protocol,
      runId: run.id,
      requests,
      images,
      rounds: run.rounds,
      reports: run.reports.map((r) => ({
        id: r.id,
        frames: r.frames.length,
        issues: r.issues,
      })),
      browserErrors: errors,
      projectUnchanged: true,
    });
  } finally {
    await browser?.close();
    await ctx.app.close();
  }
}
await writeFile(
  `${folder}/result.json`,
  JSON.stringify({ checkedAt: new Date().toISOString(), evidence }, null, 2),
);
console.log(
  JSON.stringify({
    passed: true,
    protocols: evidence.map((e) => ({
      protocol: e.protocol,
      requests: e.requests,
      rounds: e.rounds,
    })),
  }),
);
