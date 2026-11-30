import { StoryBeatsSummary } from "./StoryBeats.js";
import { useEffect, useRef, useState } from "react";
import {
  productionLabels,
  type ProductionRun,
  type ProductionAttempt,
} from "../../shared/production.js";
import type { DirectorRun } from "../../shared/director.js";
import type { Job } from "../../shared/schema.js";
import { ProductionBudgetEditor } from "./ProductionBudgetEditor.js";
import { ProductionUsage } from "./ProductionUsage.js";
export type ProductionDetail = {
  run: ProductionRun;
  attempts: ProductionAttempt[];
  planner?: DirectorRun;
  exportJob?: Job;
  speechJob?: Job;
  events: { sequence: number; message: string; createdAt: string }[];
};
export function ProductionRunView({
  detail,
  busy,
  action,
}: {
  detail: ProductionDetail;
  busy: boolean;
  action: (name: string, body?: unknown) => Promise<void>;
}) {
  const { run: r, attempts, planner } = detail,
    [ack, setAck] = useState(false),
    [watched, setWatched] = useState(!!r.reviewedAt),
    [note, setNote] = useState(r.reviewNote ?? ""),
    [feedback, setFeedback] = useState(""),
    [playbackRate, setPlaybackRate] = useState(
      r.reviewedPlaybackRate ?? r.defaultPlaybackRate ?? 1,
    ),
    [budget, setBudget] = useState(r.budget);
  const preview = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (preview.current) {
      preview.current.playbackRate = playbackRate;
      preview.current.preservesPitch = true;
    }
  }, [playbackRate]);
  const exportFailed =
    !!detail.exportJob &&
    ["failed", "interrupted", "cancelled", "stale"].includes(
      detail.exportJob.status,
    );
  const unknown = attempts.some(
    (a) => ["started", "uncertain"].includes(a.status) && !a.acknowledgedAt,
  );
  const ended = [
      "cancelled",
      "stale",
      "completed",
      "ready_for_review",
    ].includes(r.status),
    names = {
      pending: "等待",
      authoring: "画面生成中",
      checking: "质检与修复",
      ready: "已检查",
      reused: "复用缓存",
      attention: "需要处理",
    };
  return (
    <section className="director-card">
      <div className="director-run-heading">
        <h2>{productionLabels[r.status]}</h2>
        <span>项目 v{r.revision}</span>
      </div>
      <p role="status">{r.message}</p>
      <ol className="director-plan">
        <li>分镜确认</li>
        <li>旁白与配音</li>
        <li>逐页生成 / 质检</li>
        <li>整片检查</li>
        <li>完整预览 / 人工确认</li>
      </ol>
      <ProductionUsage run={r} attempts={attempts} />
      {detail.speechJob && (
        <p>
          逐句配音进度：{detail.speechJob.message} ·{" "}
          {Math.round(detail.speechJob.progress)}%
        </p>
      )}
      {unknown && r.status !== "running" && (
        <label className="check">
          <input
            type="checkbox"
            checked={ack}
            onChange={(e) => setAck(e.target.checked)}
          />
          已核对服务记录，确认继续后续请求；旧请求仍计入
        </label>
      )}
      <div className="toolbar">
        {!ended &&
          r.status !== "running" &&
          r.status !== "awaiting_approval" && (
            <button
              disabled={busy || (unknown && !ack)}
              onClick={() =>
                void action("start", {
                  version: r.version,
                  acknowledgeUncertain: ack,
                  feedback,
                })
              }
            >
              开始 / 继续整片制作
            </button>
          )}
        {r.status === "running" && (
          <button disabled={busy} onClick={() => void action("pause")}>
            暂停制作
          </button>
        )}
        {!ended && (
          <button disabled={busy} onClick={() => void action("cancel")}>
            取消本次任务
          </button>
        )}
      </div>
      {!ended && r.status !== "running" && r.status !== "awaiting_approval" && (
        <label>
          补充给导演的处理说明（可选）
          <textarea
            value={feedback}
            maxLength={3000}
            onChange={(e) => setFeedback(e.target.value)}
          />
        </label>
      )}
      {!ended && r.status !== "running" && (
        <details>
          <summary>调整统一授权（保留已用额度）</summary>
          <ProductionBudgetEditor
            value={budget}
            onChange={setBudget}
            speech={r.speechProfile?.config}
            cloud={r.speechProfile?.speech.mode === "cloud"}
            busy={busy}
          />
          <button
            disabled={busy}
            onClick={() =>
              void action("budget", {
                version: r.version,
                budget,
              })
            }
          >
            保存新的授权
          </button>
        </details>
      )}
      {r.status === "awaiting_approval" && planner?.proposal && (
        <div>
          <h3>本次待确认分镜</h3>
          <p>{planner.proposal.summary}</p>
          <ol>
            {planner.proposal.scenes.map((s) => (
              <li key={s.id}>
                <strong>{s.title}</strong>
                <p>{s.goal}</p>
                <StoryBeatsSummary beats={s.beats} />
                <p>
                  {s.items.map((i) => i.label).join(" · ")} · 预计{" "}
                  {s.durationHint} 秒
                </p>
              </li>
            ))}
          </ol>
          <button
            disabled={busy}
            onClick={() =>
              void action("approve", {
                version: r.version,
                proposalId: planner.proposal!.id,
              })
            }
          >
            确认这版分镜并继续
          </button>
          <p className="muted">
            需要改动时可取消本次任务，在工作台调整后以“保留分镜”新建制作，原调用记录保留。
          </p>
        </div>
      )}
      {!!r.pages.length && (
        <div>
          <h3>页面进度</h3>
          <ol>
            {r.pages.map((p, i) => (
              <li key={p.sceneId}>
                <strong>
                  第 {i + 1} 页 · {names[p.status]}
                </strong>
                <p>{p.message}</p>
                {p.status === "attention" && r.status !== "running" && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void action("recheck", {
                        version: r.version,
                        sceneId: p.sceneId,
                      })
                    }
                  >
                    复检工作台保存的新草稿
                  </button>
                )}
                {p.qualityId && (
                  <a
                    href={`/api/quality/${p.qualityId}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    查看该页报告数据 ↗
                  </a>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
      {r.filmReport && (
        <div>
          <h3>整片检查</h3>
          <p>
            {r.filmReport.sceneCount} 页 · {r.filmReport.duration.toFixed(1)} 秒
            · {r.filmReport.cueCount} 句 ·{" "}
            {r.filmReport.vision === "completed"
              ? "整片截图评审已完成"
              : "未做整片视觉评审"}
          </p>
          <p>{r.filmReport.summary}</p>
          <ul>
            {r.filmReport.issues.map((i, n) => (
              <li key={n}>
                {
                  {
                    error: "错误",
                    judgment: "待处理判断",
                    suggestion: "建议",
                    uncertain: "需观看核实",
                  }[i.severity]
                }
                ：{i.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {r.previewJobId &&
        ["ready_for_review", "completed"].includes(r.status) && (
          <div>
            <h3>当前版本的完整预览</h3>
            <video
              controlsList="noplaybackrate"
              onRateChange={(e) => {
                const next = e.currentTarget.playbackRate;
                if (
                  (next === 1 || next === 1.2 || next === 1.25) &&
                  next !== playbackRate
                ) {
                  setPlaybackRate(next);
                  setWatched(false);
                }
              }}
              ref={preview}
              onLoadedMetadata={(e) => {
                e.currentTarget.playbackRate = playbackRate;
                e.currentTarget.preservesPitch = true;
              }}
              controls
              preload="metadata"
              style={{ width: "100%", maxHeight: 500 }}
              src={`/api/exports/${r.previewJobId}/video.mp4`}
            />
            <p className="muted">
              请完整观看，核对清晰度、节奏、美术表现以及报告中的不确定项。单页通过不代表用户已经认可整片。
            </p>
          </div>
        )}
      {r.status === "ready_for_review" && (!r.exportJobId || exportFailed) && (
        <div>
          <label>
            整片节奏
            <select
              aria-label="整片节奏"
              value={playbackRate}
              onChange={(e) => {
                setPlaybackRate(Number(e.target.value));
                setWatched(false);
              }}
            >
              <option value={1}>1 倍（原节奏）</option>
              <option value={1.2}>1.2 倍</option>
              <option value={1.25}>1.25 倍（画面与语音同步加快）</option>
            </select>
          </label>
          <p className="muted">
            预览按所选节奏播放；导出同步调整画面、语音与字幕，音高保持不变。
            {r.filmReport &&
              ` 预计导出约 ${(r.filmReport.duration / playbackRate).toFixed(1)} 秒。`}
          </p>
          <label className="check">
            <input
              type="checkbox"
              checked={watched}
              onChange={(e) => setWatched(e.target.checked)}
            />
            我已观看当前完整预览，并确认可正式导出
          </label>
          <label>
            观看评价 / 处理意见
            <textarea
              value={note}
              maxLength={2000}
              onChange={(e) => setNote(e.target.value)}
              placeholder="例如：画面清楚、节奏合适，已核对提示项"
            />
          </label>
          <button
            disabled={busy || !watched || !note.trim()}
            onClick={() =>
              void action("export", {
                version: r.version,
                watched: true,
                note,
                playbackRate,
              })
            }
          >
            {exportFailed ? "重新导出当前已确认版本" : "确认并导出 1080p 视频"}
          </button>
        </div>
      )}
      {r.exportJobId && (
        <p>
          {r.status === "completed" ? (
            <>
              <a
                href={`/api/exports/${r.exportJobId}/video.mp4`}
                target="_blank"
                rel="noreferrer"
              >
                正式视频 ↗
              </a>{" "}
              ·{" "}
              <a href={`/api/exports/${r.exportJobId}/subtitles.srt`}>
                SRT 字幕
              </a>{" "}
              ·{" "}
              <a href={`/api/exports/${r.exportJobId}/narration.txt`}>
                旁白文稿
              </a>
            </>
          ) : exportFailed ? (
            `正式导出未完成：${detail.exportJob!.message}`
          ) : (
            "正式导出进行中，可刷新进度。"
          )}
        </p>
      )}
      <details>
        <summary>调用与事件记录</summary>
        <ul>
          {attempts.map((a) => (
            <li key={a.id}>
              {new Date(a.createdAt).toLocaleString()} · {a.model} · {a.status}{" "}
              ·{" "}
              {a.kind === "speech"
                ? `${a.characters ?? "未知"} 计费字符（预留 ${a.reservedCharacters ?? 0}）`
                : `${a.outputTokens ?? "未知"} 输出 Token`}{" "}
              · 请求 ID {a.requestId ?? "未返回"}
            </li>
          ))}
        </ul>
        <ol>
          {detail.events.slice(-30).map((e) => (
            <li key={e.sequence}>{e.message}</li>
          ))}
        </ol>
      </details>
    </section>
  );
}
