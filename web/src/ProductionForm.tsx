import { useState, useEffect } from "react";
import type { Asset, Project, Settings } from "../../shared/schema.js";
import { CreateProduction, ProductionBudget } from "../../shared/production.js";
import { ProductionBudgetEditor } from "./ProductionBudgetEditor.js";
import { api } from "./api.js";
import type { CreationDefaultsValue } from "../../shared/creation-defaults.js";
export function ProductionForm({
  project,
  assets,
  busy,
  onCreate,
}: {
  project: Project;
  assets: Asset[];
  busy: boolean;
  onCreate: (value: unknown) => Promise<void>;
}) {
  const [audience, setAudience] = useState("初次接触这个主题的观众"),
    [conclusion, setConclusion] = useState(
      "围绕输入的想法，讲清核心概念、适用边界和一个容易记住的例子。",
    ),
    [duration, setDuration] = useState(90),
    [style, setStyle] = useState(
      "主题图解、清晰文字与逐句强调，至少一次镜头聚焦",
    ),
    [instruction, setInstruction] = useState(""),
    [fromApproved, setFromApproved] = useState(project.approved),
    [selected, setSelected] = useState<string[]>([]),
    [materials, setMaterials] = useState<string[]>([]),
    [vision, setVision] = useState(false),
    [budget, setBudget] = useState(ProductionBudget.parse({})),
    [settings, setSettings] = useState<Settings>(),
    [defaults, setDefaults] = useState<CreationDefaultsValue>(),
    [requestId] = useState(() => crypto.randomUUID()),
    [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void Promise.all([
      api<Settings>("/api/settings"),
      api<CreationDefaultsValue>("/api/creation-defaults"),
    ])
      .then(([s, d]) => {
        if (live) {
          setSettings(s);
          setDefaults(d);
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, []);
  return (
    <section className="director-card">
      <h2>整片制作要求</h2>
      <p>
        确认调用预算后开始生成分镜。确认具体分镜后，自动制作旁白、配音、主题画面、质检和完整预览。
      </p>
      <p className="notice">
        本次配音：
        {project.speech.mode === "cloud"
          ? settings?.speech.voice === "Cherry"
            ? "芊悦（云端）"
            : settings?.speech.voice || "云端，尚未配置"
          : "Windows 本地语音"}{" "}
        · 默认成片节奏 {defaults?.playbackRate ?? "…"}{" "}
        倍。下方目标是加速后的成片时长。
      </p>
      <label>
        给谁看
        <input
          value={audience}
          maxLength={500}
          onChange={(e) => setAudience(e.target.value)}
        />
      </label>
      <label>
        希望观众记住的结论
        <textarea
          value={conclusion}
          maxLength={2000}
          onChange={(e) => setConclusion(e.target.value)}
        />
      </label>
      <div className="director-role-grid">
        <label>
          目标时长（秒）
          <input
            type="number"
            min={60}
            max={180}
            value={duration}
            onChange={(e) => setDuration(Number(e.target.value))}
          />
        </label>
        <label>
          视觉风格
          <input
            value={style}
            maxLength={500}
            onChange={(e) => setStyle(e.target.value)}
          />
        </label>
      </div>
      {project.approved && (
        <label className="check">
          <input
            type="checkbox"
            checked={fromApproved}
            onChange={(e) => setFromApproved(e.target.checked)}
          />
          保留已确认的分镜和旁白，继续制作或局部重做
        </label>
      )}
      {fromApproved && (
        <fieldset>
          <legend>只重做勾选页的画面（不选则自动复用未变页面）</legend>
          {project.scenes.map((s, i) => (
            <label className="check" key={s.id}>
              <input
                type="checkbox"
                checked={selected.includes(s.id)}
                onChange={(e) =>
                  setSelected(
                    e.target.checked
                      ? [...selected, s.id]
                      : selected.filter((id) => id !== s.id),
                  )
                }
              />
              {i + 1}. {s.title}
            </label>
          ))}
          <p className="muted">
            修改一句旁白：先到工作台逐句编辑、保存并确认，再回这里继续；未改句子复用配音，其余页面复用画面。
          </p>
        </fieldset>
      )}
      <label>
        {fromApproved ? "局部修改要求" : "创作约束"}
        <textarea
          value={instruction}
          maxLength={3000}
          onChange={(e) => setInstruction(e.target.value)}
          placeholder="只修改指定内容，保留其他页和配音"
        />
      </label>
      <fieldset>
        <legend>允许使用的资料</legend>
        {assets
          .filter((a) => a.kind !== "audio")
          .map((a) => (
            <label className="check" key={a.id}>
              <input
                type="checkbox"
                checked={materials.includes(a.id)}
                onChange={(e) =>
                  setMaterials(
                    e.target.checked
                      ? [...materials, a.id]
                      : materials.filter((id) => id !== a.id),
                  )
                }
              />
              {a.name}
            </label>
          ))}
        {!assets.some((a) => a.kind !== "audio") && (
          <p>尚未导入资料，可在工作台添加。模型提出的事实仍需核实。</p>
        )}
      </fieldset>
      <label className="check">
        <input
          type="checkbox"
          checked={vision}
          onChange={(e) => setVision(e.target.checked)}
        />
        启用逐页截图与整片视觉评审（发送截图、旁白和选中资料）
      </label>
      <ProductionBudgetEditor
        value={budget}
        onChange={setBudget}
        speech={settings?.speech}
        cloud={project.speech.mode === "cloud"}
        busy={busy}
      />
      <button
        disabled={busy}
        onClick={() =>
          setBudget({
            ...budget,
            maxCalls: 90,
            totalOutputTokens: 90 * budget.maxOutputTokens,
            maxSpeechCalls: project.speech.mode === "cloud" ? 60 : 0,
            maxSpeechCharacters: project.speech.mode === "cloud" ? 6000 : 0,
            maxSpeechCost:
              project.speech.mode === "cloud" &&
              settings?.speech.inputPrice != null
                ? (6000 * settings.speech.inputPrice) / 1e6
                : null,
          })
        }
      >
        填入 90 秒视频的预算参考值（仍需下方确认）
      </button>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      <button
        disabled={busy}
        onClick={() => {
          setError("");
          try {
            const value = CreateProduction.parse({
              requestId,
              revision: project.revision,
              brief: {
                audience,
                conclusion,
                duration,
                style,
                constraints:
                  "不编造数值、事实或来源。" + instruction.slice(0, 1800),
                assetIds: materials,
              },
              budget,
              fromApproved,
              ...(fromApproved && selected.length
                ? { sceneIds: selected }
                : {}),
              instruction,
              vision,
            });
            void onCreate(value).catch((e) => setError(e.message));
          } catch {
            setError("请完整填写受众、结论、时长与授权额度。");
          }
        }}
      >
        授权以上预算并开始制作
      </button>
    </section>
  );
}
