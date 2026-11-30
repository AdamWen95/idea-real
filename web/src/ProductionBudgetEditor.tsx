import type { z } from "zod";
import type { ProductionBudget } from "../../shared/production.js";
import type { SpeechProviderConfig } from "../../shared/schema.js";
type Budget = z.infer<typeof ProductionBudget>;
export function ProductionBudgetEditor({
  value,
  onChange,
  speech,
  cloud,
  busy = false,
}: {
  value: Budget;
  onChange: (v: Budget) => void;
  speech?: SpeechProviderConfig;
  cloud: boolean;
  busy?: boolean;
}) {
  const field = (
    key: keyof Budget,
    label: string,
    min: number,
    max: number,
    step = 1,
  ) => (
    <label>
      {label}
      <input
        aria-label={label}
        type="number"
        min={min}
        max={max}
        step={step}
        disabled={busy}
        value={value[key] ?? ""}
        onChange={(e) =>
          onChange({
            ...value,
            [key]:
              key === "maxSpeechCost" && !e.target.value
                ? null
                : Number(e.target.value),
          })
        }
      />
    </label>
  );
  return (
    <fieldset disabled={busy}>
      <legend>一次授权，覆盖本次整片制作</legend>
      <div className="director-role-grid">
        {field("maxCalls", "全部服务总调用上限", 0, 150)}
        {field("maxOutputTokens", "模型单次输出 Token 上限", 256, 16000)}
        {field("totalOutputTokens", "模型总输出 Token 上限", 0, 2000000)}
        {field("maxMinutes", "单轮运行上限（分钟）", 5, 180)}
      </div>
      {cloud && (
        <>
          <p>
            配音：
            {speech?.voice === "Cherry" ? "芊悦" : speech?.voice || "尚未配置"}{" "}
            · {speech?.model || "尚未配置"}
          </p>
          <div className="director-role-grid">
            {field("maxSpeechCalls", "其中配音调用上限", 0, 150)}
            {field("maxSpeechCharacters", "配音计费字符上限", 0, 100000)}
            {field(
              "maxSpeechCost",
              `配音预估金额上限（${speech?.currency || "未知币种"}，可留空）`,
              0,
              1000,
              0.001,
            )}
          </div>
          <p className="muted">
            发送逐句旁白给配音服务。每句按 UTF-8
            字节数保守预留，完成后用服务返回的计费字符结算；实际账单以服务商为准。
            {speech?.inputPrice == null
              ? "配音价格未配置，费用未知，不能使用金额上限。"
              : `当前每万计费字符 ${speech.inputPrice / 100} ${speech.currency}。`}
          </p>
        </>
      )}
      <p className="notice">
        导演、画面、质检、修复和配音共同计入 {value.maxCalls}{" "}
        次。失败与结果不明也计入；已完成音频复用不收费。不确定请求先核对再继续。未配置的模型费用显示未知。
      </p>
    </fieldset>
  );
}
