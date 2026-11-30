import { useEffect, useRef, useState } from "react";
import type { Project, Job } from "../../shared/schema.js";
import type { VisualProject } from "../../shared/visuals.js";
import { timeline, subtitles } from "../../shared/domain.js";
import { currentVisualMedia } from "../../shared/visual-media.js";
import { VisualFrame } from "./VisualFrame.js";
import { VisualVersions } from "./VisualVersions.js";
import { CueTimeline } from "./CueTimeline.js";
export const clock = (t: number) =>
  `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
export function Player({
  project,
  selected,
  onSelect,
  captions,
  onCaptions,
  visual,
  jobs,
  onRefresh,
  disabled,
  onPreview,
  onDirector,
  onReload,
  cueDirty,
  onCueDirty,
}: {
  project: Project;
  selected: number;
  onSelect: (n: number) => void;
  captions: boolean;
  onCaptions: (v: boolean) => void;
  visual: VisualProject;
  jobs: Job[];
  onRefresh: () => Promise<void>;
  disabled: boolean;
  onPreview: () => void;
  onDirector: () => void;
  onReload: () => Promise<void>;
  cueDirty: boolean;
  onCueDirty: (value: boolean) => void;
}) {
  const entries = timeline(project.scenes),
    total = entries.reduce((n, e) => n + e.duration, 0);
  const video = useRef<HTMLVideoElement>(null);
  const [time, setTime] = useState(0),
    [playing, setPlaying] = useState(false),
    [error, setError] = useState("");
  const media = jobs.find(
    (j) =>
      j.kind === "preview" &&
      currentVisualMedia(j, project.revision, visual) &&
      j.payload.captions === false,
  );
  useEffect(() => {
    video.current?.pause();
    setPlaying(false);
    setTime(entries[selected]?.start ?? 0);
    if (video.current)
      video.current.currentTime = entries[selected]?.start ?? 0;
  }, [selected, project.revision, media?.id]);
  const entry =
    entries.find((e) => time >= e.start && time < e.start + e.duration) ??
    entries[0];
  const caption =
    subtitles(project.scenes).find((c) => time >= c.start && time < c.end)
      ?.text ?? "";
  const accepted = visual.scenes.find(
    (s) => s.head.sceneId === project.scenes[selected]?.id,
  )?.accepted;
  const toggle = async () => {
    if (!video.current) return;
    try {
      if (video.current.paused) await video.current.play();
      else video.current.pause();
    } catch {
      setError("视频播放失败，请检查导出文件或重新制作预览。");
    }
  };
  return (
    <>
      <section className="player-shell">
        <div className="preview-label">
          <span>影片预览</span>
          <span>16:9 · 正式输出 1080p</span>
        </div>
        <div className="preview-frame">
          {media ? (
            <>
              <video
                ref={video}
                className="visual-frame"
                src={`/api/exports/${media.id}/video.mp4`}
                preload="metadata"
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onTimeUpdate={() => setTime(video.current?.currentTime ?? 0)}
                onError={() => setError("无法读取预览视频，请重新制作。")}
              />
              {captions && caption && (
                <div className="preview-caption">{caption}</div>
              )}
            </>
          ) : (
            <VisualFrame
              programId={accepted?.id}
              onChecked={() => void onRefresh()}
            />
          )}
        </div>
        <div className="play-controls">
          <button
            aria-label={playing ? "暂停" : "播放预览"}
            disabled={!media}
            onClick={() => void toggle()}
          >
            {playing ? "Ⅱ" : "▶"}
          </button>
          <span className="timecode">
            {clock(time)} / {clock(total)}
          </span>
          <input
            aria-label="播放位置"
            type="range"
            min="0"
            max={total}
            step=".033333"
            value={time}
            disabled={!media}
            onChange={(e) => {
              const value = Number(e.target.value);
              setTime(value);
              if (video.current) video.current.currentTime = value;
            }}
          />
          <label className="check">
            <input
              type="checkbox"
              checked={captions}
              onChange={(e) => onCaptions(e.target.checked)}
            />
            字幕
          </label>
        </div>
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        <div className="preview-label">
          <span>
            {media
              ? `正在播放：${entry.scene.title}`
              : "当前显示已接纳的静帧。制作整片预览后可播放动画与旁白。"}
          </span>
          <button
            disabled={disabled || cueDirty || !project.approved}
            onClick={onPreview}
          >
            {media ? "重新制作预览" : "制作整片预览"}
          </button>
        </div>
        <div className="scene-strip">
          {entries.map((e, i) => (
            <button
              key={e.scene.id}
              className={`scene-thumb ${selected === i ? "selected" : ""}`}
              onClick={() => onSelect(i)}
            >
              <div className="thumb-canvas">
                <strong>{String(i + 1).padStart(2, "0")}</strong>
                <span>{e.scene.title}</span>
              </div>
              <span>{e.scene.title}</span>
              <small>
                {clock(e.duration)} · {e.scene.audio ? "已配音" : "草稿"}
              </small>
            </button>
          ))}
        </div>
      </section>
      <CueTimeline
        project={project}
        selected={selected}
        visual={visual}
        disabled={disabled}
        onReload={onReload}
        onRefresh={onRefresh}
        canSeek={!!media}
        onDirty={onCueDirty}
        onSeek={(t) => {
          setTime(t);
          if (video.current) {
            video.current.pause();
            video.current.currentTime = t;
          }
        }}
      />
      <VisualVersions
        project={project}
        selected={selected}
        visual={visual}
        onRefresh={onRefresh}
        disabled={disabled || cueDirty}
        jobs={jobs}
        onDirector={onDirector}
      />
    </>
  );
}
