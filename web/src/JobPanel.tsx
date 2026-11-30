import type { Job, CallRecord, JobKind } from "../../shared/schema.js";
import { useState } from "react";
import type { VisualProject } from "../../shared/visuals.js";
import { currentVisualMedia } from "../../shared/visual-media.js";
const names: Record<JobKind, string> = {
  storyboard: "生成分镜",
  narration: "编写旁白",
  refine: "修改分镜",
  speech: "制作配音",
  export: "导出视频",
  preview: "制作整片预览",
  "scene-preview": "制作画面短预览",
};
const status: Record<Job["status"], string> = {
  queued: "排队",
  running: "进行中",
  completed: "完成",
  failed: "失败",
  cancelled: "已取消",
  interrupted: "已中断",
  uncertain: "结果待核对",
  stale: "版本已过期",
};
export function JobPanel({
  jobs,
  calls,
  revision,
  onCancel,
  onRetry,
  disabled,
  visual,
}: {
  jobs: Job[];
  calls: CallRecord[];
  revision: number;
  onCancel: (id: string) => void;
  onRetry: (job: Job) => void;
  disabled: boolean;
  visual?: VisualProject;
}) {
  const [limit, setLimit] = useState(8);
  const textCalls = calls.filter((c) => c.provider === "text");
  const missingTokens = textCalls.filter(
    (c) => c.inputTokens === undefined || c.outputTokens === undefined,
  ).length;
  const knownTokens = textCalls.reduce(
    (n, c) => n + (c.inputTokens ?? 0) + (c.outputTokens ?? 0),
    0,
  );
  const tokenLabel = !textCalls.length
    ? "—"
    : missingTokens && knownTokens === 0
      ? "未知"
      : `${knownTokens.toLocaleString()}${missingTokens ? " + 部分未知" : ""}`;
  return (
    <section className="job-panel">
      <div className="panel-title">
        <span>制作记录</span>
        <span className="muted">
          {calls.length ? `${calls.length} 次云端请求` : "未使用云端"}
        </span>
      </div>
      <div className="usage-row">
        <span>
          Token <b>{tokenLabel}</b>
        </span>
        <span>
          请求配音字符{" "}
          <b>
            {calls.some((c) => c.provider === "speech")
              ? calls
                  .reduce((n, c) => n + (c.characters ?? 0), 0)
                  .toLocaleString()
              : "—"}
          </b>
        </span>
        <span>
          预估费用{" "}
          <b>
            {!calls.length
              ? "—"
              : calls.some((c) => c.cost === null)
                ? "未知"
                : ["CNY", "USD"]
                    .filter((c) => calls.some((x) => x.currency === c))
                    .map(
                      (c) =>
                        `${calls
                          .filter((x) => x.currency === c)
                          .reduce((n, x) => n + (x.cost ?? 0), 0)
                          .toFixed(4)} ${c}`,
                    )
                    .join(" / ")}
          </b>
        </span>
      </div>
      {jobs.length === 0 ? (
        <p className="empty-small">
          确认分镜后，从配音开始制作。任务进度会显示在这里。
        </p>
      ) : (
        jobs.slice(0, limit).map((j) => (
          <div className="job-row" key={j.id}>
            <div className="job-summary">
              <b>{names[j.kind]}</b>
              <span className={`status status-${j.status}`}>
                {status[j.status]}
              </span>
              <small>v{j.revision}</small>
              <small>
                {Math.round(
                  (new Date(j.updatedAt).getTime() -
                    new Date(j.createdAt).getTime()) /
                    1000,
                )}{" "}
                秒
              </small>
            </div>
            <p>{j.message}</p>
            {j.status === "running" && (
              <progress max={100} value={j.progress} />
            )}
            <div className="job-actions">
              {["queued", "running"].includes(j.status) ? (
                <button onClick={() => onCancel(j.id)}>取消任务</button>
              ) : [
                  "failed",
                  "cancelled",
                  "interrupted",
                  "uncertain",
                  "stale",
                ].includes(j.status) ? (
                <button disabled={disabled} onClick={() => onRetry(j)}>
                  按当前版本重试
                </button>
              ) : null}
              {["export", "preview", "scene-preview"].includes(j.kind) &&
                j.status === "completed" && (
                  <>
                    <a
                      className="button primary small"
                      href={`/api/exports/${j.id}/video.mp4`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      播放 / 下载 MP4
                    </a>
                    <a href={`/api/exports/${j.id}/subtitles.srt`}>字幕</a>
                    <a href={`/api/exports/${j.id}/narration.txt`}>旁白</a>
                    {(j.revision !== revision ||
                      (visual && !currentVisualMedia(j, revision, visual))) && (
                      <span className="muted">历史版本</span>
                    )}
                  </>
                )}
            </div>
          </div>
        ))
      )}
      {calls.some(
        (c) => c.status === "uncertain" || c.status === "started",
      ) && (
        <p className="notice">
          有请求结果未确认。再次生成前，请先核对服务商记录，避免重复计费。
        </p>
      )}
      {jobs.length > limit && (
        <button className="full" onClick={() => setLimit(limit + 8)}>
          显示更多历史记录（还有 {jobs.length - limit} 条）
        </button>
      )}
    </section>
  );
}
