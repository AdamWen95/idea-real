import test from "node:test";
import assert from "node:assert/strict";
import { resolveAnimations } from "../shared/animation.js";
import type { CueTiming } from "../shared/sandbox.js";
const cue = (id: string, startSample: number, endSample: number) =>
  ({
    id,
    sceneId: "scene",
    assetId: "asset",
    text: "句子",
    startSample,
    endSample,
    sceneStartSample: 0,
    sampleRate: 48000,
  }) as CueTiming;
const first = "cue-" + "a".repeat(24),
  second = "cue-" + "b".repeat(24);
const action = {
  id: "reveal-array",
  target: "array",
  label: "出现数组",
  kind: "reveal" as const,
  enabled: true,
  from: { cueId: first, edge: "start" as const, offsetFrames: 0 },
  to: { cueId: first, edge: "end" as const, offsetFrames: 0 },
};
test("action bounds follow measured samples with at most one frame rounding", () => {
  const result = resolveAnimations([action], [cue(first, 48001, 96001)], 120);
  assert.deepEqual(result.issues, []);
  assert.equal(result.actions[0].startFrame, 31);
  assert.equal(result.actions[0].endFrame, 61);
  const moved = resolveAnimations(
    [{ ...action, from: { ...action.from, offsetFrames: -1 } }],
    [cue(first, 48001, 96001)],
    120,
  );
  assert.equal(moved.actions[0].startFrame, 30);
});
test("length/rate changes retime matching IDs; deleted cues never bind to the next sentence", () => {
  const a = {
    ...action,
    id: "move-dot",
    from: { ...action.from, cueId: second },
    to: { ...action.to, cueId: second },
  };
  assert.equal(
    resolveAnimations(
      [a],
      [cue(first, 0, 48000), cue(second, 48000, 96000)],
      120,
    ).actions[0].startFrame,
    30,
  );
  assert.equal(
    resolveAnimations(
      [a],
      [cue(first, 0, 72000), cue(second, 72000, 144000)],
      120,
    ).actions[0].startFrame,
    45,
  );
  assert.equal(
    resolveAnimations([action, a], [cue(second, 0, 72000)], 120).issues[0].code,
    "CUE_MISSING",
  );
  const disabled = {
    id: action.id,
    target: action.target,
    label: action.label,
    kind: action.kind,
    enabled: false,
  };
  assert.deepEqual(
    resolveAnimations([disabled, a], [cue(second, 0, 72000)], 120).issues,
    [],
  );
});
test("negative, reversed, out-of-scene and duplicate actions cannot silently pass", () => {
  assert.equal(
    resolveAnimations(
      [{ ...action, to: { ...action.to, edge: "start", offsetFrames: -1 } }],
      [cue(first, 0, 48000)],
      120,
    ).issues[0].code,
    "ACTION_RANGE",
  );
  assert.equal(
    resolveAnimations([action], [cue(first, 0, 480000)], 100).issues[0].code,
    "ACTION_RANGE",
  );
  assert.throws(() =>
    resolveAnimations([action, action], [cue(first, 0, 48000)], 120),
  );
});
