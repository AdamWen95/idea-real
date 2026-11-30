import { useEffect, useState } from "react";
import { api } from "./api.js";
import { frameUrl } from "./VisualFrame.js";
import { QualityAttempts } from "./QualityAttempts.js";
import {
  qualityLabels,
  type QualityRun,
  type QualityAttempt,
  type QualityReport,
} from "../../shared/quality.js";
import type { Project } from "../../shared/schema.js";
export function QualityPanel({
  project,
  programId,
  sceneId,
  disabled,
  onRefresh,
}: {
  project: Project;
  programId: string;
  sceneId: string;
  disabled: boolean;
  onRefresh: () => Promise<void>;
}) {
  const [runs, setRuns] = useState<QualityRun[]>([]),
    [selected, setSelected] = useState(""),
    [run, setRun] = useState<QualityRun>(),
    [attempts, setAttempts] = useState<QualityAttempt[]>([]);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [vision, setVision] = useState(false),
    [repair, setRepair] = useState(false),
    [calls, setCalls] = useState(0),
    [tokens, setTokens] = useState(4096),
    [minutes, setMinutes] = useState(20),
    [maxCost, setMaxCost] = useState("");
  const [reportId, setReportId] = useState(""),
    [frameIndex, setFrameIndex] = useState(0),
    [ack, setAck] = useState(false);
  const refresh = async () => {
    const all = await api<QualityRun[]>(`/api/projects/${project.id}/quality`);
    setRuns(all.filter((r) => r.sceneId === sceneId));
    return all;
  };
  useEffect(() => {
    let alive = true;
    setRun(undefined);
    setSelected("");
    setError("");
    void api<QualityRun[]>(`/api/projects/${project.id}/quality`)
      .then((all) => {
        if (alive) {
          const matching = all.filter((r) => r.sceneId === sceneId);
          setRuns(matching);
          setSelected(matching[0]?.id ?? "");
        }
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [project.id, sceneId]);
  useEffect(() => {
    if (!selected) return;
    let alive = true,
      sequence = 0;
    const load = async () => {
      const n = ++sequence;
      const result = await api<{ run: QualityRun; attempts: QualityAttempt[] }>(
        `/api/quality/${selected}`,
      );
      if (alive && n === sequence) {
        setRun(result.run);
        setAttempts(result.attempts);
      }
    };
    void load().catch((e) => {
      if (alive) setError(e.message);
    });
    const events = new EventSource(`/api/quality/${selected}/events`);
    events.onmessage = () => {
      void load().catch((e) => {
        if (alive) setError(e.message);
      });
    };
    return () => {
      alive = false;
      events.close();
    };
  }, [selected]);
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await refresh();
      await onRefresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const create = () =>
    act(async () => {
      const r = await api<QualityRun>(
        `/api/projects/${project.id}/quality`,
        "POST",
        {
          requestId: crypto.randomUUID(),
          revision: project.revision,
          programId,
          vision,
          repair,
          maxRounds: 2,
          budget: {
            maxCalls: calls,
            maxOutputTokens: tokens,
            totalOutputTokens: calls * tokens,
            maxMinutes: minutes,
            maxCost: maxCost ? Number(maxCost) : null,
          },
        },
      );
      setSelected(r.id);
      setReportId("");
      setFrameIndex(0);
      await api(`/api/quality/${r.id}/start`, "POST", { version: r.version });
    });
  const report =
    run?.reports.find((r) => r.id === reportId) ?? run?.reports.at(-1);
  const frame =
    report?.frames[Math.min(frameIndex, (report?.frames.length ?? 1) - 1)];
  const original = run?.reports[0],
    before = original?.frames.reduce(
      (a, b) =>
        Math.abs(b.time - (frame?.time ?? 0)) <
        Math.abs(a.time - (frame?.time ?? 0))
          ? b
          : a,
      original.frames[0],
    );
  const severity = {
    error: "确定性错误",
    judgment: "判断 / 待核实",
    suggestion: "建议",
    uncertain: "不确定",
  };
  return (
    <section className="quality-panel">
      <div className="panel-title">
        <span>自动质检与修复</span>
        <small>当前页</small>
      </div>
      <p className="muted hint">
        检查代码、布局和语音时序。截图评审会发送本页截图、讲解文字与引用资料；自动修复最多两轮，只生成新草稿，需在画面版本中接纳。
      </p>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="toolbar">
        <label>
          <input
            type="checkbox"
            checked={vision}
            onChange={(e) => setVision(e.target.checked)}
          />
          截图评审
        </label>
        <label>
          <input
            type="checkbox"
            checked={repair}
            onChange={(e) => setRepair(e.target.checked)}
          />
          允许自动修复
        </label>
      </div>
      {(vision || repair) && (
        <div className="quality-budget">
          <label>
            本任务最多调用
            <input
              aria-label="质检调用上限"
              type="number"
              min={0}
              max={20}
              value={calls}
              onChange={(e) => setCalls(Number(e.target.value))}
            />
          </label>
          <label>
            每次输出 Token 上限
            <input
              type="number"
              min={256}
              max={16000}
              value={tokens}
              onChange={(e) => setTokens(Number(e.target.value))}
            />
          </label>
          <label>
            运行时限（分钟）
            <input
              type="number"
              min={1}
              max={60}
              value={minutes}
              onChange={(e) => setMinutes(Number(e.target.value))}
            />
          </label>
          <label>
            金额上限（可选，沿用服务币种）
            <input
              type="number"
              min={0}
              step="0.01"
              value={maxCost}
              onChange={(e) => setMaxCost(e.target.value)}
            />
          </label>
          <p className="muted hint">
            启动即授权本任务的评审、修复和复检，共最多 {calls} 次、总输出授权{" "}
            {calls * tokens}{" "}
            Token。失败和结果不明计入；未配置价格时费用未知，不能使用金额上限。
          </p>
        </div>
      )}
      <button
        disabled={
          disabled ||
          busy ||
          run?.status === "running" ||
          ((vision || repair) && calls === 0)
        }
        onClick={() => void create()}
      >
        开始本页质检
      </button>
      {runs.length > 0 && (
        <label>
          质检记录
          <select
            aria-label="质检记录"
            value={selected}
            onChange={(e) => {
              setSelected(e.target.value);
              setReportId("");
              setFrameIndex(0);
            }}
          >
            {runs.map((r) => (
              <option key={r.id} value={r.id}>
                {new Date(r.createdAt).toLocaleString()} ·{" "}
                {r.programId === programId ? "当前画面" : "历史画面"}
              </option>
            ))}
          </select>
        </label>
      )}
      {run && (
        <>
          <p role="status">
            {qualityLabels[run.status]} · {run.message}
          </p>
          <p className="muted hint">
            修复 {run.rounds}/{run.maxRounds} 轮 · 调用 {attempts.length}/
            {run.budget.maxCalls} · 输出{" "}
            {attempts.reduce((n, a) => n + (a.outputTokens ?? 0), 0)} Token ·
            耗时{" "}
            {(
              attempts.reduce((n, a) => n + (a.elapsedMs ?? 0), 0) / 1000
            ).toFixed(1)}{" "}
            秒 · 费用{" "}
            {attempts.length && attempts.every((a) => a.cost !== null)
              ? attempts.reduce((n, a) => n + a.cost!, 0).toFixed(4)
              : "未知"}
          </p>
          <QualityAttempts attempts={attempts} />
          {run.currentProgramId !== programId && (
            <p className="notice">
              报告属于另一画面版本。修复生成的草稿可在上方“画面版本”中查看并接纳。
            </p>
          )}
          {run.status === "uncertain" && (
            <label>
              <input
                type="checkbox"
                checked={ack}
                onChange={(e) => setAck(e.target.checked)}
              />
              我已核对服务记录，确认可继续后续请求
            </label>
          )}
          <div className="toolbar">
            {["ready", "paused", "uncertain"].includes(run.status) && (
              <button
                disabled={
                  disabled || busy || (run.status === "uncertain" && !ack)
                }
                onClick={() =>
                  void act(async () => {
                    await api(`/api/quality/${run.id}/start`, "POST", {
                      version: run.version,
                      acknowledgeUncertain: ack,
                    });
                  })
                }
              >
                继续原任务
              </button>
            )}
            {["ready", "running", "paused", "uncertain"].includes(
              run.status,
            ) && (
              <button
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    await api(`/api/quality/${run.id}/cancel`, "POST", {});
                  })
                }
              >
                取消质检
              </button>
            )}
            <button onClick={() => void act(onRefresh)} disabled={busy}>
              刷新画面版本
            </button>
          </div>
          {report && (
            <>
              <label>
                检查轮次
                <select
                  value={report.id}
                  onChange={(e) => {
                    setReportId(e.target.value);
                    setFrameIndex(0);
                  }}
                >
                  {run.reports.map((r, i) => (
                    <option key={r.id} value={r.id}>
                      {i === 0 ? "修复前" : `修复后 ${i}`} · {r.issues.length}{" "}
                      项发现
                    </option>
                  ))}
                </select>
              </label>
              <p className="notice">
                {report.vision === "completed"
                  ? "已完成截图评审（仅代表所提供采样帧）"
                  : "仅完成代码 / 布局 / 时间检查；视觉质检未完成。"}
              </p>
              {report.visionSummary && <p>{report.visionSummary}</p>}
              <p className="muted hint">
                采样 {report.frames.length} 帧，另有 {report.omitted}{" "}
                个关键点未采样；不等于逐帧无误证明。
              </p>
              {frame && (
                <>
                  <label>
                    定位时间
                    <select
                      aria-label="质检时间点"
                      value={frameIndex}
                      onChange={(e) => setFrameIndex(Number(e.target.value))}
                    >
                      {report.frames.map((f, i) => (
                        <option key={i} value={i}>
                          {f.time.toFixed(3)} 秒
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="quality-compare">
                    {before && report !== original && (
                      <figure>
                        <img
                          src={frameUrl(before.runId, before.artifactId)}
                          alt="修复前"
                        />
                        <figcaption>
                          修复前 · {before.time.toFixed(3)}s
                        </figcaption>
                      </figure>
                    )}
                    <figure>
                      <img
                        src={frameUrl(frame.runId, frame.artifactId)}
                        alt="当前检查画面"
                      />
                      <figcaption>
                        当前报告 · {frame.time.toFixed(3)}s
                      </figcaption>
                    </figure>
                  </div>
                </>
              )}
              <ul className="quality-issues">
                {report.issues.map((i, index) => (
                  <li key={index}>
                    <button
                      onClick={() => {
                        if (i.time !== undefined && report.frames.length)
                          setFrameIndex(
                            report.frames.reduce(
                              (best, f, j) =>
                                Math.abs(f.time - i.time!) <
                                Math.abs(report.frames[best].time - i.time!)
                                  ? j
                                  : best,
                              0,
                            ),
                          );
                      }}
                    >
                      {severity[i.severity]} ·{" "}
                      {i.time !== undefined ? `${i.time.toFixed(3)}s · ` : ""}
                      {i.target ??
                        (i.element !== undefined ? `元素 ${i.element}` : "")}
                      {i.line ? ` · 第 ${i.line} 行` : ""}
                    </button>
                    <p>{i.message}</p>
                  </li>
                ))}
              </ul>
              {!report.issues.length && <p>当前检查范围内未发现问题。</p>}
            </>
          )}
        </>
      )}
    </section>
  );
}
