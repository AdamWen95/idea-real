import { useEffect, useState } from "react";
import {
  directorStatusLabels,
  type DirectorDetail,
} from "../../shared/director.js";
import { kindLabels } from "../../shared/schema.js";
import { DirectorTiming } from "./DirectorTiming.js";
import { StoryBeatsSummary } from "./StoryBeats.js";
export function DirectorRunView({
  detail,
  busy,
  onAction,
}: {
  detail: DirectorDetail;
  busy: boolean;
  onAction: (action: string, body?: Record<string, unknown>) => Promise<void>;
}) {
  const { run: r, events, attempts } = detail;
  const [feedback, setFeedback] = useState(""),
    [ack, setAck] = useState(false),
    [maxCalls, setMaxCalls] = useState(r.budget.maxCalls),
    [tokens, setTokens] = useState(r.budget.maxOutputTokens);
  const [frames, setFrames] = useState<
    { runId: string; id: string; time?: number }[]
  >([]);
  useEffect(() => {
    setMaxCalls(r.budget.maxCalls);
    setTokens(r.budget.maxOutputTokens);
  }, [r.budget.maxCalls, r.budget.maxOutputTokens]);
  const previewIds = [...new Set(Object.values(r.visualChecks ?? {}))];
  const previewKey = previewIds.join("|") + r.version;
  useEffect(() => {
    let cancelled = false;
    void Promise.all(
      previewIds.map(async (id) => {
        const response = await fetch(`/api/visuals/checks/${id}`);
        if (!response.ok) throw Error();
        const data = (await response.json()) as {
          artifacts: { id: string; kind: string; time?: number }[];
        };
        return data.artifacts
          .filter((a) => a.kind === "frame")
          .map((a) => ({ ...a, runId: id }));
      }),
    )
      .then((groups) => {
        if (!cancelled) setFrames(groups.flat());
      })
      .catch(() => {
        if (!cancelled) setFrames([]);
      });
    return () => {
      cancelled = true;
    };
  }, [previewKey]);
  const ended = ["completed", "cancelled", "stale"].includes(r.status);
  const unknown = attempts.some(
    (a) =>
      (a.status === "uncertain" || a.status === "started") && !a.acknowledgedAt,
  );
  const knownCost =
    attempts.length > 0 && attempts.every((a) => a.cost !== null);
  const action = async (name: string, body?: Record<string, unknown>) => {
    await onAction(name, body);
    if (["start", "revise"].includes(name)) {
      setFeedback("");
      setAck(false);
    }
  };
  return (
    <div className="director-run">
      <section className="director-card">
        <div className="director-run-heading">
          <div>
            <div className="eyebrow">DIRECTOR RUN · v{r.version}</div>
            <h2>{directorStatusLabels[r.status]}</h2>
          </div>
          <span className="local-tag">项目 v{r.projectRevision}</span>
        </div>
        <p role="status">{r.message}</p>
        <DirectorTiming run={r} busy={busy} onAction={onAction} />
        <ol className="director-plan">
          <li className={r.proposal ? "done" : ""}>审阅分镜</li>
          <li
            className={
              r.phase === "visuals" || r.phase === "done" ? "done" : ""
            }
          >
            旁白与本地配音
          </li>
          <li className={r.status === "completed" ? "done" : ""}>
            逐页代码与隔离预览
          </li>
        </ol>
        <p>
          已尝试 {attempts.length} / {r.budget.maxCalls} 次 · Token{" "}
          {attempts.every(
            (a) => a.inputTokens !== undefined && a.outputTokens !== undefined,
          )
            ? attempts.reduce((n, a) => n + a.inputTokens! + a.outputTokens!, 0)
            : "部分未知"}{" "}
          · 费用{" "}
          {knownCost
            ? `${attempts.reduce((n, a) => n + a.cost!, 0).toFixed(6)} ${r.provider.currency}`
            : "未知"}
        </p>
        {!ended && r.status !== "running" && (
          <details>
            <summary>调整本次调用授权</summary>
            <p>
              这是整个运行的总次数，失败和不确定请求也计入。每次输入随上下文变化；Token
              限制只控制输出，费用以服务商账单为准。
            </p>
            <div className="director-role-grid">
              <label>
                总调用次数上限
                <input
                  type="number"
                  min={attempts.length}
                  max={30}
                  value={maxCalls}
                  disabled={busy}
                  onChange={(e) => setMaxCalls(Number(e.target.value))}
                />
              </label>
              <label>
                每次输出 Token 上限
                <input
                  type="number"
                  min={256}
                  max={16000}
                  value={tokens}
                  disabled={busy}
                  onChange={(e) => setTokens(Number(e.target.value))}
                />
              </label>
            </div>
            <button
              disabled={busy}
              onClick={() =>
                void action("budget", {
                  budget: { maxCalls, maxOutputTokens: tokens },
                })
              }
            >
              保存本次额度
            </button>
          </details>
        )}
        {unknown && !ended && (
          <label className="check warning">
            <input
              type="checkbox"
              checked={ack}
              onChange={(e) => setAck(e.target.checked)}
            />
            我已核对服务商记录，确认继续可能产生新的付费请求；原请求仍保留结果不明状态
          </label>
        )}
        {!ended && r.status !== "running" && (
          <label>
            给导演的补充要求
            <textarea
              disabled={busy}
              maxLength={3000}
              rows={2}
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              placeholder="例如：用日常生活的比喻解释，减少专业术语"
            />
          </label>
        )}
        <div className="toolbar">
          {r.status === "awaiting_approval" && (
            <button
              disabled={busy || !feedback.trim()}
              onClick={() =>
                void action("revise", {
                  proposalId: r.proposal!.id,
                  message: feedback,
                })
              }
            >
              按要求修改提案
            </button>
          )}
          {!ended &&
            r.status !== "running" &&
            r.status !== "awaiting_approval" && (
              <button
                className="primary"
                disabled={busy || (unknown && !ack)}
                onClick={() =>
                  void action("start", {
                    message: feedback,
                    acknowledgeUncertain: ack,
                  })
                }
              >
                开始 / 继续导演
              </button>
            )}
          {r.status === "running" && (
            <button disabled={busy} onClick={() => void action("pause")}>
              暂停导演
            </button>
          )}
          {!ended && (
            <button disabled={busy} onClick={() => void action("cancel")}>
              取消本次运行
            </button>
          )}
        </div>
        <p className="muted">
          本阶段使用 Windows
          本地配音。已接纳画面用于预览和正式导出；截图完成隔离运行与确定性检查，尚未执行视觉语义质检。
        </p>
      </section>
      {r.proposal && (
        <section className="director-card">
          <h2>分镜提案</h2>
          <p>{r.proposal.summary}</p>
          <ol className="director-proposal">
            {r.proposal.scenes.map((s) => (
              <li key={s.id}>
                <h3>
                  {s.title}{" "}
                  <small>
                    {kindLabels[s.kind]} · 预计 {s.durationHint} 秒
                  </small>
                </h3>
                <p>{s.goal}</p>
                <StoryBeatsSummary beats={s.beats} />
                {s.items.map((i, n) => (
                  <p key={n}>
                    {i.label}：{i.detail}
                    {i.value !== undefined ? ` · ${i.value}（数值待核实）` : ""}
                  </p>
                ))}
                {s.sources.length > 0 && (
                  <p className="muted">
                    来源：
                    {s.sources
                      .map(
                        (ref) =>
                          `${r.materials.find((a) => a.id === ref.assetId)?.name ?? ref.assetId}${ref.page ? ` 第 ${ref.page} 页` : ""}`,
                      )
                      .join("；")}
                  </p>
                )}
              </li>
            ))}
          </ol>
          {r.status === "awaiting_approval" && (
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                void action("approve", { proposalId: r.proposal!.id })
              }
            >
              确认此版本并继续制作
            </button>
          )}
        </section>
      )}
      {frames.length > 0 && (
        <section className="director-card">
          <h2>逐页隔离预览</h2>
          <p className="muted">这些截图对应本次导演运行的检查记录；后续手工修改以工作台当前接纳版本为准。</p>
          <div className="director-frames">
            {frames.map((f) => (
              <figure key={f.id}>
                <img
                  src={`/api/sandbox/runs/${f.runId}/artifacts/${f.id}`}
                  alt={`隔离预览 ${f.time ?? 0} 秒`}
                />
                <figcaption>{f.time ?? 0} 秒 · 未做视觉语义质检</figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}
      <section className="director-card">
        <h2>制作记录</h2>
        <ol className="director-events">
          {events.map((e) => (
            <li key={e.sequence}>
              <time>{new Date(e.createdAt).toLocaleTimeString()}</time>
              <span>{e.message}</span>
            </li>
          ))}
        </ol>
        <details>
          <summary>查看调用记录（{attempts.length}）</summary>
          {attempts.map((a) => (
            <p key={a.id}>
              {a.role === "director" ? "导演" : "画面作者"} · {a.model} ·{" "}
              {a.status} ·{" "}
              {a.elapsedMs === undefined
                ? "耗时未知"
                : `${(a.elapsedMs / 1000).toFixed(1)} 秒`}
              <br />
              请求标识：{a.requestId ?? "服务未返回"} · 尝试 {a.id}
            </p>
          ))}
        </details>
        {r.programs.length > 0 && (
          <details>
            <summary>查看生成代码（仅作为文本展示）</summary>
            {r.programs.map((p) => (
              <div key={p.id}>
                <p>
                  分镜 {p.sceneId} ·{" "}
                  {p.checked ? "隔离检查通过" : "待检查或未通过"}
                </p>
                <pre>{p.source}</pre>
              </div>
            ))}
          </details>
        )}
      </section>
    </div>
  );
}
