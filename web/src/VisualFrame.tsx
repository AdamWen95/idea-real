import { useEffect, useState } from "react";
import { api } from "./api.js";
import type { RunArtifact } from "../../shared/sandbox.js";
export type CheckSummary = {
  id: string;
  status: string;
  message: string;
  artifacts: RunArtifact[];
};
export async function waitForVisual(
  id: string,
  alive: () => boolean = () => true,
) {
  const until = Date.now() + 180000;
  while (alive()) {
    const result = await api<CheckSummary>(`/api/visuals/checks/${id}`);
    if (result.status === "completed") return result;
    if (!["queued", "running"].includes(result.status))
      throw Error(result.message);
    if (Date.now() > until) throw Error("检查仍在进行，可稍后刷新查看原任务。");
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return undefined;
}
export const frameUrl = (runId: string, artifactId: string) =>
  `/api/sandbox/runs/${runId}/artifacts/${artifactId}`;
export function VisualFrame({
  programId,
  time = 1,
  onChecked,
}: {
  programId?: string;
  time?: number;
  onChecked?: () => void;
}) {
  const [url, setUrl] = useState(""),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setUrl("");
    setError("");
    if (programId)
      void (async () => {
        const created = await api<CheckSummary>(
          `/api/visuals/programs/${programId}/check`,
          "POST",
          { times: [time] },
        );
        const result = await waitForVisual(created.id, () => live);
        if (!live || !result) return;
        const frame = result.artifacts.find((a) => a.kind === "frame");
        if (!frame) throw Error("检查完成但没有画面文件。");
        setUrl(frameUrl(result.id, frame.id));
        onChecked?.();
      })().catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [programId, time, attempt]);
  return url ? (
    <img className="visual-frame" src={url} alt="隔离渲染的分镜画面" />
  ) : (
    <div className="visual-placeholder" role={error ? "alert" : "status"}>
      {error ? (
        <>
          <p>{error}</p>
          <button onClick={() => setAttempt(attempt + 1)}>重新检查画面</button>
        </>
      ) : (
        <p>{programId ? "正在准备画面…" : "此页尚无画面"}</p>
      )}
    </div>
  );
}
