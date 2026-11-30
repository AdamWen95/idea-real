import { useEffect, useRef, useState } from "react";
import type { Project } from "../../shared/schema.js";
import type { NarrationTrack } from "../../shared/narration.js";
import type { CueTiming } from "../../shared/sandbox.js";
import type {
  VisualProgram,
  VisualHead,
  VisualProject,
} from "../../shared/visuals.js";
import type {
  AnimationActionValue,
  ResolvedAnimationValue,
  AnimationIssue,
} from "../../shared/animation.js";
import { api } from "./api.js";
import { VisualFrame } from "./VisualFrame.js";
import { ActionEditor, actionLabels } from "./ActionEditor.js";
type Detail = {
  track: NarrationTrack;
  projectRevision: number;
  startSample: number;
  durationSamples: number;
  timings: CueTiming[];
  program: VisualProgram;
  head: VisualHead;
  acceptedId?: string;
  resolved: { actions: ResolvedAnimationValue[]; issues: AnimationIssue[] };
  estimatedCaptions: boolean;
};
const stamp = (samples: number) => `${(samples / 48000).toFixed(2)}秒`;
export function CueTimeline({
  project,
  selected,
  visual,
  disabled,
  onReload,
  onRefresh,
  onSeek,
  canSeek,
  onDirty,
}: {
  project: Project;
  selected: number;
  visual: VisualProject;
  disabled: boolean;
  onReload: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onSeek: (time: number) => void;
  canSeek: boolean;
  onDirty: (dirty: boolean) => void;
}) {
  const sceneId = project.scenes[selected]?.id,
    head = visual.scenes.find((s) => s.head.sceneId === sceneId)?.head;
  const [data, setData] = useState<Detail>(),
    [rows, setRows] = useState<{ key: string; id?: string; text: string }[]>(
      [],
    ),
    [actions, setActions] = useState<AnimationActionValue[]>([]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [preview, setPreview] = useState<number>();
  const sequence = useRef(0),
    current = useRef(sceneId);
  const unsaved = useRef(false),
    ownedSave = useRef(false),
    scope = useRef("");
  const [needsRefresh, setNeedsRefresh] = useState(false);
  current.current = sceneId;
  const load = async (force = false) => {
    const seq = ++sequence.current,
      detail = await api<Detail>(
        `/api/projects/${project.id}/narration/${sceneId}`,
      );
    if (seq !== sequence.current || current.current !== sceneId) return;
    if (unsaved.current && !force) {
      setNeedsRefresh(true);
      setNotice(
        "服务端时间轴已更新，已保留本页草稿。保存若发生版本冲突，请保留修改后重新读取。",
      );
      return;
    }
    setData(detail);
    setRows(detail.track.cues.map((c) => ({ ...c, key: c.id })));
    setActions(detail.program.actions ?? []);
    setNeedsRefresh(false);
  };
  useEffect(() => {
    const changed = scope.current !== project.id + sceneId;
    scope.current = project.id + sceneId;
    if (changed) {
      unsaved.current = false;
      setData(undefined);
      setError("");
      setNotice("");
      setPreview(undefined);
    }
    if (!changed && unsaved.current && !ownedSave.current) {
      setNeedsRefresh(true);
      setNotice(
        "服务端时间轴已更新，已保留本页草稿。保存若发生版本冲突，请保留修改后重新读取。",
      );
    } else
      void load(changed || ownedSave.current).catch((e) => {
        if (current.current === sceneId) setError(e.message);
      });
    return () => {
      sequence.current++;
    };
  }, [project.id, project.revision, sceneId, head?.version]);
  const perform = async (fn: () => Promise<void>) => {
    ownedSave.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
      if (current.current === sceneId) await load(true);
    } catch (e) {
      if (current.current === sceneId) setError((e as Error).message);
    } finally {
      ownedSave.current = false;
      setBusy(false);
    }
  };
  const dirty =
    !!data &&
    (rows.length !== data.track.cues.length ||
      rows.some(
        (r, i) =>
          r.id !== data.track.cues[i]?.id ||
          r.text !== data.track.cues[i]?.text,
      ));
  const actionsDirty =
    !!data &&
    JSON.stringify(actions) !== JSON.stringify(data.program.actions ?? []);
  unsaved.current = dirty || actionsDirty;
  const editRows = (next: typeof rows) => {
    unsaved.current = true;
    onDirty(true);
    setRows(next);
  };
  const editActions = (next: typeof actions) => {
    unsaved.current = true;
    onDirty(true);
    setActions(next);
  };
  useEffect(() => {
    onDirty(dirty || actionsDirty);
  }, [dirty, actionsDirty, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);
  if (!data)
    return (
      <section className="cue-timeline">
        <h3>逐句旁白与动作</h3>
        {error ? (
          <p role="alert">
            {error}
            <button onClick={() => void load()}>重新读取</button>
          </p>
        ) : (
          <p role="status">正在读取句子时间…</p>
        )}
      </section>
    );
  const input = rows.map(({ id, text }) => ({ id, text })),
    locked = busy || disabled;
  return (
    <section className="cue-timeline">
      <div className="panel-title">
        <span>逐句旁白与动作</span>
        <small>本页 {stamp(data.durationSamples)} · 30fps</small>
      </div>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {(needsRefresh || dirty || actionsDirty) && (
        <button
          disabled={locked}
          onClick={() => {
            if (confirm("放弃本页尚未保存的旁白和动作，并读取最新版本？"))
              void perform(async () => {
                await onReload();
                setNotice("已重新读取最新版本。");
              });
          }}
        >
          放弃本页编辑并重新读取
        </button>
      )}
      {actionsDirty && (
        <p className="notice">
          请先保存或撤销动作修改，再编辑旁白；两个编辑区分别保存。
        </p>
      )}
      {data.track.mode === "legacy" && (
        <div className="notice">
          <p>
            {data.track.requiresUpgrade
              ? "这是旧版未配音长稿，全文已保留。请先在旁白编辑器分句或精简，再升级；不会自动截断。"
              : "当前沿用旧版短句音频。升级会重新按完整句子分段，本页配音和旧动作需要重新制作或绑定；其他页保留。"}
          </p>
          <button
            disabled={locked}
            onClick={() =>
              void perform(async () => {
                await api(
                  `/api/projects/${project.id}/narration/${sceneId}/upgrade`,
                  "POST",
                  { revision: project.revision, version: data.track.version },
                );
                await onReload();
                setNotice("已升级语义分句，请确认分镜并制作本页新配音。");
              })
            }
          >
            升级为完整语句
          </button>
        </div>
      )}
      <p className="muted hint">
        每句使用完整音频，字幕换行不改变句子编号。偏移限制为前后60帧；1帧约0.033秒。
      </p>
      {data.estimatedCaptions && (
        <p className="muted hint">
          本页含长句：字幕分屏时间在句内估计，句子首尾与动画锚点使用实测音频；不代表逐词精确对齐。
        </p>
      )}
      <div className="cue-list">
        {rows.map((row, i) => {
          const timing = data.timings.find((t) => t.id === row.id);
          return (
            <div className="cue-row" key={row.key}>
              <div className="cue-heading">
                <b>{String(i + 1).padStart(2, "0")}</b>
                <span>
                  {timing
                    ? `${stamp(timing.startSample)} – ${stamp(timing.endSample)}`
                    : "待配音"}
                </span>
                <button
                  disabled={locked || !timing}
                  onClick={() =>
                    setPreview(
                      (timing!.startSample +
                        Math.min(
                          1600,
                          timing!.endSample - timing!.startSample,
                        )) /
                        48000,
                    )
                  }
                >
                  预览此句
                </button>
                <button
                  disabled={
                    locked ||
                    !timing ||
                    !canSeek ||
                    data.program.id !== data.acceptedId
                  }
                  onClick={() =>
                    onSeek((data.startSample + timing!.startSample) / 48000)
                  }
                >
                  定位影片
                </button>
                <button
                  disabled={locked || actionsDirty || rows.length === 1}
                  onClick={() => editRows(rows.filter((_, n) => n !== i))}
                >
                  删除句子
                </button>
              </div>
              <textarea
                aria-label={`第${i + 1}句旁白`}
                rows={2}
                maxLength={1000}
                value={row.text}
                disabled={locked || actionsDirty}
                onChange={(e) =>
                  editRows(
                    rows.map((r, n) =>
                      n === i ? { ...r, text: e.target.value } : r,
                    ),
                  )
                }
              />
            </div>
          );
        })}
      </div>
      <div className="toolbar">
        <button
          disabled={locked || actionsDirty || rows.length >= 160}
          onClick={() =>
            editRows([...rows, { key: crypto.randomUUID(), text: "" }])
          }
        >
          新增一句
        </button>
        <button
          disabled={
            locked || actionsDirty || !dirty || rows.some((c) => !c.text.trim())
          }
          onClick={() =>
            void perform(async () => {
              await api(
                `/api/projects/${project.id}/narration/${sceneId}`,
                "PUT",
                {
                  revision: project.revision,
                  version: data.track.version,
                  cues: input,
                },
              );
              await onReload();
              setNotice(
                "逐句旁白已保存。请重新确认分镜并制作配音，未改句子会复用已有音频。",
              );
            })
          }
        >
          保存逐句旁白
        </button>
      </div>
      <details>
        <summary>
          动画动作 · {actions.length} 项 · 画面草稿 v{data.program.version}
        </summary>
        {data.resolved.issues.map((issue) => (
          <p className="error-text" key={issue.id}>
            {issue.message}
          </p>
        ))}
        <div className="action-times">
          {data.resolved.actions
            .filter((a) => a.enabled)
            .map((a) => (
              <button
                key={a.id}
                disabled={locked}
                onClick={() => setPreview(a.startFrame / 30)}
              >
                {a.label} · {actionLabels[a.kind]} ·{" "}
                {(a.startFrame / 30).toFixed(2)}–{(a.endFrame / 30).toFixed(2)}
                秒
              </button>
            ))}
        </div>
        <ActionEditor
          actions={actions}
          cues={data.track.cues}
          disabled={locked || dirty}
          onChange={editActions}
        />
        <button
          disabled={locked || dirty || !project.scenes[selected]?.audio}
          onClick={() =>
            void perform(async () => {
              await api(
                `/api/projects/${project.id}/narration/${sceneId}/retime`,
                "POST",
                {
                  revision: project.revision,
                  headVersion: data.head.version,
                  programId: data.program.id,
                  actions,
                },
              );
              await onRefresh();
              setPreview(undefined);
              setNotice(
                "已按新配音保存画面草稿。请在画面版本面板检查并接纳；原可用画面仍保留。",
              );
            })
          }
        >
          保存动作并按配音重算
        </button>
      </details>
      {preview !== undefined && (
        <div>
          <div className="preview-label">
            <span>
              草稿 v{data.program.version} · 本页 {preview.toFixed(2)}秒
            </span>
            <button onClick={() => setPreview(undefined)}>关闭单句预览</button>
          </div>
          <div className="preview-frame">
            <VisualFrame programId={data.program.id} time={preview} />
          </div>
        </div>
      )}
    </section>
  );
}
