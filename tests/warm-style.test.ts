import test from "node:test";
import assert from "node:assert/strict";
import { warmComponents, warmComponentNames } from "../shared/style-packs/warm-components.js";
import { warmExampleSource } from "../shared/style-packs/warm-example.js";
import { styleAuthoringGuide } from "../shared/style-packs/guides.js";
import { inspectCode } from "../server/quality/code.js";
import { VisualRepository } from "../server/visuals/repository.js";
import { digest } from "../server/visuals/fingerprint.js";
import { fixture, brief } from "./helpers/director.js";
import { DirectorService } from "../server/agent/service.js";
import { buildDirectorRequest } from "../server/agent/protocol.js";
import { reviewPrompt, repairPrompt } from "../server/quality/prompts.js";

test("warm library freezes original sources, validates selection, collisions and total size", () => {
  const f = fixture(), repo = new VisualRepository(f.store);
  try {
    const input = { label: "暖色叙事", style: "warm", components: [], library: [...warmComponentNames] };
    const original = structuredClone(input), kit = repo.createKit(f.project.id, input);
    assert.deepEqual(input, original);
    assert.equal(kit.components.length, 5);
    assert.equal("library" in kit, false);
    for (const c of kit.components) assert.equal(c.hash, digest({ name: c.name, source: c.source, sample: c.sample }));
    assert.throws(() => repo.createKit(f.project.id, { ...input, style: "tech" }), /暖色/);
    assert.throws(() => repo.createKit(f.project.id, { ...input, library: ["warmCup", "warmCup"] }), /重复/);
    assert.throws(() => repo.createKit(f.project.id, { ...input, library: ["remoteComponent"] }));
    assert.throws(() => repo.createKit(f.project.id, { ...input, components: [{ name: "warmCup", source: "export function render(){}" }] }), /重复/);
    assert.throws(() => repo.createKit(f.project.id, { ...input, components: Array.from({ length: 8 }, (_, i) => ({ name: `Custom${i}`, source: "export function render(){}" })) }), /最多12/);
    assert.deepEqual(repo.kit(kit.id), kit);
  } finally { f.clean(); }
});

test("every library component and worked page passes the actual bounded SDK code checker", async () => {
  for (const c of warmComponents) assert.deepEqual(await inspectCode(c.source, [], []), [], c.name);
  assert.deepEqual(await inspectCode(warmExampleSource, [], [...warmComponentNames]), []);
});

test("author receives the selected style and worked example; review separates evidence from preferences", () => {
  const f = fixture();
  try {
    const run = new DirectorService(f.store).create(f.project.id, { requestId: crypto.randomUUID(), revision: 1, brief, budget: { maxCalls: 0 } });
    run.phase = "visuals";
    const request = buildDirectorRequest(run, "fixture", { visuals: { filmKit: { style: "warm" } } });
    assert.match(JSON.stringify(request.body), /warmNotebook/);
    assert.match(JSON.stringify(request.body), /narrationAnchor/);
    assert.doesNotMatch(styleAuthoringGuide("tech"), /warmNotebook/);
    const review = reviewPrompt({ storyBeats: [], style: "warm" }, [0, 2]);
    assert.match(review, /uncertain/);
    assert.match(review, /流程图、公式、图表/);
    assert.match(review, /storyBeats/);
  } finally { f.clean(); }
});
