import { SceneActions } from "./SceneActions.js";
import { Sidebar } from "./Sidebar.js";
import { mergeJob } from "../../shared/job-state.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, bootstrap } from "./api.js";
import {
  type Project,
  type Asset,
  type Job,
  type JobKind,
  type CallRecord,
} from "../../shared/schema.js";
import { Home } from "./Home.js";
import { Materials } from "./Materials.js";
import { Player } from "./Player.js";
import { Editor } from "./Editor.js";
import { Settings } from "./Settings.js";
import { SandboxWorkbench } from "./SandboxWorkbench.js";
import { DirectorWorkbench } from "./DirectorWorkbench.js";
import { JobPanel } from "./JobPanel.js";
import type { VisualProject } from "../../shared/visuals.js";
import { StudioHeading } from "./StudioHeading.js";
import { ProductionWorkbench } from './ProductionWorkbench.js';
type Detail = {
  project: Project;
  assets: Asset[];
  jobs: Job[];
  calls: CallRecord[];
  visual: VisualProject;
};
export function App() {
  const [view, setView] = useState<
    "projects" | "studio" | "settings" | "sandbox" | "director" | "production"
  >("projects");
  const [projects, setProjects] = useState<Project[]>([]);
  const [detail, setDetail] = useState<Detail>();
  const [project, setProject] = useState<Project>();
  const [selected, setSelected] = useState(0),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [dirty, setDirty] = useState(false),
    [captions, setCaptions] = useState(true);
  const [cueDirty, setCueDirty] = useState(false);
  const [voices, setVoices] = useState<{ name: string; culture: string }[]>([]);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty || cueDirty;
  const selection = useRef("");
  const editVersion = useRef(0);
  const markCueDirty = useCallback((value: boolean) => {
    if (value) editVersion.current++;
    setCueDirty(value);
  }, []);
  const loadSequence = useRef(0);
  const [jobStarting, setJobStarting] = useState(false);
  const list = async () => setProjects(await api("/api/projects"));
  const refreshVisual = async () => {
    const id = selection.current;
    const visual = await api<VisualProject>(`/api/projects/${id}/visuals`);
    if (selection.current === id)
      setDetail((d) => (d?.project.id === id ? { ...d, visual } : d));
  };
  const perform = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void bootstrap()
      .then(() =>
        Promise.all([
          list(),
          api<typeof voices>("/api/voices")
            .then(setVoices)
            .catch(() =>
              setNotice(
                "未能读取本地音色。请检查 Windows 语音和 PowerShell 运行环境，或选择已配置的云端配音。",
              ),
            ),
        ]),
      )
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current) e.preventDefault();
    };
    addEventListener("beforeunload", handler);
    return () => removeEventListener("beforeunload", handler);
  }, []);
  const load = async (id: string) => {
    selection.current = id;
    const version = editVersion.current;
    const requestSequence = ++loadSequence.current;
    const result = await api<Detail>(`/api/projects/${id}`);
    if (selection.current !== id || requestSequence !== loadSequence.current)
      return;
    if (editVersion.current !== version) {
      setNotice("加载期间有新的编辑，已保留你的草稿。");
      return;
    }
    setDetail(result);
    setProject(result.project);
    setDirty(false);
    setSelected((n) => Math.min(n, result.project.scenes.length - 1));
  };
  useEffect(() => {
    if (!project?.id || view !== "studio") return;
    const id = project.id;
    const events = new EventSource(`/api/projects/${id}/events`);
    const seen = new Set(
      (detail?.jobs ?? [])
        .filter((j) => !["queued", "running"].includes(j.status))
        .map((j) => j.id),
    );
    events.onmessage = (event) => {
      const job = JSON.parse(event.data) as Job;
      setDetail((d) =>
        d?.project.id === id
          ? {
              ...d,
              jobs: mergeJob(d.jobs, job),
            }
          : d,
      );
      if (
        [
          "completed",
          "failed",
          "cancelled",
          "interrupted",
          "uncertain",
          "stale",
        ].includes(job.status) &&
        !seen.has(job.id)
      ) {
        seen.add(job.id);
        if (dirtyRef.current)
          setNotice("任务已结束。当前有未保存修改，请保存后重新加载项目。");
        else void load(id).catch((e) => setError(e.message));
      }
    };
    events.onerror = () =>
      setNotice("进度连接中断，正在自动重连；任务仍会保存在本机。");
    events.onopen = () =>
      setNotice((n) => (n.startsWith("进度连接中断") ? "" : n));
    return () => {
      events.close();
    };
  }, [project?.id, view]);
  const leave = (next: typeof view) => {
    if (
      (dirty || cueDirty) &&
      !confirm("存在未保存修改。确定离开并放弃这些修改吗？")
    )
      return;
    selection.current = "";
    setDirty(false);
    setView(next);
    setCueDirty(false);
    setError("");
    setNotice("");
    if (next === "projects") void list();
  };
  const open = async (id: string) => {
    setSelected(0);
    await load(id);
    setView("studio");
    setNotice("");
  };
  const create = async (example: boolean) => {
    const p = await api<Project>(
      "/api/projects",
      "POST",
      example ? { example: true } : { title: "我的新知识视频" },
    );
    await list();
    await open(p.id);
  };
  const update = (p: Project) => {
    editVersion.current++;
    setProject(p);
    setDirty(true);
  };
  const acceptSaved = (saved: Project, version: number) => {
    if (selection.current !== saved.id)
      throw Error("原项目已保存，当前页面已切换。");
    if (editVersion.current !== version) {
      setProject((current) =>
        current?.id === saved.id
          ? {
              ...current,
              revision: saved.revision,
              updatedAt: saved.updatedAt,
              approved: false,
            }
          : current,
      );
      setDirty(true);
      throw Error("此前修改已保存；请求期间的新编辑已保留，请再次保存。");
    }
    setProject(saved);
    setDirty(false);
  };
  const save = async () => {
    if (!project) throw Error("项目不存在");
    if (!dirty) return project;
    const version = editVersion.current;
    const { title, idea, theme, scenes, speech, revision } = project;
    const saved = await api<Project>(`/api/projects/${project.id}`, "PUT", {
      title,
      idea,
      theme,
      scenes,
      speech,
      revision,
    });
    acceptSaved(saved, version);
    return saved;
  };
  const approve = async () => {
    const p = await save();
    const version = editVersion.current;
    const approved = await api<Project>(
      `/api/projects/${p.id}/approve`,
      "POST",
      { revision: p.revision },
    );
    acceptSaved(approved, version);
    setNotice("分镜已确认，可以编写旁白或制作配音。");
  };
  const start = async (
    kind: JobKind,
    payload: Record<string, unknown> = {},
  ) => {
    setJobStarting(true);
    try {
      const p = await save();
      const j = await api<Job>(`/api/projects/${p.id}/jobs`, "POST", {
        revision: p.revision,
        kind,
        ...payload,
      });
      setDetail((d) =>
        d?.project.id === p.id ? { ...d, jobs: mergeJob(d.jobs, j) } : d,
      );
      setNotice("任务已开始，进度会显示在下方。");
    } finally {
      setJobStarting(false);
    }
  };
  const active =
    detail?.jobs.some((j) => ["queued", "running"].includes(j.status)) ?? false;
  const editingLocked = active || jobStarting;
  const retry = (j: Job) => {
    if (
      ["uncertain", "interrupted"].includes(j.status) &&
      !confirm(
        "上次请求可能已在服务商执行。请先核对服务记录；确认继续将发起新的请求。",
      )
    )
      return;
    void perform(() => start(j.kind, j.payload));
  };

  return (
    <div className={`app ${view === "studio" ? "studio-app" : ""}`}>
      <Sidebar view={view} onNavigate={leave} />
      <div className="app-content">
        <header className="topbar">
          <div className="breadcrumb">
            工作空间 <span>/</span>{" "}
            {view === "projects"
              ? "我的项目"
              : view === "settings"
                ? "服务设置"
                : view === "sandbox"
                  ? "隔离绘图"
                  : view === "director"
                    ? "AI 导演"
                    : view==='production'?'整片制作':project?.title}
          </div>
          <span className="local-tag">LOCAL FIRST</span>
        </header>
        {error && (
          <div role="alert" className="error-banner">
            <span>{error}</span>
            <button onClick={() => setError("")}>关闭</button>
          </div>
        )}
        {notice && (
          <div role="status" className="notice-banner">
            <span>{notice}</span>
            <button onClick={() => setNotice("")}>×</button>
          </div>
        )}
        {view==='production'?<ProductionWorkbench initialProjectId={project?.id} onOpen={id=>void perform(()=>open(id))}/>:view === "director" ? (
          <DirectorWorkbench
            initialProjectId={project?.id}
            onOpen={(id) => void perform(() => open(id))}
          />
        ) : view === "sandbox" ? (
          <SandboxWorkbench />
        ) : view === "settings" ? (
          <Settings />
        ) : view === "projects" ? (
          <Home
            projects={projects}
            busy={busy}
            loading={loading}
            onCreate={(example) => void perform(() => create(example))}
            onDirector={()=>leave('production')}
            onOpen={(id) => void perform(() => open(id))}
          />
        ) : (
          project &&
          detail && (
            <main className="studio">
              <StudioHeading
                project={project}
                dirty={dirty}
                cueDirty={cueDirty}
                editingLocked={editingLocked || cueDirty}
                busy={busy}
                active={active}
                onTitle={(title) => update({ ...project, title })}
                onSave={() =>
                  void perform(async () => {
                    await save();
                    setNotice("项目已保存。");
                  })
                }
                onApprove={() => void perform(approve)}
                onExport={() =>
                  void perform(() => start("export", { captions }))
                }
              />
              <div className="workflow">
                <span className="done">01 想法与资料</span>
                <i>→</i>
                <span className={project.approved ? "done" : ""}>
                  02 确认分镜
                </span>
                <i>→</i>
                <span
                  className={project.scenes.every((s) => s.audio) ? "done" : ""}
                >
                  03 配音与画面
                </span>
                <i>→</i>
                <span>04 导出影片</span>
              </div>
              <div className="studio-grid">
                <Materials
                  project={project}
                  assets={detail.assets}
                  voices={voices}
                  busy={busy}
                  dirty={dirty}
                  editingLocked={editingLocked || cueDirty}
                  onChange={update}
                  onStart={(kind) => void perform(() => start(kind))}
                  onUpload={(file) =>
                    void perform(async () => {
                      const projectId = project.id;
                      const form = new FormData();
                      form.append("file", file);
                      const asset = await api<Asset>(
                        `/api/projects/${projectId}/assets`,
                        "POST",
                        form,
                      );
                      setDetail((d) =>
                        d?.project.id === projectId
                          ? { ...d, assets: [...d.assets, asset] }
                          : d,
                      );
                      setNotice("资料已导入，可在分镜来源中引用。");
                    })
                  }
                />
                <div className="stage">
                  <Player
                    project={project}
                    visual={detail.visual}
                    jobs={detail.jobs}
                    onRefresh={refreshVisual}
                    onDirector={() => leave("production")}
                    onReload={() => load(project.id)}
                    cueDirty={cueDirty}
                    onCueDirty={markCueDirty}
                    disabled={busy || editingLocked || dirty}
                    onPreview={() =>
                      void perform(() => start("preview", { captions: false }))
                    }
                    selected={selected}
                    onSelect={(n) => {
                      if (
                        cueDirty &&
                        !confirm(
                          "逐句旁白或动作尚未保存，确定放弃并切换分镜吗？",
                        )
                      )
                        return;
                      setCueDirty(false);
                      setSelected(n);
                    }}
                    captions={captions}
                    onCaptions={setCaptions}
                  />
                  <SceneActions
                    project={project}
                    selected={selected}
                    editingLocked={editingLocked || cueDirty}
                    dirty={dirty}
                    update={update}
                    setSelected={setSelected}
                    onReload={() => void perform(() => load(project.id))}
                  />
                  <JobPanel
                    jobs={detail.jobs}
                    visual={detail.visual}
                    calls={detail.calls}
                    revision={project.revision}
                    disabled={busy || active || cueDirty}
                    onCancel={(id) =>
                      void perform(async () => {
                        await api(`/api/jobs/${id}/cancel`, "POST", {});
                      })
                    }
                    onRetry={retry}
                  />
                </div>
                <Editor
                  editingLocked={editingLocked || cueDirty}
                  key={project.scenes[selected]?.id}
                  scene={project.scenes[selected] ?? project.scenes[0]}
                  assets={detail.assets}
                  disabled={busy || active || cueDirty}
                  onChange={(scene) =>
                    update({
                      ...project,
                      scenes: project.scenes.map((s) =>
                        s.id === scene.id ? scene : s,
                      ),
                    })
                  }
                  onRefine={(instruction) =>
                    void perform(() =>
                      start("refine", {
                        sceneId: project.scenes[selected].id,
                        instruction,
                      }),
                    )
                  }
                />
              </div>
            </main>
          )
        )}
      </div>
    </div>
  );
}
