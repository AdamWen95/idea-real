import { prepareScene } from "./page.mjs";
import { chromium } from "playwright-core";
import { readFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { once } from "node:events";
const emit = async (value) => {
  if (!process.stdout.write(JSON.stringify(value) + "\n"))
    await once(process.stdout, "drain");
};
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
let watchdog = setTimeout(() => process.exit(124), 90000);
watchdog.unref();
async function bounded(work) {
  let timer;
  try {
    return await Promise.race([
      work(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error("FRAME_TIMEOUT")), 10000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
function safeError(error) {
  const text = String(error?.message ?? "");
  for (const code of [
    "NON_DETERMINISTIC",
    "FRAME_TIMEOUT",
    "CHROMIUM_SANDBOX_UNAVAILABLE",
    "IMAGE_REQUIRED",
    "TEXT_OVERFLOW",
    "RENDER_EXPORT",
    "COMPONENT_EXPORT",
    "ANIMATION_LIMIT",
    "ANIMATION_INVALID",
    "ANIMATION_RANGE",
    "ACTION_NOT_FOUND",
    "CUE_OFFSET",
    "CAPTION_LINES",
  ])
    if (text.includes(code)) return code;
  const position = String(error?.stack ?? "").match(/blob:[^\s]+:(\d+):(\d+)/);
  return (
    "SCENE_RUNTIME_ERROR" +
    (position ? ` at ${position[1]}:${position[2]}` : "")
  );
}
let browser;
try {
  await mkdir("/tmp/home", { recursive: true });
  await mkdir("/tmp/cache", { recursive: true });
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 16 * 1024 * 1024) throw Error("INPUT_LIMIT");
    chunks.push(chunk);
  }
  const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (
    typeof input.source !== "string" ||
    input.source.length > 64000 ||
    !Array.isArray(input.times) ||
    input.times.length > 16
  )
    throw Error("INPUT_INVALID");
  const range = input.frameRange;
  if (
    range &&
    (!Number.isInteger(range.count) ||
      range.count < 1 ||
      range.count > 9000 ||
      range.fps !== 30 ||
      !Number.isFinite(range.from) ||
      range.from < 0 ||
      range.from + range.count / 30 > 300.001)
  )
    throw Error("FRAME_RANGE");
  if (range) {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => process.exit(124), 900000);
    watchdog.unref();
  }
  if (
    input.render &&
    (![960, 1920].includes(input.render.width) ||
      input.render.height !== (input.render.width * 9) / 16 ||
      input.render.images.length > 8 ||
      input.render.components.length > 12)
  )
    throw Error("RENDER_OPTIONS");
  browser = await chromium.launch({
    channel: "chromium",
    headless: true,
    chromiumSandbox: true,
    timeout: 20000,
    args: [
      "--disable-background-networking",
      "--disable-breakpad",
      "--disable-component-update",
    ],
  });
  const securityPage = await browser.newPage({
    viewport: { width: 960, height: 540 },
    deviceScaleFactor: 1,
    serviceWorkers: "block",
  });
  await securityPage.goto("chrome://sandbox");
  const security = await securityPage.locator("body").innerText();
  if (
    !/Seccomp-BPF sandbox\s+Yes/i.test(security) ||
    !/PID namespaces\s+Yes/i.test(security)
  )
    throw Error("CHROMIUM_SANDBOX_UNAVAILABLE");
  await emit({
    type: "security",
    uid: process.getuid(),
    chromiumSandbox: true,
    details: security.slice(0, 4000),
    runtime: "phase5-sdk-1",
  });
  await securityPage.close();
  const sdk = await readFile(
    new URL("./sdk.bundle.mjs", import.meta.url),
    "utf8",
  );
  let page = await prepareScene(browser, input, sdk, bounded);
  const samples = range
    ? [
        ...new Set([
          range.from,
          range.from + Math.floor((range.count - 1) / 2) / 30,
          range.from + (range.count - 1) / 30,
        ]),
      ]
    : input.times;
  const frames = [];
  const render = async (page, time, format = "png") => {
    const result = await bounded(() =>
      page.evaluate(({ time, format }) => window.__render(time, format), {
        time,
        format,
      }),
    );
    const bytes = Buffer.from(result.image, "base64");
    if (bytes.length > 4 * 1024 * 1024) throw Error("FRAME_OUTPUT_LIMIT");
    return { ...result, sha256: digest(bytes) };
  };
  for (let i = 0; i < samples.length; i++) {
    const time = samples[i];
    if (!Number.isFinite(time) || time < 0 || time > 300)
      throw Error("SAMPLE_TIME");
    const f = await render(page, time);
    frames.push({
      type: "frame",
      index: i,
      time,
      png: f.image,
      sha256: f.sha256,
      metrics: f.metrics,
    });
    if (!range)
      await emit({ type: "progress", index: i, count: samples.length });
  }
  for (let i = frames.length - 1; i >= 0; i--)
    if ((await render(page, frames[i].time)).sha256 !== frames[i].sha256)
      throw Error("NON_DETERMINISTIC");
  await page.close();
  page = await prepareScene(browser, input, sdk, bounded);
  for (const f of frames)
    if ((await render(page, f.time)).sha256 !== f.sha256)
      throw Error("NON_DETERMINISTIC");
  if (range) {
    await emit({
      type: "validated",
      sampleTimes: samples,
      metrics: frames.map((f) => f.metrics),
    });
    for (let i = 0; i < range.count; i++) {
      const time = range.from + i / 30,
        f = await render(page, time, "jpeg");
      await emit({
        type: "video_frame",
        index: i,
        time,
        image: f.image,
        sha256: f.sha256,
      });
    }
    await emit({
      type: "complete",
      count: range.count,
      determinism: "sampled-fresh-context-and-reverse-verified",
    });
  } else {
    for (const f of frames) await emit(f);
    await emit({
      type: "complete",
      count: frames.length,
      determinism: "fresh-context-and-reverse-verified",
    });
  }
  await page.close();
} catch (error) {
  let oomKills = 0;
  try {
    const events = await readFile("/sys/fs/cgroup/memory.events", "utf8");
    oomKills = Number(events.match(/^oom_kill (\d+)/m)?.[1] ?? 0);
  } catch {}
  await emit({ type: "error", message: safeError(error), oomKills });
  process.exitCode = 1;
} finally {
  const shutdown = setTimeout(() => process.exit(1), 5000);
  shutdown.unref();
  await browser?.close();
  clearTimeout(shutdown);
  clearTimeout(watchdog);
}
