import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { DirectorService } from "../server/agent/service.js";
import { fixture, brief } from "./helpers/director.js";
import { directorConfig, hash } from "../server/agent/config.js";
import { DirectorRoles } from "../shared/director.js";
import {
  parseDirectorResponse,
  buildDirectorRequest,
} from "../server/agent/protocol.js";

test("Responses preserves encrypted reasoning and tool call IDs across approval, counts requests and never switches API", async () => {
  const f = fixture();
  let count = 0;
  const bodies: Record<string, any>[] = [];
  const remote = createServer(async (req, res) => {
    assert.equal(req.url, "/v1/responses");
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    bodies.push(body);
    count++;
    const args =
      count === 1
        ? {
            summary: "缓存原理",
            scenes: [{ kind: "title", title: "缓存", durationHint: 20 }],
          }
        : { message: "本次测试在用户处理处停止" };
    res.end(
      JSON.stringify({
        object: "response",
        id: `resp_${count}`,
        status: "completed",
        output: [
          {
            type: "reasoning",
            id: `rs_${count}`,
            summary: [],
            encrypted_content: `opaque-${count}`,
          },
          {
            type: "function_call",
            id: `fc_${count}`,
            call_id: `call_${count}`,
            name: count === 1 ? "propose_storyboard" : "request_user",
            arguments: JSON.stringify(args),
            status: "completed",
          },
        ],
        usage: { input_tokens: 100, output_tokens: 40 },
      }),
    );
  });
  await new Promise<void>((r) => remote.listen(0, "127.0.0.1", r));
  const config = f.store.setting<any>("providers");
  config.text.baseUrl = `http://127.0.0.1:${(remote.address() as { port: number }).port}/v1`;
  config.text.model = "gpt-6.1-sol";
  config.text.inputPrice = 1;
  config.text.outputPrice = 2;
  f.store.setSetting("providers", config);
  f.store.setSetting("director.roles", {
    ...f.store.setting<object>("director.roles"),
    protocol: "responses",
  });
  const service = new DirectorService(f.store, { key: async () => "" });
  try {
    const r = service.create(f.project.id, {
      requestId: crypto.randomUUID(),
      revision: 1,
      brief,
      budget: { maxCalls: 2, maxOutputTokens: 4096 },
    });
    await service.start(r.id, r.version);
    await service.idle();
    const first = service.records.get(r.id);
    assert.equal(first.status, "awaiting_approval");
    assert.equal(count, 1);
    const approved = service.approve(r.id, first.version, first.proposal!.id);
    await service.start(r.id, approved.version);
    await service.idle();
    assert.equal(service.records.get(r.id).status, "awaiting_user");
    assert.equal(count, 2);
    assert.equal(bodies[0].store, false);
    assert.deepEqual(bodies[0].include, ["reasoning.encrypted_content"]);
    assert.equal(bodies[0].max_output_tokens, 4096);
    assert.equal(bodies[0].max_completion_tokens, undefined);
    assert.equal(bodies[0].previous_response_id, undefined);
    assert.equal(bodies[0].tools[0].type, "function");
    assert.equal(bodies[0].tools[0].function, undefined);
    assert.ok(
      bodies[1].input.some(
        (x: any) =>
          x.type === "reasoning" && x.encrypted_content === "opaque-1",
      ),
    );
    assert.ok(
      bodies[1].input.some(
        (x: any) => x.type === "function_call_output" && x.call_id === "call_1",
      ),
    );
    assert.ok(
      bodies[1].input.some(
        (x: any) => x.type === "function_call" && x.call_id === "call_1",
      ),
    );
    assert.equal(service.records.attempts(r.id)[0].cost, 0.00018);
  } finally {
    await service.stop();
    remote.closeAllConnections();
    await new Promise<void>((r) => remote.close(() => r()));
    f.clean();
  }
});
test("default Chat settings keep existing configuration fingerprints", () => {
  const f = fixture();
  try {
    const original = f.store.setting<any>("director.roles");
    for (const role of ["director", "author", "reviewer"])
      original[role].model = "fixture";
    const expected = hash({
      provider: f.store.setting<any>("providers").text,
      roles: original,
      key: null,
    });
    assert.equal(directorConfig(f.store).configHash, expected);
    assert.equal(DirectorRoles.parse({}).protocol, "chat-completions");
  } finally {
    f.clean();
  }
});
test("Responses refuses incomplete, unknown tools, multiple calls, missing encrypted context and top-level text shortcuts", () => {
  const fc = {
    type: "function_call",
    id: "fc_one",
    call_id: "call_one",
    name: "request_user",
    arguments: '{"message":"hello"}',
    status: "completed",
  };
  const base = {
    object: "response",
    id: "resp_one",
    status: "completed",
    output: [fc],
  };
  for (const value of [
    { ...base, status: "incomplete" },
    {
      ...base,
      output: [{ type: "web_search_call", id: "web_one", status: "completed" }],
    },
    { ...base, output: [fc, { ...fc, id: "fc_two", call_id: "call_two" }] },
    { ...base, output: [{ type: "reasoning", id: "rs_one", summary: [] }, fc] },
    { ...base, output: [], output_text: "not accepted" },
    {
      ...base,
      output: [
        {
          type: "message",
          id: "msg_one",
          role: "assistant",
          status: "completed",
          content: [{ type: "refusal", refusal: "not accepted" }],
        },
      ],
    },
  ])
    assert.throws(() => parseDirectorResponse(value, true));
});
test("Responses failure counts once and never falls back to Chat or leaks the active key", async () => {
  const f = fixture();
  const suffixes: string[] = [];
  const key = "fixture-secret-only";
  f.store.setSetting("director.roles", {
    ...f.store.setting<object>("director.roles"),
    protocol: "responses",
  });
  const service = new DirectorService(f.store, {
    key: async () => key,
    request: async (c, k, s) => {
      suffixes.push(s);
      return {
        data: {
          object: "response",
          id: "resp_bad",
          status: "incomplete",
          output_text: key,
          output: [],
          usage: { input_tokens: 50, output_tokens: 100 },
        },
      };
    },
  });
  try {
    const r = service.create(f.project.id, {
      requestId: crypto.randomUUID(),
      revision: 1,
      brief,
      budget: { maxCalls: 3, maxOutputTokens: 4096 },
    });
    await service.start(r.id, r.version);
    await service.idle();
    assert.deepEqual(suffixes, ["responses"]);
    assert.equal(service.records.get(r.id).status, "failed");
    const attempts = service.records.attempts(r.id);
    assert.equal(attempts.length, 1);
    assert.equal(attempts[0].outputTokens, 100);
    assert.equal(
      JSON.stringify({ run: service.records.get(r.id), attempts }).includes(
        key,
      ),
      false,
    );
  } finally {
    await service.stop();
    f.clean();
  }
});
test("Responses assistant phase survives parsing and request replay, including explicit null and omission", () => {
  const f = fixture();
  const service = new DirectorService(f.store);
  try {
    f.store.setSetting("director.roles", {
      ...f.store.setting<object>("director.roles"),
      protocol: "responses",
    });
    const r = service.create(f.project.id, {
      requestId: crypto.randomUUID(),
      revision: 1,
      brief,
      budget: { maxCalls: 0, maxOutputTokens: 4096 },
    });
    for (const phase of ["commentary", "final_answer", null, undefined]) {
      const output = {
        type: "message",
        id: "msg_phase",
        role: "assistant",
        status: "completed",
        ...(phase === undefined ? {} : { phase }),
        content: [{ type: "output_text", text: "准备下一步", annotations: [] }],
      };
      const message = parseDirectorResponse(
        {
          object: "response",
          id: "resp_phase",
          status: "completed",
          output: [output],
        },
        true,
      );
      const replay = buildDirectorRequest(
        { ...r, messages: [...r.messages, message] },
        "fixture",
        {},
      ).body as { input: Record<string, unknown>[] };
      const replayed = replay.input.find((item) => item.id === "msg_phase")!;
      assert.equal(replayed.phase, phase);
      assert.equal(Object.hasOwn(replayed, "phase"), phase !== undefined);
    }
  } finally {
    f.clean();
  }
});
