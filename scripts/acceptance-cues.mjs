import { chromium } from "playwright-core";
import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
const base = process.env.IDEAREEL_URL ?? "http://127.0.0.1:4327",
  folder = ".local/phase4/browser";
await mkdir(folder, { recursive: true });
let token = "";
async function api(path, method = "GET", body) {
  const r = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json", "x-ideareel-token": token },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const d = await r.json();
  if (!r.ok) throw Error(d.error);
  return d;
}
token = (await api("/api/bootstrap")).token;
async function waitJob(id, job) {
  for (let i = 0; i < 240; i++) {
    const d = await api(`/api/projects/${id}`),
      j = d.jobs.find((j) => j.id === job.id);
    if (j.status === "completed") return d.project;
    if (!["queued", "running"].includes(j.status)) throw Error(j.message);
    await new Promise((r) => setTimeout(r, 250));
  }
  throw Error("Local job still running");
}
async function fixture(label) {
  let p = await api("/api/projects", "POST", {
    title: `逐句浏览器验收 · ${label} · ${Date.now()}`,
  });
  p = await api(`/api/projects/${p.id}`, "PUT", {
    revision: p.revision,
    title: p.title,
    idea: "本地浏览器测试，不调用模型。",
    theme: p.theme,
    speech: p.speech,
    scenes: [0, 1].map((i) => ({
      id: crypto.randomUUID(),
      kind: "title",
      title: `第${i + 1}页`,
      narration: i ? "这是保持不变的第二页。" : "出现对象。继续观察。",
    })),
  });
  p = await api(`/api/projects/${p.id}/approve`, "POST", {
    revision: p.revision,
  });
  p = await waitJob(
    p.id,
    await api(`/api/projects/${p.id}/jobs`, "POST", {
      revision: p.revision,
      kind: "speech",
    }),
  );
  for (const s of p.scenes) {
    const state = await api(`/api/projects/${p.id}/narration/${s.id}`),
      v = await api(`/api/projects/${p.id}/visuals`),
      head = v.scenes.find((x) => x.head.sceneId === s.id).head;
    const cue = state.track.cues[0].id,
      program = await api(`/api/projects/${p.id}/programs`, "POST", {
        revision: p.revision,
        headVersion: head.version,
        sceneId: s.id,
        filmKitId: v.kit.id,
        components: [],
        assetIds: [],
        data: {},
        actions: [
          {
            id: "show",
            target: "dot",
            label: "出现对象",
            kind: "reveal",
            enabled: true,
            from: { cueId: cue, edge: "start", offsetFrames: 0 },
            to: { cueId: cue, edge: "end", offsetFrames: 0 },
          },
        ],
        source:
          'export function render(d){d.clear();d.text("逐句界面测试",120,150,{size:56});d.reveal("show",()=>d.circle(700,450,100,{fill:d.theme.colors.accent}));}',
      });
    let check = await api(`/api/visuals/programs/${program.id}/check`, "POST", {
      times: [0, 1],
    });
    for (
      let i = 0;
      ["queued", "running"].includes(check.status) && i < 120;
      i++
    ) {
      await new Promise((r) => setTimeout(r, 500));
      check = await api(`/api/visuals/checks/${check.id}`);
    }
    if (check.status !== "completed") throw Error(check.message);
    const latest = await api(`/api/projects/${p.id}/visuals`);
    await api(`/api/projects/${p.id}/visuals/accept`, "POST", {
      sceneId: s.id,
      programId: program.id,
      headVersion: latest.scenes.find((x) => x.head.sceneId === s.id).head
        .version,
    });
  }
  return p;
}
const browser = await chromium.launch({
  executablePath:
    process.env.IDEAREEL_BROWSER ??
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const results = [];
try {
  for (const mode of ["domains", "race"]) {
    const p = await fixture(mode),
      page = await browser.newPage({ viewport: { width: 1600, height: 1100 } }),
      errors = [];
    page.setDefaultTimeout(30000);
    page.on("pageerror", (e) => errors.push(e.message));
    try {
      await page.goto(base);
      await page.getByRole("button", { name: new RegExp(p.title) }).click();
      await page.getByLabel("第1句旁白", { exact: true }).waitFor();
      if (mode === "domains") {
        await page.locator(".cue-timeline summary").click();
        const offset = page.getByLabel("出现对象from帧偏移");
        await offset.fill("2");
        assert.equal(
          await page.getByLabel("第1句旁白", { exact: true }).isDisabled(),
          true,
          "unsaved actions must protect narration editing",
        );
        await offset.fill("0");
        await page
          .getByLabel("第1句旁白", { exact: true })
          .fill("出现对象，并保持输入圆点的形状。");
        assert.equal(
          await offset.isDisabled(),
          true,
          "unsaved narration must protect action editing",
        );
        await page
          .getByRole("button", { name: "保存逐句旁白", exact: true })
          .click();
        await page
          .getByText(
            "逐句旁白已保存。请重新确认分镜并制作配音，未改句子会复用已有音频。",
            { exact: true },
          )
          .waitFor();
        assert.equal(
          await page.getByLabel("第1句旁白", { exact: true }).inputValue(),
          "出现对象，并保持输入圆点的形状。",
        );
      } else {
        let release, entered;
        const block = new Promise((r) => (release = r)),
          waiting = new Promise((r) => (entered = r));
        let once = true;
        await page.route(`**/api/projects/${p.id}`, async (route) => {
          if (once && route.request().method() === "GET") {
            once = false;
            const response = await route.fetch();
            entered();
            await block;
            await route.fulfill({ response });
          } else await route.continue();
        });
        const { title, idea, theme, speech, scenes } = p;
        let fresh = await api(`/api/projects/${p.id}`, "PUT", {
          title: title + " · 服务更新",
          idea,
          theme,
          speech,
          scenes,
          revision: p.revision,
        });
        fresh = await api(`/api/projects/${p.id}/approve`, "POST", {
          revision: fresh.revision,
        });
        await api(`/api/projects/${p.id}/jobs`, "POST", {
          revision: fresh.revision,
          kind: "speech",
        });
        await Promise.race([
          waiting,
          new Promise((_, reject) =>
            setTimeout(
              () => reject(Error("Refresh was not intercepted")),
              15000,
            ),
          ),
        ]);
        await page
          .getByLabel("第1句旁白", { exact: true })
          .fill("刷新期间输入的新句子，必须保留。");
        release();
        await page.waitForTimeout(500);
        assert.equal(
          await page.getByLabel("第1句旁白", { exact: true }).inputValue(),
          "刷新期间输入的新句子，必须保留。",
          "late project refresh discarded cue draft",
        );
        await page
          .getByText(/加载期间有新的编辑|保留.*草稿/)
          .first()
          .waitFor();
      }
      assert.deepEqual(errors, []);
      await page.screenshot({ path: `${folder}/${mode}.png`, fullPage: true });
      results.push({ mode, passed: true, projectId: p.id, pageErrors: errors });
    } catch (e) {
      results.push({ mode, passed: false, projectId: p.id, error: e.message });
      await page.screenshot({
        path: `${folder}/${mode}-failed.png`,
        fullPage: true,
      });
    } finally {
      await page.close();
    }
  }
  await writeFile(
    `${folder}/cue-editor.json`,
    JSON.stringify({ checkedAt: new Date().toISOString(), results }, null, 2),
  );
  console.log(JSON.stringify(results, null, 2));
  assert.ok(results.every((r) => r.passed));
} finally {
  await browser.close();
}
