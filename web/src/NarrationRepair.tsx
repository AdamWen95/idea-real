import { useState } from "react";
import { api } from "./api.js";
import type { Project } from "../../shared/schema.js";
import type { DirectorRun } from "../../shared/director.js";
export function NarrationRepair({
  run: r,
  busy,
  onAction,
}: {
  run: DirectorRun;
  busy: boolean;
  onAction: (name: string, body?: Record<string, unknown>) => Promise<void>;
}) {
  const [scenes, setScenes] =
      useState<{ sceneId: string; title: string; text: string }[]>(),
    [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  const open = async () => {
    setLoading(true);
    setError("");
    try {
      const { project } = await api<{ project: Project }>(
        `/api/projects/${r.projectId}`,
      );
      if (project.revision !== r.projectRevision)
        throw Error("项目版本已变化，请重新读取导演状态。");
      setScenes(
        project.scenes
          .filter(
            (s) => !r.narrationSceneIds || r.narrationSceneIds.includes(s.id),
          )
          .map((s) => ({ sceneId: s.id, title: s.title, text: s.narration })),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };
  if (
    r.phase !== "narration" ||
    ["running", "cancelled", "stale"].includes(r.status)
  )
    return null;
  return (
    <div>
      <button disabled={busy || loading} onClick={() => void open()}>
        人工编辑旁白（不调用模型）
      </button>
      {error && <p role="alert">{error}</p>}
      {scenes && (
        <fieldset disabled={busy}>
          {scenes.map((s, i) => (
            <label key={s.sceneId}>
              {s.title}
              <textarea
                rows={3}
                maxLength={5000}
                value={s.text}
                onChange={(e) =>
                  setScenes(
                    scenes.map((x, n) =>
                      n === i ? { ...x, text: e.target.value } : x,
                    ),
                  )
                }
              />
            </label>
          ))}
          <button
            onClick={() =>
              void onAction("manual-narration", {
                scenes: scenes.map(({ title, ...s }) => s),
              })
            }
          >
            保存人工旁白
          </button>
          <p>保存不发模型请求；随后点击“开始 / 继续导演”生成本地配音并复测。</p>
        </fieldset>
      )}
    </div>
  );
}
