import { useEffect, useRef, useState } from "react";
import { api } from "./api.js";
import { sandboxFixtures } from "../../shared/sandbox-fixtures.js";
import type {
  SandboxInput,
  WorkflowRun,
  RunArtifact,
  RunStep,
} from "../../shared/sandbox.js";
type Detail = { run: WorkflowRun; steps: RunStep[]; artifacts: RunArtifact[] };
const labels: Record<WorkflowRun["status"], string> = {
  queued: "等待执行",
  running: "隔离绘图中",
  completed: "预览完成",
  failed: "执行失败",
  cancelled: "已取消",
  interrupted: "上次运行中断",
  stale: "项目版本已变化",
};
export function SandboxWorkbench() {
  const [input, setInput] = useState<SandboxInput>(
    structuredClone(sandboxFixtures[0].input),
  );
  const [times, setTimes] = useState("0, 1, 2, 4"),
    [data, setData] = useState(JSON.stringify(input.data, null, 2));
  const [status, setStatus] = useState<{
    available: boolean;
    message?: string;
    imageId?: string;
  }>();
  const [runs, setRuns] = useState<WorkflowRun[]>([]),
    [detail, setDetail] = useState<Detail>(),
    [frame, setFrame] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const selected = useRef("");
  const [runId, setRunId] = useState("");
  const [pollVersion, setPollVersion] = useState(0);
  const refresh = async () => {
    const [s, r] = await Promise.all([
      api<NonNullable<typeof status>>("/api/sandbox/status"),
      api<WorkflowRun[]>("/api/sandbox/runs"),
    ]);
    setStatus(s);
    setRuns(r);
    setPollVersion((v) => v + 1);
  };
  useEffect(() => {
    void refresh().catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!runId) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;
    selected.current = runId;
    const poll = async () => {
      try {
        const d = await api<Detail>(`/api/sandbox/runs/${runId}`);
        if (!alive || selected.current !== runId) return;
        failures = 0;
        setError((e) => (e.startsWith("进度同步") ? "" : e));
        setDetail(d);
        setRuns((r) =>
          [d.run, ...r.filter((x) => x.id !== d.run.id)].sort((a, b) =>
            b.createdAt.localeCompare(a.createdAt),
          ),
        );
        if (["queued", "running"].includes(d.run.status))
          timer = setTimeout(poll, 750);
      } catch (e) {
        if (alive) {
          failures++;
          setError(
            `进度同步暂时失败：${(e as Error).message}${failures <= 4 ? "，正在重连。" : "。请点击“重试状态同步”。"}`,
          );
          if (failures <= 4)
            timer = setTimeout(poll, Math.min(8000, 500 * 2 ** failures));
        }
      }
    };
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [runId, pollVersion]);
  const choose = (id: string) => {
    const f = sandboxFixtures.find((f) => f.id === id)!;
    setInput(structuredClone(f.input));
    setTimes(f.input.times.join(", "));
    setData(JSON.stringify(f.input.data, null, 2));
  };
  const start = async () => {
    setBusy(true);
    setError("");
    try {
      const parsed = JSON.parse(data);
      const samples = times.split(",").map((t) => Number(t.trim()));
      const run = await api<WorkflowRun>("/api/sandbox/runs", "POST", {
        ...input,
        data: parsed,
        times: samples,
      });
      setRunId(run.id);
      setFrame(0);
      setDetail({ run, steps: [], artifacts: [] });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    if (!detail) return;
    setBusy(true);
    try {
      await api(`/api/sandbox/runs/${detail.run.id}/cancel`, "POST", {});
      setPollVersion((v) => v + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const frames = detail?.artifacts.filter((a) => a.kind === "frame") ?? [];
  const active = detail && ["queued", "running"].includes(detail.run.status);
  return (
    <main className="sandbox-page">
      <div className="eyebrow">ISOLATED DRAWING LAB · PHASE 01</div>
      <h1>隔离绘图实验室</h1>
      <p className="lead">
        用代码验证新的画面引擎。代码只在隔离容器里运行，工作台显示校验后的图片。
      </p>
      <div className="notice">
        阶段一使用手写测试样例，不是 AI
        生成，不调用模型。这里的“通过”仅表示执行及帧一致性检查通过，不代表视觉内容已经质检。
      </div>
      <div className="sandbox-status">
        <span className={status?.available ? "success-text" : "muted"}>
          {!status
            ? "正在检查运行环境…"
            : status.available
              ? "隔离运行时可用"
              : status.message}
        </span>
        <button
          onClick={() => void refresh().catch((e) => setError(e.message))}
        >
          刷新环境状态
        </button>
        {runId && (
          <button onClick={() => setPollVersion((v) => v + 1)}>
            重试状态同步
          </button>
        )}
        <small>单容器 · 2 vCPU · 4 GiB · 90 秒上限 · 无网络 / 无宿主挂载</small>
      </div>
      {error && (
        <p role="alert" className="error-box">
          {error}
        </p>
      )}
      <div className="sandbox-grid">
        <section className="sandbox-input">
          <label>
            基准样例
            <select
              value={input.fixtureId ?? "structure"}
              onChange={(e) => choose(e.target.value)}
            >
              {sandboxFixtures.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.title}
                </option>
              ))}
            </select>
          </label>
          <p className="muted hint">
            {sandboxFixtures.find((f) => f.id === input.fixtureId)?.description}
          </p>
          <label>
            页面代码
            <textarea
              aria-label="隔离页面代码"
              className="code-input"
              spellCheck={false}
              rows={17}
              maxLength={64000}
              value={input.source}
              onChange={(e) => setInput({ ...input, source: e.target.value })}
            />
          </label>
          <div className="two-cols">
            <label>
              采样时间（秒，逗号分隔）
              <input
                aria-label="采样时间"
                value={times}
                onChange={(e) => setTimes(e.target.value)}
              />
            </label>
            <label>
              固定随机种子
              <input
                type="number"
                min="0"
                max="4294967295"
                value={input.seed}
                onChange={(e) =>
                  setInput({ ...input, seed: Number(e.target.value) })
                }
              />
            </label>
          </div>
          <label>
            样例数据（JSON）
            <textarea
              aria-label="样例数据"
              rows={4}
              value={data}
              onChange={(e) => setData(e.target.value)}
            />
          </label>
          <div className="sandbox-actions">
            <button
              className="primary"
              disabled={busy || !!active || !status?.available}
              onClick={() => void start()}
            >
              运行隔离预览
            </button>
            {active && (
              <button disabled={busy} onClick={() => void cancel()}>
                取消预览
              </button>
            )}
          </div>
          <details className="sdk-help">
            <summary>最小绘图 API</summary>
            <p>
              导出 <code>render(draw, time, data)</code> 函数。坐标使用
              1920×1080，当前采样输出 960×540。
            </p>
            <p>
              <code>draw.text / rect / circle / line / clear</code> 绘制画面；
              <code>draw.progress</code> 计算动画进度；<code>draw.random</code>{" "}
              提供固定种子随机数。
            </p>
            <p>每次渲染都从空画布开始。不要依赖上一次播放状态或外部资源。</p>
          </details>
        </section>
        <section className="sandbox-output">
          <div className="panel-title">
            <span>帧预览</span>
            <span className="tag">
              {detail ? labels[detail.run.status] : "等待运行"}
            </span>
          </div>
          {frames.length ? (
            <>
              <img
                className="sandbox-frame"
                alt={`隔离预览 ${frames[frame]?.time ?? frames[0].time} 秒`}
                src={`/api/sandbox/runs/${detail!.run.id}/artifacts/${(frames[frame] ?? frames[0]).id}`}
              />
              <div className="sandbox-frame-tabs">
                {frames.map((f, i) => (
                  <button
                    key={f.id}
                    className={i === frame ? "active" : ""}
                    onClick={() => setFrame(i)}
                  >
                    {f.time}s
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="sandbox-placeholder">
              选择左侧样例并运行，检查不同时间点的画面。
            </div>
          )}
          {detail && (
            <>
              <p role="status">{detail.run.message}</p>
              {active && <progress value={detail.run.progress} max={100} />}
              <div className="sandbox-meta">
                <small>输入摘要 {detail.run.inputHash.slice(0, 16)}</small>
                <small>运行时 {detail.run.runtimeId.slice(0, 23)}</small>
              </div>
              {detail.steps.map((s) => (
                <div className="sandbox-step" key={s.sequence}>
                  <span>
                    {s.sequence} · {s.name}
                  </span>
                  <p>{s.message}</p>
                </div>
              ))}
              {detail.artifacts
                .filter((a) => a.kind === "report")
                .map((a) => (
                  <a
                    key={a.id}
                    href={`/api/sandbox/runs/${detail.run.id}/artifacts/${a.id}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    查看隔离与帧校验报告 ↗
                  </a>
                ))}
            </>
          )}
          <div className="panel-title separated">运行记录</div>
          <div className="sandbox-history">
            {runs.length === 0 ? (
              <p className="muted">暂无隔离运行记录。</p>
            ) : (
              runs.map((r) => (
                <button
                  key={r.id}
                  className={r.id === runId ? "selected" : ""}
                  onClick={() => {
                    setRunId(r.id);
                    setPollVersion((v) => v + 1);
                    setFrame(0);
                  }}
                >
                  <b>{labels[r.status]}</b>
                  <span>
                    {new Date(r.createdAt).toLocaleTimeString("zh-CN")} ·{" "}
                    {r.input.times.length} 帧
                  </span>
                </button>
              ))
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
