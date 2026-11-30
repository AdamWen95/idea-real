import { useEffect, useState } from "react";
import type { DirectorRun } from "../../shared/director.js";
import { NarrationRepair } from "./NarrationRepair.js";
export function DirectorTiming({
  run: r,
  busy,
  onAction,
}: {
  run: DirectorRun;
  busy: boolean;
  onAction: (action: string, body?: Record<string, unknown>) => Promise<void>;
}) {
  const [target, setTarget] = useState(r.brief.duration);
  useEffect(() => setTarget(r.brief.duration), [r.brief.duration]);
  return (
    <details>
      <summary>旁白时长控制 · 目标 {r.brief.duration} 秒</summary>
      <p>
        {r.timingReport?.actualSeconds !== null &&
        r.timingReport?.actualSeconds !== undefined
          ? `实测整片 ${r.timingReport.actualSeconds.toFixed(2)} 秒，允许偏差 ±${r.timingReport.toleranceSeconds} 秒。`
          : "配音完成后按实际音频和场景留白检查时长。"}
      </p>
      {r.narrationGuide && (
        <p>
          本轮建议约 {r.narrationGuide.totalUnits}{" "}
          个非空白字符（含数字与标点），
          {r.narrationGuide.basis === "measured"
            ? "来自当前语音实测"
            : "尚无足够实测，采用初始估计"}
          。估计不代替验收。
        </p>
      )}
      <p>
        超过容差时最多自动修订 2
        轮，每轮模型请求计入本次额度。保留原稿和音频，不自动换声音或加速。
      </p>
      <NarrationRepair run={r} busy={busy} onAction={onAction} />
      {r.approvedProposalId &&
        !["running", "cancelled", "stale", "awaiting_approval"].includes(
          r.status,
        ) && (
          <>
            <label>
              目标时长（秒）
              <input
                disabled={busy}
                type="number"
                min={60}
                max={180}
                value={target}
                onChange={(e) => setTarget(Number(e.target.value))}
              />
            </label>
            <button
              disabled={busy}
              onClick={() => void onAction("timing", { targetSeconds: target })}
            >
              按目标修订旁白
            </button>
          </>
        )}
    </details>
  );
}
