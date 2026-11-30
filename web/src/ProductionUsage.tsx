import type {
  ProductionAttempt,
  ProductionRun,
} from "../../shared/production.js";
import { productionUsage } from "../../shared/production-usage.js";
function costs(attempts: ProductionAttempt[]) {
  if (!attempts.length) return "尚未调用";
  const known = new Map<string, number>();
  for (const a of attempts)
    if (a.cost != null)
      known.set(
        a.currency ?? "未知币种",
        (known.get(a.currency ?? "未知币种") ?? 0) + a.cost,
      );
  const values = [...known].map(
    ([currency, n]) => `${n.toFixed(5)} ${currency}`,
  );
  if (attempts.some((a) => a.cost == null)) values.push("另有费用未知");
  return values.join("；");
}
export function ProductionUsage({
  run: r,
  attempts,
}: {
  run: ProductionRun;
  attempts: ProductionAttempt[];
}) {
  const usage = productionUsage(attempts),
    speech = attempts.filter((a) => a.kind === "speech");
  return (
    <div className="notice">
      <p>
        全部服务：{usage.calls}/{r.budget.maxCalls} 次 · 模型已用/预留输出{" "}
        {usage.tokens}/{r.budget.totalOutputTokens} Token
      </p>
      <p>
        配音：{usage.speechCalls}/{r.budget.maxSpeechCalls ?? 0} 次 ·
        已用/预留计费字符 {usage.characters}/{r.budget.maxSpeechCharacters ?? 0}{" "}
        · 费用 {costs(speech)}
      </p>
      <p>模型费用：{costs(attempts.filter((a) => a.kind !== "speech"))}</p>
      {r.speechProfile && (
        <p>
          本次固定声音：
          {r.speechProfile.speech.mode === "cloud"
            ? r.speechProfile.config.voice === "Cherry"
              ? "芊悦"
              : r.speechProfile.config.voice
            : "Windows 本地"}{" "}
          · 默认节奏 {r.defaultPlaybackRate ?? 1} 倍
        </p>
      )}
    </div>
  );
}
