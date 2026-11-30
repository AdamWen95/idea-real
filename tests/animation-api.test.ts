import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildApp } from "../server/app.js";
import { NarrationRepository } from "../server/narration/repository.js";
test("sentence routes enforce ownership/CAS and expose missing bindings without moving them onto another cue", async () => {
  const root = mkdtempSync(join(tmpdir(), "idea-animation-api-")),
    { app, store, visuals, token } = await buildApp(root),
    headers = { host: "127.0.0.1:4327", "x-ideareel-token": token };
  try {
    let p = store.create({
      title: "时间轴",
      scenes: [
        {
          id: crypto.randomUUID(),
          kind: "title",
          title: "语音动作",
          narration: "第一句。第二句。",
        },
      ],
    });
    const repo = new NarrationRepository(store),
      track = repo.get(p.id, p.scenes[0].id);
    p = store.replace(
      {
        ...p,
        approved: true,
        scenes: p.scenes.map((s) => ({
          ...s,
          audio: {
            hash: "fixture",
            duration: 2,
            clips: track.cues.map((c) => ({
              assetId: crypto.randomUUID(),
              cueId: c.id,
              text: c.text,
              duration: 1,
              samples: 48000,
            })),
          },
        })),
      },
      p.revision,
    );
    const visual = visuals.repo.project(p.id),
      action = {
        id: "show",
        target: "dot",
        label: "显示圆点",
        kind: "reveal",
        enabled: true,
        from: { cueId: track.cues[0].id, edge: "start", offsetFrames: 0 },
        to: { cueId: track.cues[0].id, edge: "end", offsetFrames: 0 },
      };
    const program = visuals.repo.draft(p.id, {
      headVersion: visual.scenes[0].head.version,
      sceneId: p.scenes[0].id,
      source:
        'export function render(d){d.reveal("show",()=>d.circle(300,300,40));}',
      filmKitId: visual.kit.id,
      components: [],
      assetIds: [],
      data: {},
      actions: [action],
    });
    const url = `/api/projects/${p.id}/narration/${p.scenes[0].id}`;
    const detail = (await app.inject({ url, headers })).json();
    assert.equal(detail.resolved.actions[0].startFrame, 0);
    assert.equal(detail.resolved.actions[0].endFrame, 30);
    const saved = await app.inject({
      method: "PUT",
      url,
      headers,
      payload: {
        revision: p.revision,
        version: track.version,
        cues: [track.cues[1]],
      },
    });
    assert.equal(saved.statusCode, 200);
    assert.equal(
      (
        await app.inject({
          method: "PUT",
          url,
          headers,
          payload: {
            revision: p.revision,
            version: track.version,
            cues: track.cues,
          },
        })
      ).statusCode,
      409,
    );
    const next = (await app.inject({ url, headers })).json();
    assert.equal(next.track.cues[0].id, track.cues[1].id);
    assert.equal(next.resolved.issues[0].code, "CUE_MISSING");
    const disabled = {
      id: action.id,
      target: action.target,
      label: action.label,
      kind: action.kind,
      enabled: false,
    };
    const retimed = await app.inject({
      method: "POST",
      url: url + "/retime",
      headers,
      payload: {
        revision: saved.json().project.revision,
        headVersion: next.head.version,
        programId: program.id,
        actions: [disabled],
      },
    });
    assert.equal(retimed.statusCode, 200);
    assert.equal(retimed.json().source, program.source);
    assert.equal("from" in retimed.json().actions[0], false);
    const fresh = (await app.inject({ url, headers })).json();
    assert.deepEqual(fresh.resolved.issues, []);
    assert.equal(
      (
        await app.inject({
          url: `/api/projects/${crypto.randomUUID()}/narration/${p.scenes[0].id}`,
          headers,
        })
      ).statusCode,
      404,
    );
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
