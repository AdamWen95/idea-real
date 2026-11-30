import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fixture, brief, tool } from "./helpers/director.js";
import { ProductionRecords } from "../server/production/records.js";
import {
  reserveProduction,
  settleProduction,
} from "../server/production/budget.js";
import { ProductionActions } from "../server/production/actions.js";
import { DirectorService } from "../server/agent/service.js";
import { resumeDirector } from "../server/production/recovery.js";

function setup(budget: Record<string, unknown> = {}) {
  const f = fixture(),
    records = new ProductionRecords(f.store);
  const r = records.create(f.project.id, {
    requestId: randomUUID(),
    revision: f.project.revision,
    brief,
    budget: {
      maxCalls: 4,
      maxOutputTokens: 4096,
      totalOutputTokens: 8192,
      maxSpeechCalls: 2,
      maxSpeechCharacters: 12,
      maxSpeechCost: 0.001,
      ...budget,
    },
  });
  records.patch(r.id, { status: "running" });
  records.link(r.id, "speech-job", "job");
  return { ...f, records, r };
}
const speech = (id: string) => ({
  id,
  model: "qwen3-tts-flash",
  kind: "speech" as const,
  reservedTokens: 0,
  reservedCharacters: 6,
  reservedCost: 0.00048,
  currency: "CNY",
});

for (const [label,limits] of [
  ['character',{maxSpeechCharacters:5}],
  ['money',{maxSpeechCost:0.00047}],
] as const) test(`speech ${label} cap blocks dispatch independently of the call cap`,()=>{
  const f=setup(limits);
  try{assert.throws(()=>reserveProduction(f.store,'speech-job',speech('blocked')),/额度/);assert.equal(f.records.attempts(f.r.id).length,0);}
  finally{f.clean();}
});
test('a monetary speech cap rejects unknown pricing rather than treating it as zero',()=>{
  const f=setup();try{assert.throws(()=>reserveProduction(f.store,'speech-job',{...speech('unknown-price'),reservedCost:null}),/额度/);assert.equal(f.records.attempts(f.r.id).length,0);}finally{f.clean();}
});

test("speech and model share calls; speech consumes its own character/cost caps", () => {
  const f = setup();
  try {
    reserveProduction(f.store, f.r.id, {
      id: "model",
      model: "mock",
      reservedTokens: 4096,
    });
    reserveProduction(f.store, "speech-job", speech("s1"));
    settleProduction(f.store, "s1", {
      status: "completed",
      characters: 4,
      cost: 0.00032,
    });
    reserveProduction(f.store, "speech-job", speech("s2"));
    settleProduction(f.store, "s2", { status: "failed" });
    assert.throws(
      () => reserveProduction(f.store, "speech-job", speech("s3")),
      /额度/,
    );
    assert.equal(f.records.attempts(f.r.id).length, 3);
    assert.equal(f.records.attempts(f.r.id)[1].characters, 4);
  } finally {
    f.clean();
  }
});
test("missing speech authorization is zero and recovery retains uncertain reservations", () => {
  const f = setup({ maxSpeechCalls: 0 });
  try {
    assert.throws(
      () => reserveProduction(f.store, "speech-job", speech("s1")),
      /额度/,
    );
    f.records.patch(f.r.id, { budget: { ...f.r.budget, maxSpeechCalls: 2 } });
    reserveProduction(f.store, "speech-job", speech("s1"));
    f.records.recover();
    f.records.patch(f.r.id, { status: "running" });
    assert.throws(
      () => reserveProduction(f.store, "speech-job", speech("s2")),
      /核对/,
    );
    settleProduction(f.store, "s1", {
      acknowledgedAt: new Date().toISOString(),
    });
    reserveProduction(f.store, "speech-job", speech("s2"));
    assert.equal(f.records.attempts(f.r.id)[0].reservedCharacters, 6);
  } finally {
    f.clean();
  }
});
test("budget cannot be reduced below spent or reserved speech usage", () => {
  const f = setup();
  try {
    reserveProduction(f.store, "speech-job", speech("s1"));
    settleProduction(f.store, "s1", { status: "failed" });
    const r = f.records.patch(f.r.id, { status: "paused" });
    const actions = new ProductionActions(
      f.records,
      {} as any,
      {} as any,
      {} as any,
    );
    assert.throws(
      () =>
        actions.budget(r.id, r.version, {
          ...r.budget,
          maxSpeechCharacters: 5,
        }),
      /已|额度/,
    );
  } finally {
    f.clean();
  }
});
test("resumed director follows a revised parent output cap without clearing attempts", async () => {
  const f = setup();
  let sent: any;
  const director = new DirectorService(f.store, {
    key: async () => "",
    request: async (_c, _k, _s, body) => {
      sent = body;
      return { data: tool("request_user", { message: "模拟停点" }) };
    },
  });
  try {
    const child = director.create(
      f.project.id,
      {
        requestId: randomUUID(),
        revision: f.project.revision,
        brief,
        budget: { maxCalls: 5, maxOutputTokens: 8192 },
      },
      { parentId: f.r.id, mode: "planning" },
    );
    f.records.link(f.r.id, child.id, "director");
    await resumeDirector(f.records, director, f.r.id, child.id);
    await director.idle();
    assert.equal(sent.max_completion_tokens, 4096);
    assert.equal(f.records.attempts(f.r.id)[0].reservedTokens, 4096);
  } finally {
    await director.stop();
    f.clean();
  }
});
