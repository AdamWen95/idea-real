import { useEffect, useRef, useState } from "react";
import { api } from "./api.js";
import type { Asset, Project } from "../../shared/schema.js";
import type { DirectorDetail, DirectorRun } from "../../shared/director.js";
import { DirectorBrief } from "./DirectorBrief.js";
import { DirectorRunView } from "./DirectorRunView.js";
export function DirectorWorkbench({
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
    [runs, setRuns] = useState<DirectorRun[]>([]),
    [runId, setRunId] = useState(""),
    [detail, setDetail] = useState<DirectorDetail>();
  const [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [connection, setConnection] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const gate = useRef(false),
    generation = useRef(0),
    selectedRef = useRef(selected),
    runRef = useRef(runId);
  selectedRef.current = selected;
  runRef.current = runId;
  const reload = async (id: string) => {
    const ticket = ++generation.current;
    const d = await api<DirectorDetail>(`/api/director/runs/${id}`);
    if (runRef.current === id && generation.current === ticket)
      setDetail((old) =>
        old?.run.id === id && old.run.version > d.run.version ? old : d,
      );
  };
  const refreshProjects = async () => {
    const list = await api<Project[]>("/api/projects");
    setProjects(list);
    setSelected((current) => current || list[0]?.id || "");
  };
  useEffect(() => {
    void refreshProjects()
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => {
    let gone = false;
    setProject(undefined);
    setDetail(undefined);
    setRunId("");
    setError("");
    if (!selected) return;
    setLoading(true);
    void Promise.all([
      api<{ project: Project; assets: Asset[] }>(`/api/projects/${selected}`),
      api<DirectorRun[]>(`/api/projects/${selected}/director`),
    ])
      .then(([p, rs]) => {
        if (gone) return;
        setProject(p.project);
        setAssets(p.assets);
        setRuns(rs);
        setRunId(rs[0]?.id ?? "");
      })
      .catch((e) => {
        if (!gone) setError(e.message);
      })
      .finally(() => {
        if (!gone) setLoading(false);
      });
    return () => {
      gone = true;
    };
  }, [selected, refreshKey]);
  useEffect(() => {
    if (!runId) return;
    setDetail(undefined);
    setConnection("");
    const refresh = () =>
      void reload(runId).catch((e) => {
        if (runRef.current === runId) setError(e.message);
      });
    refresh();
    const source = new EventSource(`/api/director/runs/${runId}/events`);
    source.onmessage = refresh;
    source.onopen = () => setConnection("");
    source.onerror = () =>
      setConnection("进度连接中断，正在重连。已保存的调用不会自动重发。");
    return () => source.close();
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
  const action = async (name: string, body: Record<string, unknown> = {}) => {
    if (!detail) return;
    await perform(async () => {
      try {
        const updated = await api<DirectorRun>(
          `/api/director/runs/${detail.run.id}/${name}`,
          "POST",
          { version: detail.run.version, ...body },
        );
        if (["approve", "revise"].includes(name))
          await api(`/api/director/runs/${updated.id}/start`, "POST", {
            version: updated.version,
          });
      } finally {
        await reload(detail.run.id);
      }
    });
  };
  return (
    <main className="director-page">
      <div className="eyebrow">AI DIRECTOR</div>
      <h1>和导演一起，把想法讲成画面</h1>
      <p className="lead">
        先审阅分镜，再自动安排旁白、Windows 配音与隔离绘图。每次调用都有记录。
      </p>
      <div className="director-picker">
        <label>
          选择项目
          <select
            disabled={busy || loading}
            value={selected}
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
            打开手工工作台
          </button>
        )}
        <button disabled={busy} onClick={() => void perform(refreshProjects)}>
          刷新项目列表
        </button>
      </div>
      {error && (
        <div role="alert" className="error-box">
          {error}
          <button
            onClick={() =>
              void perform(async () => {
                if (runId) await reload(runId);
                else {
                  await refreshProjects();
                  setRefreshKey((key) => key + 1);
                }
              })
            }
          >
            重新读取
          </button>
        </div>
      )}
      {connection && (
        <p role="status" className="notice">
          {connection}
        </p>
      )}
      {loading ? (
        <p>正在读取项目…</p>
      ) : !projects.length ? (
        <section className="director-card">
          <h2>先创建一个项目</h2>
          <p>在“我的项目”中新建视频，然后回到这里保存创作简报。</p>
        </section>
      ) : (
        project && (
          <>
            {runs.length > 0 && (
              <label>
                已保存的导演运行
                <select
                  disabled={busy}
                  value={runId}
                  onChange={(e) => setRunId(e.target.value)}
                >
                  <option value="">新建创作简报</option>
                  {runs.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.brief.conclusion.slice(0, 40)} ·{" "}
                      {new Date(r.createdAt).toLocaleString()}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {runId ? (
              detail ? (
                <DirectorRunView
                  key={detail.run.id}
                  detail={detail}
                  busy={busy}
                  onAction={action}
                />
              ) : (
                <p>正在读取导演运行…</p>
              )
            ) : (
              <DirectorBrief
                key={project.id}
                project={project}
                assets={assets}
                busy={busy}
                onCreate={(input) =>
                  perform(async () => {
                    const id = project.id;
                    const fresh = await api<{ project: Project }>(
                      `/api/projects/${id}`,
                    );
                    if (fresh.project.revision !== project.revision) {
                      setProject(fresh.project);
                      throw Error("项目版本刚刚更新，请核对简报后再次保存。");
                    }
                    const r = await api<DirectorRun>(
                      `/api/projects/${id}/director`,
                      "POST",
                      input,
                    );
                    if (selectedRef.current === id) {
                      setRuns((current) => [
                        r,
                        ...current.filter((x) => x.id !== r.id),
                      ]);
                      setRunId(r.id);
                    }
                  })
                }
              />
            )}
          </>
        )
      )}
    </main>
  );
}
