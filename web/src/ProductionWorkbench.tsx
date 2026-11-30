import { useEffect, useRef, useState } from "react";
import { api } from "./api.js";
import type { Project, Asset } from "../../shared/schema.js";
import type { ProductionRun } from "../../shared/production.js";
import { ProductionForm } from "./ProductionForm.js";
import { IdeaStart } from "./IdeaStart.js";
import {
  ProductionRunView,
  type ProductionDetail,
} from "./ProductionRunView.js";
export function ProductionWorkbench({
  initialProjectId,
  onOpen,
}: {
  initialProjectId?: string;
  onOpen: (id: string) => void;
}) {
  const [projects, setProjects] = useState<Project[]>([]),
    [selected, setSelected] = useState(initialProjectId ?? ""),
    [project, setProject] = useState<Project>(),
    [assets, setAssets] = useState<Asset[]>([]),
    [runs, setRuns] = useState<ProductionRun[]>([]),
    [runId, setRunId] = useState(""),
    [detail, setDetail] = useState<ProductionDetail>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [fresh, setFresh] = useState(false),
    [resource, setResource] = useState<{
      passed: boolean;
      maxParallel: number;
      serialMs?: number;
      parallelMs?: number;
    }>(),
    [connection, setConnection] = useState("");
  const gate = useRef(false),
    generation = useRef(0);
  useEffect(() => {
    void api<Project[]>("/api/projects")
      .then((p) => {
        setProjects(p);
        setSelected((id) => id || p[0]?.id || "");
      })
      .catch((e) => setError(e.message));
    void api<typeof resource>("/api/production/resources")
      .then(setResource)
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    let live = true;
    setProject(undefined);
    setRuns([]);
    setAssets([]);
    setDetail(undefined);
    setRunId("");
    setFresh(false);
    if (selected)
      void Promise.all([
        api<{ project: Project; assets: Asset[] }>(`/api/projects/${selected}`),
        api<ProductionRun[]>(`/api/projects/${selected}/production`),
      ])
        .then(([p, rs]) => {
          if (live) {
            setProject(p.project);
            setAssets(p.assets);
            setRuns(rs);
            setRunId(rs[0]?.id ?? "");
          }
        })
        .catch((e) => {
          if (live) setError(e.message);
        });
    return () => {
      live = false;
    };
  }, [selected]);
  useEffect(() => {
    if (!runId) return;
    let live = true;
    const load = async () => {
      const n = ++generation.current,
        d = await api<ProductionDetail>(`/api/production/${runId}`);
      if (live && n === generation.current)
        setDetail((old) =>
          old?.run.id === d.run.id && old.run.version > d.run.version ? old : d,
        );
    };
    void load().catch((e) => {
      if (live) setError(e.message);
    });
    const events = new EventSource(`/api/production/${runId}/events`);
    events.onmessage = () =>
      void load().catch((e) => {
        if (live) setError(e.message);
      });
    events.onopen = () => setConnection("");
    events.onerror = () =>
      setConnection("进度连接中断，正在重连；不会重发模型请求。");
    const timer = setInterval(() => void load().catch(() => {}), 5000);
    return () => {
      live = false;
      events.close();
      clearInterval(timer);
    };
  }, [runId]);
  const perform = async (fn: () => Promise<void>) => {
    if (gate.current) return;
    gate.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      gate.current = false;
      setBusy(false);
    }
  };
  const action = async (name: string, body: unknown = {}) =>
    perform(async () => {
      let r = await api<ProductionRun>(
        `/api/production/${runId}/${name}`,
        "POST",
        body,
      );
      if (name === "approve" || name === "recheck")
        r = await api(`/api/production/${runId}/start`, "POST", {
          version: r.version,
        });
      setDetail(await api(`/api/production/${runId}`));
    });
  return (
    <main className="director-page">
      <div className="eyebrow">FULL FILM WORKFLOW</div>
      <h1>AI 导演：从想法到成片</h1>
      <p className="lead">
        输入想法并授权预算 → 确认分镜 → 自动制作整片 → 观看后导出。
      </p>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      {connection && <p className="notice">{connection}</p>}
      <IdeaStart
        onCreated={(p) => {
          setProjects((ps) => [p, ...ps.filter((x) => x.id !== p.id)]);
          setSelected(p.id);
          setError("");
        }}
      />
      <div className="director-picker">
        <label>
          选择项目
          <select
            aria-label="选择项目"
            value={selected}
            disabled={busy}
            onChange={(e) => setSelected(e.target.value)}
          >
            <option value="">请选择项目</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        </label>
        {selected && (
          <button disabled={busy} onClick={() => onOpen(selected)}>
            打开工作台 / 修改某句
          </button>
        )}
      </div>
      <details className="director-card">
        <summary>
          本机制作资源：最多 {resource?.maxParallel ?? 1} 页并行
        </summary>
        <p>
          两页并行需先通过本机基准；正式编码仍逐页执行。检测仅使用本地隔离绘图，不调用模型。
        </p>
        <button
          disabled={busy}
          onClick={() =>
            void perform(async () =>
              setResource(await api("/api/production/resources", "POST", {})),
            )
          }
        >
          检测并行能力
        </button>
        {resource?.serialMs && (
          <p>
            串行 {resource.serialMs} ms / 并行 {resource.parallelMs} ms ·{" "}
            {resource.passed ? "允许两页" : "继续串行"}
          </p>
        )}
      </details>
      {runs.length > 0 && (
        <label>
          整片任务
          <select
            aria-label="整片任务"
            value={runId}
            disabled={busy}
            onChange={(e) => {
              setRunId(e.target.value);
              setFresh(false);
            }}
          >
            {runs.map((r) => (
              <option key={r.id} value={r.id}>
                {new Date(r.createdAt).toLocaleString()} ·{" "}
                {r.fromApproved ? "继续 / 局部重做" : "新创作"}
              </option>
            ))}
          </select>
        </label>
      )}
      {project && (
        <button
          disabled={busy || detail?.run.status === "running"}
          onClick={() =>
            void perform(async () => {
              if (!fresh) {
                const latest = await api<{ project: Project; assets: Asset[] }>(
                  `/api/projects/${selected}`,
                );
                setProject(latest.project);
                setAssets(latest.assets);
              }
              setFresh(!fresh);
            })
          }
        >
          {fresh ? "收起新任务" : "新建整片 / 局部重做"}
        </button>
      )}
      {project && (!runId || fresh) && (
        <ProductionForm
          key={project.id + String(fresh)}
          project={project}
          assets={assets}
          busy={busy}
          onCreate={(value) =>
            perform(async () => {
              const r = await api<ProductionRun>(
                `/api/projects/${project.id}/production`,
                "POST",
                value,
              );
              setRuns(await api(`/api/projects/${project.id}/production`));
              setRunId(r.id);
              setFresh(false);
              setDetail(await api(`/api/production/${r.id}`));
              await api(`/api/production/${r.id}/start`, "POST", {
                version: r.version,
              });
            })
          }
        />
      )}
      {detail && !fresh && (
        <ProductionRunView
          key={detail.run.id}
          detail={detail}
          busy={busy}
          action={action}
        />
      )}
    </main>
  );
}
