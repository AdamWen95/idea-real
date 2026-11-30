import { useEffect, useState } from "react";
import { DirectorRoles as RolesSchema } from "../../shared/director.js";
import { api } from "./api.js";
export function DirectorRoles() {
  const [roles, setRoles] = useState<ReturnType<typeof RolesSchema.parse>>();
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  useEffect(() => {
    void api<ReturnType<typeof RolesSchema.parse>>("/api/director/roles")
      .then(setRoles)
      .catch((e) => setMessage(e.message));
  }, []);
  const save = async () => {
    setBusy(true);
    try {
      setRoles(await api("/api/director/roles", "PUT", roles));
      setMessage("导演角色已保存；未发起模型调用。");
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="director-roles provider-card">
      <h2>导演与画面作者</h2>
      <p>
        共用上方文本服务的地址和加密 Key。模型 ID
        留空表示明确引用文本服务的模型；开始任务时冻结配置。请依据所选服务文档确认能力。
      </p>
      {roles && (
        <>
          <label>
            导演接口协议
            <select
              disabled={busy}
              value={roles.protocol}
              onChange={(e) =>
                setRoles({
                  ...roles,
                  protocol: e.target.value as typeof roles.protocol,
                })
              }
            >
              <option value="chat-completions">Chat Completions</option>
              <option value="responses">
                Responses（gpt-6.1-sol 工具调用）
              </option>
            </select>
          </label>
          {roles.protocol === "responses" && (
            <p className="notice">
              使用 Responses 的工具调用与加密上下文续接，输出上限由每次运行的
              Token
              额度控制。保存配置不会发起请求；中转服务的实际兼容性需要单独验收。
            </p>
          )}
          <div className="director-role-grid">
            {(["director", "author", "reviewer"] as const).map((role) => (
              <div key={role}>
                <label>
                  {role === "director"
                    ? "导演模型"
                    : role === "author"
                      ? "画面作者模型"
                      : "视觉检查模型"}
                  <input
                    disabled={busy}
                    value={roles[role].model}
                    maxLength={200}
                    placeholder="引用文本服务模型"
                    onChange={(e) =>
                      setRoles({
                        ...roles,
                        [role]: { ...roles[role], model: e.target.value },
                      })
                    }
                  />
                </label>
                <label>
                  {{director:'导演',author:'画面作者',reviewer:'视觉检查'}[role]}思考强度（Chat Completions）
                  <select aria-label={`${{director:'导演',author:'画面作者',reviewer:'视觉检查'}[role]}思考强度（Chat Completions）`}
                    disabled={busy} value={roles[role].reasoningEffort ?? ''}
                    onChange={e=>setRoles({...roles,[role]:{...roles[role],reasoningEffort:(e.target.value || undefined) as typeof roles[typeof role]['reasoningEffort']}})}>
                    <option value="">服务默认（不发送参数）</option>
                    <option value="none">关闭额外思考</option>
                    <option value="low">低</option>
                    <option value="medium">中</option>
                    <option value="high">高</option>
                  </select>
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={roles[role].tools}
                    onChange={(e) =>
                      setRoles({
                        ...roles,
                        [role]: { ...roles[role], tools: e.target.checked },
                      })
                    }
                  />
                  服务文档支持工具调用
                </label>
                {role === "reviewer" && (
                  <label className="check">
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={roles.reviewer.vision}
                      onChange={(e) =>
                        setRoles({
                          ...roles,
                          reviewer: {
                            ...roles.reviewer,
                            vision: e.target.checked,
                          },
                        })
                      }
                    />
                    服务文档支持图片输入（尚未实测）
                  </label>
                )}
              </div>
            ))}
          </div>
          <p className="muted">思考强度分别用于导演、画面作者及视觉检查，需服务支持 reasoning_effort。长思考可能占满输出额度；切换后应从当前版本新建制作，原记录保留。其他协议请选择服务默认。</p>
          {roles.protocol !== "responses" && (
            <label>
              服务支持的输出限制字段
              <select
                disabled={busy}
                value={roles.tokenParameter}
                onChange={(e) =>
                  setRoles({
                    ...roles,
                    tokenParameter: e.target
                      .value as typeof roles.tokenParameter,
                  })
                }
              >
                <option value="max_completion_tokens">
                  max_completion_tokens
                </option>
                <option value="max_tokens">max_tokens（旧兼容服务）</option>
              </select>
            </label>
          )}
          <p className="muted">
            能力勾选是你的配置声明，不代表接口已验证。不同角色使用不同模型时，费用显示未知。截图质检只需图片输入与 JSON 输出，不要求工具调用；开启任务后才发送本页截图、旁白和引用资料。
          </p>
          <button disabled={busy} onClick={() => void save()}>
            {busy ? "保存中…" : "保存导演角色"}
          </button>
        </>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
