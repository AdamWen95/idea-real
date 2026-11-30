import type { AnimationActionValue } from "../../shared/animation.js";
import type { NarrationCueValue } from "../../shared/narration.js";
export const actionLabels: Record<AnimationActionValue["kind"], string> = {
  draw: "描画",
  reveal: "出现",
  highlight: "高亮",
  move: "移动",
  count: "数值变化",
  camera: "镜头聚焦",
  transition: "转场",
};
export function ActionEditor({
  actions,
  cues,
  disabled,
  onChange,
}: {
  actions: AnimationActionValue[];
  cues: NarrationCueValue[];
  disabled: boolean;
  onChange: (actions: AnimationActionValue[]) => void;
}) {
  const update = (i: number, a: AnimationActionValue) =>
    onChange(actions.map((old, n) => (n === i ? a : old)));
  return (
    <div className="action-editor">
      {actions.length === 0 ? (
        <p className="muted">
          此画面还没有声明逐句动作，可在 AI
          导演中重做画面，或在绘图代码中添加动作。
        </p>
      ) : (
        actions.map((a, i) => (
          <fieldset key={a.id} disabled={disabled} className="action-row">
            <legend>
              {a.label} · {actionLabels[a.kind]}
            </legend>
            <label className="check">
              <input
                type="checkbox"
                checked={a.enabled}
                disabled={!cues.length}
                onChange={(e) => {
                  const { id, target, label, kind } = a;
                  update(
                    i,
                    e.target.checked
                      ? {
                          id,
                          target,
                          label,
                          kind,
                          enabled: true,
                          from: {
                            cueId: cues[0].id,
                            edge: "start",
                            offsetFrames: 0,
                          },
                          to: {
                            cueId: cues[0].id,
                            edge: "end",
                            offsetFrames: 0,
                          },
                        }
                      : { id, target, label, kind, enabled: false },
                  );
                }}
              />
              启用动作
            </label>
            {a.enabled &&
              (["from", "to"] as const).map((edge) => (
                <div className="anchor-row" key={edge}>
                  <label>
                    {edge === "from" ? "开始于" : "结束于"}
                    <select
                      aria-label={`${a.label}${edge === "from" ? "开始语句" : "结束语句"}`}
                      value={a[edge].cueId}
                      onChange={(e) =>
                        update(i, {
                          ...a,
                          [edge]: { ...a[edge], cueId: e.target.value },
                        })
                      }
                    >
                      {!cues.some((c) => c.id === a[edge].cueId) && (
                        <option value={a[edge].cueId}>
                          原语句已删除，请重新选择
                        </option>
                      )}
                      {cues.map((c, n) => (
                        <option key={c.id} value={c.id}>
                          {n + 1}. {c.text.slice(0, 38)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    边缘
                    <select
                      aria-label={`${a.label}${edge}边缘`}
                      value={a[edge].edge}
                      onChange={(e) =>
                        update(i, {
                          ...a,
                          [edge]: {
                            ...a[edge],
                            edge: e.target.value as "start" | "end",
                          },
                        })
                      }
                    >
                      <option value="start">句首</option>
                      <option value="end">句尾</option>
                    </select>
                  </label>
                  <label>
                    偏移（帧）
                    <input
                      aria-label={`${a.label}${edge}帧偏移`}
                      type="number"
                      min={-60}
                      max={60}
                      step={1}
                      value={a[edge].offsetFrames}
                      onChange={(e) =>
                        update(i, {
                          ...a,
                          [edge]: {
                            ...a[edge],
                            offsetFrames: Number(e.target.value),
                          },
                        })
                      }
                    />
                  </label>
                </div>
              ))}
          </fieldset>
        ))
      )}
    </div>
  );
}
