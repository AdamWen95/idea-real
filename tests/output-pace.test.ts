import test from "node:test";
import assert from "node:assert/strict";
import { OutputRate, outputClock, pacedRange } from "../shared/output-pace.js";
import { fixture, brief } from "./helpers/director.js";
import { ProductionRecords } from "../server/production/records.js";
import { productionExportGate } from "../server/production/gate.js";
import { VisualRenderer } from "../server/visuals/render.js";
import { filmSignature } from "../server/production/film-check.js";
import { EventEmitter } from "node:events";

test("whole-film pace uses one absolute clock and a bounded final frame tail", () => {
  assert.equal(OutputRate.parse(1.2), 1.2);
  assert.equal(outputClock(86.3, 1.2).frames, 2158);
  const out = outputClock(86.3, 1.25);
  assert.equal(out.frames, 2072);
  assert.equal(out.duration, 2072 / 30);
  assert.ok(out.paddingSeconds >= 0 && out.paddingSeconds < 1 / 30);
  const a = pacedRange(0, 577600, 1.25),
    b = pacedRange(577600, 1302400, 1.25);
  assert.equal(a.startSample + a.durationSamples, b.startSample);
  assert.equal(b.startSample + b.durationSamples, Math.round(1880000 / 1.25));
  assert.deepEqual(pacedRange(31, 123, 1), {
    startSample: 31,
    durationSamples: 123,
  });
  assert.equal(OutputRate.parse(undefined), 1);
  assert.throws(() => OutputRate.parse(0));
  assert.throws(() => OutputRate.parse(3));
});

test("formal export rejects a pace different from the user's reviewed pace", () => {
  const f = fixture();
  try {
    const renderer = new VisualRenderer(f.store, {
        events: new EventEmitter(),
      } as any),
      records = new ProductionRecords(f.store),
      r = records.create(f.project.id, {
        requestId: crypto.randomUUID(),
        revision: f.project.revision,
        brief,
        budget: { maxCalls: 0 },
      }),
      signature = filmSignature(renderer, f.project.id);
    records.patch(r.id, {
      status: "ready_for_review",
      reviewedAt: new Date().toISOString(),
      reviewedPlaybackRate: 1.25,
      signature,
      exportJobId: "export",
    });
    const job: any = {
      id: "export",
      kind: "export",
      payload: {
        productionId: r.id,
        productionSignature: signature,
        playbackRate: 1,
      },
    };
    assert.throws(
      () => productionExportGate(f.store, f.project, job, renderer),
      /观看|节奏/,
    );
    job.payload.playbackRate = 1.25;
    assert.doesNotThrow(() =>
      productionExportGate(f.store, f.project, job, renderer),
    );
  } finally {
    f.clean();
  }
});
