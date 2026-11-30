import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JobPanel } from "../web/src/JobPanel.js";
import { type Job, type CallRecord } from "../shared/schema.js";
// Complete chart-label coverage now runs against the actual Canvas renderer in sandbox/phase3-live.ts.
test("task view distinguishes unknown usage and exposes access to older history", () => {
  const job: Job = {
    id: "j",
    projectId: "p",
    revision: 1,
    kind: "speech",
    status: "completed",
    progress: 100,
    message: "ok",
    createdAt: "2026-10-16T00:00:00Z",
    updatedAt: "2026-10-16T00:00:01Z",
    payload: {},
  };
  const call: CallRecord = {
    id: "c",
    jobId: "j",
    projectId: "p",
    provider: "text",
    status: "uncertain",
    cost: null,
    currency: "USD",
    createdAt: job.createdAt,
  };
  const markup = renderToStaticMarkup(
    createElement(JobPanel, {
      jobs: Array.from({ length: 9 }, (_, i) => ({ ...job, id: `job-${i}` })),
      calls: [call],
      revision: 1,
      onCancel: () => {},
      onRetry: () => {},
      disabled: false,
    }),
  );
  assert.match(markup, /Token <b>未知/);
  assert.match(markup, /显示更多历史记录/);
  const partial = renderToStaticMarkup(
    createElement(JobPanel, {
      jobs: [],
      calls: [{ ...call, inputTokens: 12 }],
      revision: 1,
      onCancel: () => {},
      onRetry: () => {},
      disabled: false,
    }),
  );
  assert.match(partial, /12 \+ 部分未知/);
});
