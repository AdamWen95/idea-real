import { useState } from "react";
import { StoryBeatsEditor } from "./StoryBeats.js";
import { sceneItemLimit } from "../../shared/scene-constraints.js";
import { kindLabels, type SceneSpec, type Asset } from "../../shared/schema.js";
export function Editor({
  scene,
  assets,
  onChange,
  onRefine,
  disabled,
  editingLocked,
}: {
  scene: SceneSpec;
  assets: Asset[];
  onChange: (s: SceneSpec) => void;
  onRefine: (instruction: string) => void;
  disabled: boolean;
  editingLocked: boolean;
}) {
  const [tab, setTab] = useState<"content" | "voice" | "sources">("content");
  const [instruction, setInstruction] = useState("");
  const change = (v: Partial<SceneSpec>) =>
    onChange({
      ...scene,
      ...v,
      ...(scene.kind === "chart" && (v.items || v.sources)
        ? { dataConfirmed: false }
        : {}),
    });
  const itemLimit = sceneItemLimit(scene.kind);
  return (
    <aside className="editor">
      <div className="panel-title">
        <span>分镜编辑</span>
        <span className="tag">{kindLabels[scene.kind]}</span>
      </div>
      <div className="tabs">
        {(
          [
            ["content", "画面"],
            ["voice", "旁白"],
            ["sources", "来源"],
          ] as const
        ).map(([id, label]) => (
          <button
            className={tab === id ? "active" : ""}
            key={id}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <fieldset disabled={editingLocked} className="editor-body">
        {tab === "content" && (
          <>
            <label>
              画面类型
              <select
                value={scene.kind}
                onChange={(e) =>
                  change({ kind: e.target.value as SceneSpec["kind"] })
                }
              >
                {Object.entries(kindLabels).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              标题 <small>{scene.title.length}/35</small>
              <input
                maxLength={35}
                value={scene.title}
                onChange={(e) => change({ title: e.target.value })}
              />
            </label>
            <label>
              这一页要讲清什么
              <textarea
                rows={3}
                maxLength={100}
                value={scene.goal}
                onChange={(e) => change({ goal: e.target.value })}
              />
            </label>
            <StoryBeatsEditor beats={scene.beats} narration={scene.narration} onChange={beats => change({ beats })} />
            {scene.kind === "image" && (
              <label>
                图片素材
                <select
                  value={scene.imageId ?? ""}
                  onChange={(e) =>
                    change({ imageId: e.target.value || undefined })
                  }
                >
                  <option value="">选择已导入图片</option>
                  {assets
                    .filter((a) => a.kind === "image")
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {scene.items.map((item, i) => (
              <div className="item-editor" key={i}>
                <div className="item-heading">
                  <span>条目 {i + 1}</span>
                  <button
                    aria-label={`删除条目 ${i + 1}`}
                    onClick={() =>
                      change({ items: scene.items.filter((_, j) => j !== i) })
                    }
                  >
                    ×
                  </button>
                </div>
                <input
                  aria-label={`条目 ${i + 1} 标题`}
                  maxLength={scene.kind === "chart" ? 10 : 20}
                  placeholder="简短标签"
                  value={item.label}
                  onChange={(e) =>
                    change({
                      items: scene.items.map((x, j) =>
                        j === i ? { ...x, label: e.target.value } : x,
                      ),
                    })
                  }
                />
                {scene.kind === "chart" ? (
                  <input
                    aria-label={`条目 ${i + 1} 数值`}
                    type="number"
                    min="0"
                    max="1000000000000"
                    value={item.value ?? ""}
                    placeholder="数值"
                    onChange={(e) =>
                      change({
                        items: scene.items.map((x, j) =>
                          j === i
                            ? {
                                ...x,
                                value:
                                  e.target.value === ""
                                    ? undefined
                                    : Number(e.target.value),
                              }
                            : x,
                        ),
                      })
                    }
                  />
                ) : (
                  <textarea
                    aria-label={`条目 ${i + 1} 说明`}
                    rows={2}
                    maxLength={55}
                    placeholder="一句解释"
                    value={item.detail}
                    onChange={(e) =>
                      change({
                        items: scene.items.map((x, j) =>
                          j === i ? { ...x, detail: e.target.value } : x,
                        ),
                      })
                    }
                  />
                )}
              </div>
            ))}
            {scene.items.length < itemLimit && scene.kind !== "image" && (
              <button
                className="full dashed"
                onClick={() =>
                  change({
                    items: [...scene.items, { label: "新要点", detail: "" }],
                  })
                }
              >
                ＋ 添加条目
              </button>
            )}
            {scene.kind === "comparison" && scene.items.length > 3 && (
              <p className="error-text">
                对比最多保留三个条目，请删除多余条目。
              </p>
            )}
            {scene.kind === "chart" && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={scene.dataConfirmed}
                  onChange={(e) => change({ dataConfirmed: e.target.checked })}
                />
                我已核对数值，并在来源页添加引用
              </label>
            )}
          </>
        )}
        {tab === "voice" && (
          <>
            <label>
              旁白讲稿
              <textarea
                className="narration-input"
                rows={13}
                maxLength={5000}
                value={scene.narration}
                onChange={(e) =>
                  change({ narration: e.target.value, audio: undefined })
                }
                placeholder="用自然的语言解释这一页。"
              />
            </label>
            <div className="meta-row">
              <span>{scene.narration.length} 字</span>
              <span>{scene.audio ? "配音可用" : "等待配音"}</span>
            </div>
            <label>
              草稿预计时长（秒）
              <input
                type="number"
                min="2"
                max="90"
                value={scene.durationHint}
                onChange={(e) =>
                  change({ durationHint: Number(e.target.value) })
                }
              />
            </label>
            <p className="muted hint">
              制作后将以实际音频时长为准。修改旁白会使本页配音失效。
            </p>
          </>
        )}
        {tab === "sources" && (
          <>
            <p className="muted">
              选择支持本页内容的资料。PDF 可指定引用页码。
            </p>
            {assets.filter((a) => a.kind !== "audio").length === 0 && (
              <p className="empty-small">先在左侧导入资料。</p>
            )}
            {assets
              .filter((a) => a.kind !== "audio")
              .map((a) => {
                const ref = scene.sources.find((r) => r.assetId === a.id);
                return (
                  <div className="source-row" key={a.id}>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={!!ref}
                        onChange={(e) =>
                          change({
                            sources: e.target.checked
                              ? [
                                  ...scene.sources,
                                  {
                                    assetId: a.id,
                                    ...(a.kind === "text" ? { page: 1 } : {}),
                                  },
                                ]
                              : scene.sources.filter((r) => r.assetId !== a.id),
                          })
                        }
                      />
                      {a.name}
                    </label>
                    {ref && a.pages.length > 1 && (
                      <label>
                        页码
                        <input
                          type="number"
                          min="1"
                          max={a.pages.length}
                          value={ref.page ?? 1}
                          onChange={(e) =>
                            change({
                              sources: scene.sources.map((r) =>
                                r.assetId === a.id
                                  ? { ...r, page: Number(e.target.value) }
                                  : r,
                              ),
                            })
                          }
                        />
                      </label>
                    )}
                  </div>
                );
              })}
            <p className="muted hint">
              来源仅表示你选择的引用，不代表系统已验证事实。图表导出前需要手动确认数值。
            </p>
          </>
        )}
        <div className="refine-box">
          <label>
            让 AI 修改这一页
            <textarea
              rows={2}
              maxLength={2000}
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder="例如：用生活中的例子解释，减少术语"
            />
          </label>
          <button
            className="full"
            disabled={disabled || !instruction.trim()}
            onClick={() => onRefine(instruction)}
          >
            修改此分镜 ↗
          </button>
          <small>会调用已配置的文本模型。</small>
        </div>
      </fieldset>
    </aside>
  );
}
