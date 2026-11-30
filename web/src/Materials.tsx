import type { Project, Asset, JobKind } from "../../shared/schema.js";
export function Materials({
  project,
  assets,
  voices,
  busy,
  dirty,
  editingLocked,
  onChange,
  onStart,
  onUpload,
}: {
  project: Project;
  assets: Asset[];
  voices: { name: string; culture: string }[];
  busy: boolean;
  dirty: boolean;
  editingLocked: boolean;
  onChange: (project: Project) => void;
  onStart: (kind: JobKind) => void;
  onUpload: (file: File) => void;
}) {
  return (
    <fieldset disabled={editingLocked} className="materials">
      <div className="panel-title">创作简报</div>
      <label>
        你想讲什么
        <textarea
          aria-label="创作想法"
          rows={6}
          maxLength={50000}
          value={project.idea}
          onChange={(e) => onChange({ ...project, idea: e.target.value })}
          placeholder="描述一个想法、问题，或者粘贴你的讲稿…"
        />
      </label>
      <button
        className="full"
        disabled={busy || editingLocked}
        onClick={() => onStart("storyboard")}
      >
        ✦ 生成分镜草稿
      </button>
      <p className="muted hint">会发送想法与资料文字到已配置的模型。</p>
      <div className="panel-title separated">参考资料</div>
      <label className="upload-box">
        ＋ 导入资料
        <input
          type="file"
          accept=".txt,.md,.pdf,.png,.jpg,.jpeg,.webp"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onUpload(file);
            e.target.value = "";
          }}
        />
      </label>
      <small className="muted">文字 / PDF / 图片 · 单文件 20 MB</small>
      <div className="asset-list">
        {assets
          .filter((a) => a.kind !== "audio")
          .map((a) => (
            <details key={a.id}>
              <summary>
                <span>{a.kind === "image" ? "▧" : "▤"}</span>
                {a.name}
              </summary>
              {a.kind === "image" ? (
                <img src={`/api/assets/${a.id}/file`} alt={a.name} />
              ) : (
                <p>
                  {a.pages
                    .map((p) => p.text)
                    .join("\n")
                    .slice(0, 600)}
                  {a.pages.map((p) => p.text).join("").length > 600
                    ? "…（仅显示摘要）"
                    : ""}
                </p>
              )}
            </details>
          ))}
      </div>
      <div className="panel-title separated">影片设置</div>
      <p className="muted hint">在预览下方的“画面版本”中设置整片风格。</p>
      <label>
        配音方式
        <select
          value={project.speech.mode}
          onChange={(e) =>
            onChange({
              ...project,
              speech: {
                ...project.speech,
                mode: e.target.value as "local" | "cloud",
              },
            })
          }
        >
          <option value="local">Windows 本地语音</option>
          <option value="cloud">已配置的云端配音</option>
        </select>
      </label>
      {project.speech.mode === "local" && (
        <>
          <label>
            本地音色
            <select
              value={project.speech.voice}
              onChange={(e) =>
                onChange({
                  ...project,
                  speech: {
                    ...project.speech,
                    voice: e.target.value,
                  },
                })
              }
            >
              <option value="">默认中文音色</option>
              {voices.map((v) => (
                <option key={v.name} value={v.name}>
                  {v.name} · {v.culture}
                </option>
              ))}
            </select>
          </label>
          <label>
            语速
            <input
              type="range"
              min="-5"
              max="5"
              value={project.speech.rate}
              onChange={(e) =>
                onChange({
                  ...project,
                  speech: {
                    ...project.speech,
                    rate: Number(e.target.value),
                  },
                })
              }
            />
          </label>
        </>
      )}
      <button
        className="full"
        disabled={busy || editingLocked || dirty || !project.approved}
        onClick={() => onStart("narration")}
      >
        AI 编写旁白
      </button>
      <button
        className="full accent-outline"
        disabled={busy || editingLocked || dirty || !project.approved}
        onClick={() => onStart("speech")}
      >
        制作配音
      </button>
      <p className="muted hint">修改后请保存并重新确认分镜。</p>
    </fieldset>
  );
}
