import { createServer } from "node:http";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { buildApp } from "../../server/app.js";
import { ProviderSchema } from "../../shared/schema.js";
import { tool, brief } from "../helpers/director.js";
import { VisualRepository } from "../../server/visuals/repository.js";
const responses = process.env.IDEAREEL_TEST_PROTOCOL === "responses";
const evidence = resolve(
  process.env.IDEAREEL_EVIDENCE_DIR ??
    (responses
      ? ".local/phase4/director-responses"
      : ".local/phase4/director-chat"),
);
await mkdir(evidence, { recursive: true });
const dataRoot = resolve(`.local/phase4/director-data-${Date.now()}`);
let requests = 0;
const remote = createServer(async (req, res) => {
  requests++;
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  assert.equal(req.url, responses ? "/v1/responses" : "/v1/chat/completions");
  const current = JSON.parse(
    (responses ? body.input : body.messages).at(-1).content,
  ).current;
  assert.equal(body.model, "local-director-fixture");
  assert.equal(body.parallel_tool_calls, false);
  let response: unknown;
  if (current.phase === "storyboard")
    response = tool("propose_storyboard", {
      summary: "本地模拟服务的缓存主题夹具；不是实际 AI 创作结果。",
      scenes: [
        "缓存是什么",
        "缓存如何命中",
        "命中与未命中",
        "为什么需要失效",
        "回顾与边界",
      ].map((title, i) => ({
        title,
        kind: ["title", "flow", "comparison", "points", "timeline"][i],
        goal: "解释缓存的一个核心环节",
        items: [
          { label: "读取", detail: "先检查缓存" },
          { label: "回源", detail: "不存在时再读取原始数据" },
        ].slice(0, i === 0 ? 1 : 2),
        sources: [],
        durationHint: 18,
      })),
    });
  else if (current.phase === "narration")
    response = tool("submit_narration", {
      scenes: current.scenes.map(
        (s: { id: string; title: string }, i: number) => ({
          sceneId: s.id,
          text: `第${i + 1}部分，${s.title}。缓存保存已有结果。再次需要时先检查副本；没有时再读取原始数据。内容变化以后，副本也需要更新。`,
        }),
      ),
    });
  else {
    const pending = current.visuals.scenes.find(
      (s: { acceptedKind: string; current: boolean }) =>
        s.acceptedKind !== "generated" || !s.current,
    );
    if (!pending)
      response = tool("finish", {
        summary:
          "离线模拟编排完成：五页旁白、本地配音与主题程序检查接纳均已完成。真实模型与视觉质检未验收。",
      });
    else {
      const program = current.visuals.programs.find(
        (p: { id: string }) => p.id === pending.draftId,
      );
      response = program
        ? program.status === "checked"
          ? tool("accept_scene", {
              programId: program.id,
              headVersion: pending.headVersion,
            })
          : tool("request_preview", { programId: program.id, times: [0, 2] })
        : tool("submit_scene", {
            sceneId: pending.sceneId,
            headVersion: pending.headVersion,
            filmKitId: current.visuals.filmKit.id,
            components: [],
            assetIds: [],
            data: {},
            actions: [
              {
                id: "read-flow",
                target: "signal",
                label: "读取信号",
                kind: "move",
                enabled: true,
                from: {
                  cueId: pending.cues[0].id,
                  edge: "start",
                  offsetFrames: 0,
                },
                to: { cueId: pending.cues[0].id, edge: "end", offsetFrames: 0 },
              },
            ],
            source:
              'export function render(d,t,data){d.clear("#f6f1e6");d.text(data.title,140,180,{size:72});d.rect(160,350,420,220,{fill:"#db9c78"});d.text("先看缓存",220,470,{size:48});d.line(620,460,920,460);d.rect(960,350,620,220,{fill:"#94b8ae"});d.text("需要时读取原始数据",1010,470,{size:40});d.circle(640+d.action("read-flow").progress*240,460,18,{fill:"#254d62"});d.text("本地模拟编排验收",140,880,{size:30});}',
          });
    }
  }
  if (responses) {
    const message = (response as ReturnType<typeof tool>).choices[0].message;
    const call = message.tool_calls[0];
    response = {
      object: "response",
      id: `resp_${requests}`,
      status: "completed",
      output: [
        {
          type: "reasoning",
          id: `rs_${requests}`,
          summary: [],
          encrypted_content: `fixture-${requests}`,
        },
        {
          type: "function_call",
          id: `fc_${requests}`,
          call_id: call.id,
          name: call.function.name,
          arguments: call.function.arguments,
          status: "completed",
        },
      ],
    };
  }
  res.setHeader("content-type", "application/json");
  res.end(
    JSON.stringify({
      ...(response as object),
      usage: responses
        ? { input_tokens: 300, output_tokens: 200 }
        : { prompt_tokens: 300, completion_tokens: 200 },
    }),
  );
});
await new Promise<void>((r) => remote.listen(0, "127.0.0.1", r));
const fixtureAddress = `http://127.0.0.1:${(remote.address() as { port: number }).port}/v1`;
const port = 4337;
const { app, store, runner, sandbox, director } = await buildApp(
  dataRoot,
  port,
);
store.setSetting("providers", {
  text: ProviderSchema.parse({
    enabled: true,
    baseUrl: fixtureAddress,
    model: "local-director-fixture",
  }),
  speech: ProviderSchema.parse({}),
});
store.setSetting("director.roles", {
  director: { model: "", tools: true },
  author: { model: "", tools: true },
  reviewer: { model: "", tools: false, vision: false },
  tokenParameter: "max_completion_tokens",
});
const project = store.create({
  title: "离线模拟验收 · 缓存",
  idea: "用生活类比解释计算机缓存。",
  scenes: [{ id: crypto.randomUUID(), kind: "title", title: "初始草稿" }],
});
const origin = `http://127.0.0.1:${port}`;
await sandbox.recover();
director.records.recover();
await app.listen({ host: "127.0.0.1", port });
const browser = await chromium.launch({
  executablePath:
    process.env.IDEAREEL_BROWSER ??
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1050 } });
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message));
try {
  await page.goto(origin);
  if (responses) {
    await page.getByRole("button", { name: "服务设置", exact: false }).click();
    await page.getByLabel("导演接口协议").selectOption("responses");
    assert.equal(await page.getByLabel("服务支持的输出限制字段").count(), 0);
    assert.equal(
      await page
        .getByLabel(/API Key/)
        .first()
        .getAttribute("type"),
      "password",
    );
    await page.getByRole("button", { name: "保存导演角色" }).click();
    await page
      .getByRole("status")
      .filter({ hasText: "导演角色已保存" })
      .waitFor();
    await page.screenshot({
      path: resolve(evidence, "responses-settings.png"),
      fullPage: true,
    });
  }
  let failDetail = true;
  await page.route(`**/api/projects/${project.id}`, async (route) => {
    if (failDetail) {
      failDetail = false;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "模拟首次详情读取失败" }),
      });
    } else await route.continue();
  });
  await page.getByRole("button", { name: "导演记录（高级）", exact: false }).click();
  await page
    .getByRole("alert")
    .filter({ hasText: "模拟首次详情读取失败" })
    .waitFor();
  await page.getByRole("button", { name: "重新读取", exact: true }).click();
  await page.getByLabel("看完应该理解什么").fill(brief.conclusion);
  await page.getByRole("button", { name: "保存创作简报" }).click();
  await page.getByRole("heading", { name: "等待开始", exact: true }).waitFor();
  assert.equal(requests, 0);
  await page.screenshot({
    path: resolve(evidence, "director-brief.png"),
    fullPage: true,
  });
  await page.getByText("调整本次调用授权", { exact: true }).click();
  await page.getByLabel("总调用次数上限").fill("20");
  await page.getByRole("button", { name: "保存本次额度" }).click();
  await page.getByText("已尝试 0 / 20 次", { exact: false }).waitFor();
  await page.getByRole("button", { name: "开始 / 继续导演" }).click();
  await page
    .getByRole("heading", { name: "等待确认分镜", exact: true })
    .waitFor();
  assert.equal(requests, 1);
  assert.equal(store.project(project.id).revision, 1);
  const runId = director.records.list(project.id)[0].id;
  await page.screenshot({
    path: resolve(evidence, "director-proposal.png"),
    fullPage: true,
  });
  await page.reload();
  await page.getByRole("button", { name: "导演记录（高级）", exact: false }).click();
  await page
    .getByRole("heading", { name: "等待确认分镜", exact: true })
    .waitFor();
  assert.equal(requests, 1);
  await page
    .getByLabel("给导演的补充要求")
    .fill("保持内容范围，简化专业术语。");
  await page.getByRole("button", { name: "按要求修改提案" }).click();
  await page.getByText("已尝试 2 / 20 次", { exact: false }).waitFor();
  await page
    .getByRole("heading", { name: "等待确认分镜", exact: true })
    .waitFor();
  await page.getByRole("button", { name: "确认此版本并继续制作" }).click();
  console.log(
    "Browser approved proposal; local narration and isolated rendering in progress.",
  );
  await page
    .getByRole("heading", {
      name: /^(本阶段制作完成|需要你处理|本次步骤失败|调用额度已用完|调用结果不明|项目版本已变化)$/,
    })
    .waitFor({ timeout: 600000 });
  assert.equal(
    director.records.get(runId).status,
    "completed",
    director.records.get(runId).message,
  );
  assert.equal(requests, 19);
  const final = director.records.get(runId);
  assert.equal(final.sceneProgramIds?.length, 5);
  const visuals = new VisualRepository(store);
  assert.ok(
    visuals
      .project(project.id)
      .scenes.every(
        (s) =>
          s.current &&
          s.accepted?.kind === "generated" &&
          s.accepted.reportRunId,
      ),
  );
  const updated = store.project(project.id);
  assert.equal(updated.scenes.length, 5);
  assert.ok(updated.scenes.every((s) => s.audio?.duration));
  assert.equal(director.records.attempts(runId).length, 19);
  assert.equal(
    store.jobs(project.id).filter((j) => j.kind === "speech").length,
    1,
  );
  await page.getByRole("heading", { name: "逐页隔离预览" }).waitFor();
  await page.screenshot({
    path: resolve(evidence, "director-complete.png"),
    fullPage: true,
  });
  const firstProgram = visuals.program(final.sceneProgramIds![0]);
  const first = sandbox.records
    .artifacts(firstProgram.reportRunId!)
    .find((a) => a.kind === "frame")!;
  const frame = await sandbox.artifact(firstProgram.reportRunId!, first.id);
  await writeFile(resolve(evidence, "director-frame.png"), frame.bytes);
  await page.setViewportSize({ width: 1024, height: 900 });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    true,
  );
  await page.getByRole("button", { name: "打开手工工作台" }).click();
  await page.getByLabel("项目名称").waitFor();
  assert.equal(await page.getByLabel("项目名称").inputValue(), updated.title);
  await page.getByRole("button", { name: "服务设置", exact: false }).click();
  await page.getByRole("heading", { name: "导演与画面作者" }).waitFor();
  assert.deepEqual(errors, []);
  const report = {
    checkedAt: new Date().toISOString(),
    passed: true,
    provider: "local fixture (not real AI)",
    protocol: responses ? "responses" : "chat-completions",
    externalPaidCalls: 0,
    requests,
    scenes: 5,
    isolatedPreviews: 5,
    audioSeconds: updated.scenes.reduce((n, s) => n + s.audio!.duration, 0),
    checks: [
      "create with zero budget",
      "retry initial detail failure",
      "revise proposal before approval",
      "explicit call budget",
      "proposal approval gate",
      "reload preserves pending approval without new calls",
      "automatic narration",
      "real Windows speech",
      "five real Docker previews",
      "all child IDs retained",
      "director completion",
      "1024px layout",
      "manual studio handoff",
      "roles settings",
      "no browser errors",
    ],
    dataRoot,
    runId,
    errors,
  };
  await writeFile(
    resolve(evidence, "browser.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report));
} catch (e) {
  await page.screenshot({
    path: resolve(evidence, "director-failure.png"),
    fullPage: true,
  });
  await writeFile(
    resolve(evidence, "browser-failure.json"),
    JSON.stringify(
      {
        checkedAt: new Date().toISOString(),
        message: (e as Error).message,
        runs: director.records
          .list()
          .map((r) => ({ status: r.status, message: r.message })),
        errors,
        requests,
      },
      null,
      2,
    ),
  );
  throw e;
} finally {
  await browser.close();
  await director.stop();
  app.server.closeAllConnections();
  await app.close();
  remote.closeAllConnections();
  await new Promise<void>((r) => remote.close(() => r()));
}
