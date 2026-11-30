import { useEffect, useState } from "react";
import { warmComponentNames } from "../../shared/style-packs/warm-components.js";
import type { Project, Job } from "../../shared/schema.js";
import type {
  VisualProject,
  VisualProgram,
  FilmKit,
} from "../../shared/visuals.js";
import { api } from "./api.js";
import { QualityPanel } from "./QualityPanel.js";
import { scenePreviewJob } from "../../shared/visual-media.js";
import {
  VisualFrame,
  waitForVisual,
  type CheckSummary,
} from "./VisualFrame.js";
const names = { whiteboard: "白板手绘", tech: "深色科技", warm: "暖色叙事" };
export function VisualVersions({
  project,
  selected,
  visual,
  onRefresh,
  disabled,
  jobs,
  onDirector,
}: {
  project: Project;
  selected: number;
  visual: VisualProject;
  onRefresh: () => Promise<void>;
  disabled: boolean;
  jobs: Job[];
  onDirector: () => void;
}) {
  const scene = visual.scenes.find(
    (s) => s.head.sceneId === project.scenes[selected]?.id,
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [viewId, setViewId] = useState("");
  const [source, setSource] = useState(""),
    [editing, setEditing] = useState(false),
    [previewId, setPreviewId] = useState("");
  useEffect(() => {
    setViewId("");
    setEditing(false);
    setPreviewId("");
    setError("");
  }, [scene?.head.sceneId]);
  if (!scene) return null;
  const program = scene.history.find((p) => p.id === viewId) ?? scene.draft;
  const perform = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await onRefresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const accept = () =>
    perform(async () => {
      await api(`/api/projects/${project.id}/visuals/accept`, "POST", {
        sceneId: scene.head.sceneId,
        headVersion: scene.head.version,
        programId: program.id,
      });
      setViewId("");
    });
  const changeStyle = (style: FilmKit["style"], addLibrary = false) =>
    perform(async () => {
      const kit = await api<FilmKit>(
        `/api/projects/${project.id}/filmkits`,
        "POST",
        {
          label: `整片视觉约定 · ${names[style]}`,
          style,
          components: visual.kit.components.map(({ hash, ...c }) => c),
          ...(addLibrary ? { library: warmComponentNames.filter(name => !visual.kit.components.some(c => c.name === name)) } : {}),
        },
      );
      const check = await api<CheckSummary>(
        `/api/visuals/filmkits/${kit.id}/check`,
        "POST",
        {},
      );
      await waitForVisual(check.id);
      await api(`/api/projects/${project.id}/filmkits/freeze`, "POST", {
        kitId: kit.id,
        expectedKitId: visual.kit.id,
        reportRunId: check.id,
      });
    });
  const preview = scenePreviewJob(jobs, program.id, previewId);
  return (
    <section className="visual-versions">
      <div className="panel-title">
        <span>画面版本</span>
        <small>
          {scene.accepted ? `正在使用 v${scene.accepted.version}` : "尚未接纳"}
        </small>
      </div>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      <button disabled={disabled || busy} onClick={onDirector}>
        用 AI 重做画面
      </button>
      <p className="muted hint">
        进入 AI 导演后选择“保留已有分镜和配音”，勾选要重做的页并填写修改要求。
      </p>
      {!scene.current && (
        <p className="notice">{scene.reason ?? "请接纳一个已检查的画面。"}</p>
      )}
      <label>
        整片风格
        <select
          aria-label="整片风格"
          value={visual.kit.style}
          disabled={disabled || busy}
          onChange={(e) => void changeStyle(e.target.value as FilmKit["style"])}
        >
          {Object.entries(names).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <p className="muted hint">
        视觉约定 v{visual.kit.version} · {visual.kit.components.length}{" "}
        个共享组件。更改后，受影响的自定义页面需重新制作。
      </p>
      {visual.kit.style === "warm" && <div>
        <button disabled={disabled || busy || warmComponentNames.every(name => visual.kit.components.some(c => c.name === name))}
          onClick={() => void changeStyle("warm", true)}>加入暖色场景组件</button>
        <p className="muted hint">提供桌面、任务本、计时器、杯子与幼苗，供后续画面制作选用。已有画面不会自动重画；组件会先经过本地绘图检查。</p>
      </div>}
      <label>
        查看画面
        <select
          aria-label="画面版本"
          value={program.id}
          onChange={(e) => {
            setViewId(e.target.value);
            setEditing(false);
            setPreviewId("");
          }}
        >
          {scene.history.map((p) => (
            <option key={p.id} value={p.id}>
              v{p.version} · {p.kind === "preset" ? "预设" : "AI / 手工绘图"} ·{" "}
              {p.id === scene.accepted?.id
                ? "正在使用"
                : p.status === "failed"
                  ? "检查失败"
                  : p.status === "draft"
                    ? "待检查"
                    : "已检查"}
            </option>
          ))}
        </select>
      </label>
      {program.error && (
        <p role="alert" className="error-text">
          {program.error}
        </p>
      )}
      <div className="preview-frame">
        <VisualFrame
          programId={program.id}
          onChecked={() => void onRefresh()}
        />
      </div>
      <div className="toolbar">
        <button
          disabled={
            disabled ||
            busy ||
            !["checked", "accepted"].includes(program.status) ||
            program.id === scene.accepted?.id
          }
          onClick={() => void accept()}
        >
          {program.id === scene.draft.id ? "接纳此画面" : "回退到此画面"}
        </button>
        <button
          disabled={disabled || busy}
          onClick={() =>
            void perform(async () => {
              const job = await api<Job>(
                `/api/visuals/programs/${program.id}/preview`,
                "POST",
                { from: 0, duration: 4 },
              );
              setPreviewId(job.id);
            })
          }
        >
          制作 4 秒短预览
        </button>
        <button
          disabled={disabled || busy}
          onClick={() => {
            setEditing(!editing);
            setSource(program.source);
          }}
        >
          编辑绘图代码
        </button>
      </div>
      {preview && (
        <p className="muted hint">
          短预览：{preview.message}
          {preview.status === "completed" && (
            <a
              href={`/api/exports/${preview.id}/video.mp4`}
              target="_blank"
              rel="noreferrer"
            >
              {" "}
              打开视频 ↗
            </a>
          )}
        </p>
      )}
      {editing && (
        <label>
          绘图代码
          <textarea
            aria-label="绘图代码"
            className="code-input"
            rows={12}
            maxLength={64000}
            value={source}
            onChange={(e) => setSource(e.target.value)}
          />
          <button
            disabled={disabled || busy || source === program.source}
            onClick={() =>
              void perform(async () => {
                const created = await api<VisualProgram>(
                  `/api/projects/${project.id}/programs`,
                  "POST",
                  {
                    revision: project.revision,
                    headVersion: scene.head.version,
                    sceneId: scene.head.sceneId,
                    source,
                    filmKitId: visual.kit.id,
                    components: program.components,
                    assetIds: program.assetIds,
                    data: program.data,
                    actions: program.actions ?? [],
                  },
                );
                setViewId(created.id);
                setEditing(false);
              })
            }
          >
            保存为新草稿
          </button>
        </label>
      )}
      <QualityPanel key={scene.head.sceneId} project={project} programId={program.id} sceneId={scene.head.sceneId} disabled={disabled||busy||editing} onRefresh={onRefresh}/>
    </section>
  );
}
