import { useState } from "react";
import type { Asset, Project } from "../../shared/schema.js";
import { CreateDirector } from "../../shared/director.js";
export function DirectorBrief({
  project,
  assets,
  busy,
  onCreate,
}: {
  project: Project;
  assets: Asset[];
  busy: boolean;
  onCreate: (input: ReturnType<typeof CreateDirector.parse>) => Promise<void>;
}) {
  const [audience, setAudience] = useState("初次接触这个主题的观众"),
    [conclusion, setConclusion] = useState(""),
    [style, setStyle] = useState("用清晰的图解讲解"),
    [constraints, setConstraints] = useState("不编造数值、实验结果或引用来源");
  const [duration, setDuration] = useState(90),
    [selected, setSelected] = useState<string[]>([]),
    [error, setError] = useState("");
  const [requestId] = useState(() => crypto.randomUUID());
  const [fromApproved, setFromApproved] = useState(false),
    [visualSceneIds, setVisualSceneIds] = useState(
      project.scenes.map((s) => s.id),
    );
  const submit = async () => {
    setError("");
    try {
      await onCreate(
        CreateDirector.parse({
          requestId,
          revision: project.revision,
          fromApproved,
          ...(fromApproved ? { visualSceneIds } : {}),
          brief: {
            audience,
            conclusion,
            duration,
            style,
            constraints,
            assetIds: selected,
          },
          budget: { maxCalls: 0, maxOutputTokens: 4096 },
        }),
      );
    } catch {
      setError("请填写受众、核心结论和风格；时长应在 60–180 秒之间。");
    }
  };
  return (
    <section className="director-card">
      <div className="eyebrow">CREATIVE BRIEF</div>
      <h2>先把这条视频讲清楚</h2>
      <p>
        项目：{project.title} · v{project.revision}
        。创建简报只在本机保存，初始模型调用额度为 0。
      </p>
      <label>
        给谁看
        <input
          disabled={busy}
          maxLength={500}
          value={audience}
          onChange={(e) => setAudience(e.target.value)}
        />
      </label>
      {project.approved && project.scenes.every((s) => s.audio) && (
        <fieldset disabled={busy}>
          <label className="check">
            <input
              type="checkbox"
              checked={fromApproved}
              onChange={(e) => setFromApproved(e.target.checked)}
            />
            保留已有分镜和配音，只制作画面
          </label>
          {fromApproved &&
            project.scenes.map((s) => (
              <label key={s.id} className="check">
                <input
                  type="checkbox"
                  checked={visualSceneIds.includes(s.id)}
                  onChange={(e) =>
                    setVisualSceneIds(
                      e.target.checked
                        ? [...visualSceneIds, s.id]
                        : visualSceneIds.filter((id) => id !== s.id),
                    )
                  }
                />
                {s.title}
              </label>
            ))}
        </fieldset>
      )}
      <label>
        看完应该理解什么
        <textarea
          disabled={busy}
          maxLength={2000}
          rows={3}
          value={conclusion}
          onChange={(e) => setConclusion(e.target.value)}
          placeholder="例如：理解缓存为什么能加速，以及什么时候会失效"
        />
      </label>
      <div className="director-role-grid">
        <label>
          目标时长（秒）
          <input
            disabled={busy}
            type="number"
            min={60}
            max={180}
            value={duration}
            onChange={(e) => setDuration(Number(e.target.value))}
          />
        </label>
        <label>
          画面与讲解风格
          <input
            disabled={busy}
            maxLength={500}
            value={style}
            onChange={(e) => setStyle(e.target.value)}
          />
        </label>
      </div>
      <label>
        不能夸大或需要说明的不确定内容
        <textarea
          disabled={busy}
          maxLength={2000}
          rows={2}
          value={constraints}
          onChange={(e) => setConstraints(e.target.value)}
        />
      </label>
      <fieldset disabled={busy}>
        <legend>本次可使用的资料</legend>
        {assets
          .filter((a) => a.kind !== "audio")
          .map((a) => (
            <label className="check" key={a.id}>
              <input
                type="checkbox"
                checked={selected.includes(a.id)}
                onChange={(e) =>
                  setSelected(
                    e.target.checked
                      ? [...selected, a.id]
                      : selected.filter((id) => id !== a.id),
                  )
                }
              />
              {a.name}
              {a.kind === "image" ? "（只发送名称，不发送图片像素）" : ""}
            </label>
          ))}
        {!assets.some((a) => a.kind !== "audio") && (
          <p className="muted">
            还没有资料。可以只用项目想法开始，或先在工作台导入。
          </p>
        )}
      </fieldset>
      <p className="notice">
        开始调用后，所选资料的提取文本、项目想法和简报会发送给你配置的模型服务。原始文件保留在本机。
      </p>
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={busy} onClick={() => void submit()}>
        保存创作简报
      </button>
    </section>
  );
}
