import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { buildApp } from "../server/app.js";
import { saveSettings } from "../server/settings.js";
import { ProviderSchema, SpeechProviderSchema } from "../shared/schema.js";
import { browserPath, probe } from "../server/media.js";
import { NarrationRepository } from "../server/narration/repository.js";
import { tool } from "./helpers/director.js";

const evidence = resolve(".local/cloud-director/integration");
await mkdir(evidence, { recursive: true });
let modelCalls = 0,
  speechCalls = 0;
const remote = createServer(async (req, res) => {
  try {
    let raw = "";
    for await (const c of req) raw += c;
    const b = JSON.parse(raw);
    if (req.url?.endsWith("/generation")) {
      speechCalls++;
      assert.equal(b.model, "qwen3-tts-flash");
      assert.equal(b.input.voice, "Cherry");
      const pcm = Buffer.alloc(24000 * 14 * 2);
      for (let i = 0; i < pcm.length / 2; i++)
        pcm.writeInt16LE(
          Math.round(1000 * Math.sin((2 * Math.PI * 330 * i) / 24000)),
          i * 2,
        );
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(
        "data: " +
          JSON.stringify({
            request_id: "mock-speech-" + speechCalls,
            output: {
              finish_reason: "stop",
              audio: { data: pcm.toString("base64") },
            },
            usage: { characters: [...b.input.text].length * 2 },
          }) +
          "\n\n",
      );
      return;
    }
    modelCalls++;
    let response;
    if (b.tools) {
      const c = JSON.parse(b.messages.at(-1).content).current;
      if (c.phase === "storyboard")
        response = tool("propose_storyboard", {
          summary: "模拟协议测试分镜，非真实模型生成。",
          scenes: [1, 2, 3, 4, 5].map((i) => ({
            kind: "title",
            title: `模拟第${i}页`,
            goal: "解释一个示例步骤",
            durationHint: 12,
            items: [],
            sources: [],
          })),
        });
      else if (c.phase === "narration")
        response = tool("submit_narration", {
          scenes: c.scenes.map((s: any, i: number) => ({
            sceneId: s.id,
            text: `这是模拟第${i + 1}页的完整中文旁白，用来核对自动配音、时间同步与统一调用预算。`,
          })),
        });
      else if (c.productionMode === "planning")
        response = tool("submit_filmkit", {
          expectedKitId: c.visuals.filmKit.id,
          label: "模拟视觉约定",
          style: "whiteboard",
          components: [],
        });
      else {
        const id = c.visuals.visualSceneIds[0],
          s = c.scenes.find((s: any) => s.id === id),
          v = c.visuals.scenes.find((v: any) => v.sceneId === id),
          cue = v.cues[0];
        response = tool("submit_scene", {
          sceneId: id,
          headVersion: v.headVersion,
          filmKitId: c.visuals.filmKit.id,
          components: [],
          assetIds: [],
          data: {},
          source: `export function render(d){d.clear();d.text(${JSON.stringify(s.title)},120,150,{size:54});d.focus('focus',{x:0,y:0,zoom:1},{x:20,y:20,zoom:1.05},()=>{d.reveal('appear',()=>{d.circle(650,440,80,{fill:d.theme.colors.accent});d.text('模拟同步检查',950,440,{size:36});});});}`,
          actions: [
            ["appear", "reveal"],
            ["focus", "camera"],
          ].map(([id, kind]) => ({
            id,
            kind,
            target: "对象",
            label: id,
            enabled: true,
            from: { cueId: cue.id, edge: "start", offsetFrames: 0 },
            to: { cueId: cue.id, edge: "end", offsetFrames: 0 },
          })),
        });
      }
    } else
      response = {
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: JSON.stringify({
                summary: "本地模拟视觉评审，不代表真实识图能力。",
                issues: [],
              }),
            },
          },
        ],
      };
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        ...response,
        usage: { prompt_tokens: 100, completion_tokens: 100 },
      }),
    );
  } catch (e) {
    res.statusCode = 500;
    res.end(JSON.stringify({ error: (e as Error).message }));
  }
});
await new Promise<void>((r) => remote.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(remote.address() as any).port}`,
  root = resolve(`.local/cloud-director/模拟闭环-${Date.now()}`),
  ctx = await buildApp(root, 4346);
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
const waitRun = async (id: string) => {
  for (let i = 0; i < 2400; i++) {
    const r = ctx.production.records.get(id);
    if (r.status !== "running") return r;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw Error("production wait timeout");
};
const waitJob = async (id: string) => {
  for (let i = 0; i < 2400; i++) {
    const j = ctx.store.job(id);
    if (j.status === "completed") return j;
    if (!["queued", "running"].includes(j.status)) throw Error(j.message);
    await new Promise((r) => setTimeout(r, 250));
  }
  throw Error("job wait timeout");
};
try {
  await saveSettings(ctx.store, {
    text: {
      ...ProviderSchema.parse({
        enabled: true,
        baseUrl: base + "/v1",
        model: "local-mock",
      }),
      apiKey: "synthetic-only",
    },
    speech: {
      ...SpeechProviderSchema.parse({
        enabled: true,
        protocol: "dashscope",
        baseUrl: base + "/api/v1",
        model: "qwen3-tts-flash",
        voice: "Cherry",
        inputPrice: 80,
        currency: "CNY",
      }),
      apiKey: "synthetic-only",
    },
  });
  ctx.store.setSetting("creation.defaults", {
    speechMode: "cloud",
    playbackRate: 1.2,
  });
  ctx.store.setSetting("director.roles", {
    protocol: "chat-completions",
    director: { tools: true },
    author: { tools: true },
    reviewer: { vision: true },
  });
  await ctx.sandbox.recover();
  await ctx.app.listen({ host: "127.0.0.1", port: 4346 });
  ctx.production.ports.onError = (e) =>
    console.log("mock flow stopped:", (e as Error).message);
  browser = await chromium.launch({
    executablePath: browserPath(),
    headless: true,
  });
  const page = await browser.newPage({
      viewport: { width: 1500, height: 1100 },
    }),
    errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("http://127.0.0.1:4346");
  await page
    .getByRole("button", { name: "AI 导演 · 整片制作", exact: false })
    .click();
  await page
    .getByLabel("视频想法", { exact: true })
    .fill(
      "这是仅使用本地模拟服务的自动导演测试，验证芊悦与共享预算的完整流程。",
    );
  await page
    .getByRole("button", { name: "下一步：制作要求与调用预算", exact: true })
    .click();
  await page.getByLabel("目标时长（秒）", { exact: true }).fill("60");
  await page.getByLabel("全部服务总调用上限", { exact: true }).fill("40");
  await page
    .getByLabel("模型单次输出 Token 上限", { exact: true })
    .fill("4096");
  await page
    .getByLabel("模型总输出 Token 上限", { exact: true })
    .fill("122880");
  await page
    .getByLabel("启用逐页截图与整片视觉评审（发送截图、旁白和选中资料）")
    .check();
  await page
    .getByRole("button", { name: "授权以上预算并开始制作", exact: true })
    .click();
  await page
    .getByRole("button", { name: "确认这版分镜并继续", exact: true })
    .waitFor({ timeout: 15000 });
  assert.equal(speechCalls, 0);
  assert.equal(modelCalls, 1);
  const p = ctx.store.projects()[0],
    run = ctx.production.records.list(p.id)[0];
  await page
    .getByRole("button", { name: "确认这版分镜并继续", exact: true })
    .click();
  await page
    .getByRole("heading", { name: "额度已用完", exact: true })
    .waitFor({ timeout: 20000 });
  assert.equal(speechCalls, 0);
  assert.equal(ctx.production.records.attempts(run.id).length, 2);
  await page.getByText("调整统一授权（保留已用额度）", { exact: true }).click();
  await page.getByLabel("其中配音调用上限", { exact: true }).fill("10");
  await page.getByLabel("配音计费字符上限", { exact: true }).fill("2000");
  await page
    .getByLabel("配音预估金额上限（CNY，可留空）", { exact: true })
    .fill("0.16");
  await page.getByRole("button", { name: "保存新的授权", exact: true }).click();
  await page
    .getByRole("button", { name: "开始 / 继续整片制作", exact: true })
    .click();
  let finished = await waitRun(run.id);
  assert.equal(
    finished.status,
    "ready_for_review",
    JSON.stringify(ctx.production.detail(run.id)),
  );
  assert.equal(speechCalls, 5);
  assert.equal(
    ctx.production.records.attempts(run.id).length,
    modelCalls + speechCalls,
  );
  await page
    .getByLabel("整片节奏", { exact: true })
    .waitFor({ timeout: 15000 });
  assert.equal(
    await page.getByLabel("整片节奏", { exact: true }).inputValue(),
    "1.2",
  );
  await page.locator("video").evaluate((v) => (v as HTMLVideoElement).play());
  await page.waitForTimeout(500);
  await page.locator("video").evaluate((v) => (v as HTMLVideoElement).pause());
  assert.equal(
    await page
      .locator("video")
      .evaluate((v) => (v as HTMLVideoElement).playbackRate),
    1.2,
  );
  await page.screenshot({
    path: join(evidence, "preview-browser.png"),
    fullPage: true,
  });
  await page.getByLabel("我已观看当前完整预览，并确认可正式导出").check();
  await page
    .getByLabel("观看评价 / 处理意见")
    .fill("隔离模拟浏览器验收，不代表用户对真实成片的观看确认。");
  await page
    .getByRole("button", { name: "确认并导出 1080p 视频", exact: true })
    .click();
  for (
    let i = 0;
    i < 100 && !ctx.production.records.get(run.id).exportJobId;
    i++
  )
    await new Promise((r) => setTimeout(r, 100));
  const exportId = ctx.production.records.get(run.id).exportJobId!;
  await waitJob(exportId);
  ctx.production.detail(run.id);
  const manifest = JSON.parse(
      await readFile(join(root, "exports", exportId, "manifest.json"), "utf8"),
    ),
    metadata = await probe(join(root, "exports", exportId, "video.mp4"));
  assert.equal(manifest.playbackRate, 1.2);
  assert.equal(manifest.frames, 1800);
  assert.ok(
    metadata.streams.some(
      (s) => s.codec_type === "video" && s.width === 1920 && s.height === 1080,
    ),
  );
  const before = ctx.store.project(p.id),
    heads = ctx.visuals.repo.project(p.id).scenes.map((s) => s.head),
    track = new NarrationRepository(ctx.store).get(p.id, before.scenes[0].id);
  new NarrationRepository(ctx.store).edit(
    p.id,
    before.scenes[0].id,
    before.revision,
    track.version,
    [
      {
        id: track.cues[0].id,
        text: "这是修改后的第一句旁白，用来验证局部重做只为变化的句子调用配音服务。",
      },
    ],
  );
  let updated = ctx.store.project(p.id);
  updated = ctx.store.replace({ ...updated, approved: true }, updated.revision);
  const redo = ctx.production.create(p.id, {
    requestId: crypto.randomUUID(),
    revision: updated.revision,
    brief: run.brief,
    budget: {
      ...finished.budget,
      maxSpeechCalls: 1,
      maxSpeechCharacters: 500,
      maxSpeechCost: 0.04,
    },
    vision: true,
    fromApproved: true,
  });
  ctx.production.start(redo.id, redo.version);
  finished = await waitRun(redo.id);
  assert.equal(
    finished.status,
    "ready_for_review",
    JSON.stringify(ctx.production.detail(redo.id)),
  );
  assert.equal(speechCalls, 6);
  assert.equal(finished.pages.filter((p) => p.status === "reused").length, 4);
  assert.deepEqual(
    ctx.store
      .project(p.id)
      .scenes.slice(1)
      .map((s) => s.audio),
    before.scenes.slice(1).map((s) => s.audio),
  );
  assert.deepEqual(
    ctx.visuals.repo
      .project(p.id)
      .scenes.slice(1)
      .map((s) => s.head),
    heads.slice(1),
  );
  assert.deepEqual(errors, []);
  await writeFile(
    join(evidence, "result.json"),
    JSON.stringify(
      {
        checkedAt: new Date().toISOString(),
        root,
        passed: true,
        projectId: p.id,
        runId: run.id,
        redoId: redo.id,
        exportId,
        modelCalls,
        speechCalls,
        manifest,
        browserErrors: errors,
        realProviderVerified: false,
      },
      null,
      2,
    ),
  );
  console.log({
    passed: true,
    modelCalls,
    speechCalls,
    frames: manifest.frames,
    localRedoExtraSpeech: 1,
  });
} finally {
  await browser?.close();
  await ctx.app.close();
  remote.closeAllConnections();
  await new Promise<void>((r) => remote.close(() => r()));
}
