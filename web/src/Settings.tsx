import { useEffect, useState } from "react";
import { api } from "./api.js";
import type { ProviderConfig } from "../../shared/schema.js";
import { DirectorRoles } from "./DirectorRoles.js";
import { CreationPreferences } from "./CreationPreferences.js";
type ViewConfig = ProviderConfig & {
  protocol?: "openai-speech" | "dashscope";
  hasKey: boolean;
  apiKey?: string;
  clearKey?: boolean;
};
export function Settings() {
  const [data, setData] = useState<{ text: ViewConfig; speech: ViewConfig }>();
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    api<{ text: ViewConfig; speech: ViewConfig }>("/api/settings")
      .then(setData)
      .catch((e) => setError(e.message));
  }, []);
  const save = async () => {
    if (!data) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const clean = Object.fromEntries(
        Object.entries(data).map(([k, { hasKey, ...v }]) => [k, v]),
      );
      setData(await api("/api/settings", "PUT", clean));
      setMessage("设置已保存，密钥已加密保存在当前 Windows 用户下。");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="settings-page">
      <div className="eyebrow">WORKSPACE SETTINGS</div>
      <h1>让你的模型，加入创作</h1>
      <p className="lead">
        服务地址、模型和音色由你选择。保存设置不会发起模型调用。
      </p>
      <div className="notice">
        云端编导会接收项目文字与提取的资料；云端配音会接收旁白。原始文件保存在本机。
      </div>
      {error && (
        <p role="alert" className="error-box">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="success-box">
          {message}
        </p>
      )}
      {!data ? (
        <p>正在读取设置…</p>
      ) : (
        <div className="provider-grid">
          {(["text", "speech"] as const).map((kind) => {
            const config = data[kind];
            const change = (v: Partial<ViewConfig>) =>
              setData({ ...data, [kind]: { ...config, ...v } });
            return (
              <section className="provider-card" key={kind}>
                <div className="card-heading">
                  <div>
                    <span className="step-number">
                      {kind === "text" ? "01" : "02"}
                    </span>
                    <h2>{kind === "text" ? "文本模型" : "云端配音"}</h2>
                  </div>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={config.enabled}
                      onChange={(e) => change({ enabled: e.target.checked })}
                    />
                    启用
                  </label>
                </div>
                <p className="muted">
                  {kind === "text"
                    ? "Chat Completions 兼容协议"
                    : config.protocol === "dashscope"
                      ? "阿里云百炼 Qwen-TTS · 中文旁白"
                      : "Speech 兼容协议 · 本地配音不需要此配置"}
                </p>
                {kind === "speech" && (
                  <>
                    <label>
                      配音服务
                      <select
                        aria-label="配音服务"
                        value={config.protocol ?? "openai-speech"}
                        onChange={(e) =>
                          change({
                            protocol: e.target.value as ViewConfig["protocol"],
                            enabled: false,
                            baseUrl: "",
                            model: "",
                            voice: "",
                            inputPrice: null,
                            outputPrice: null,
                            apiKey: "",
                            clearKey: config.hasKey,
                          })
                        }
                      >
                        <option value="openai-speech">Speech 兼容接口</option>
                        <option value="dashscope">阿里云百炼 Qwen-TTS</option>
                      </select>
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        change({
                          protocol: "dashscope",
                          enabled: false,
                          baseUrl: "https://dashscope.aliyuncs.com/api/v1",
                          model: "qwen3-tts-flash",
                          voice: "Cherry",
                          currency: "CNY",
                          inputPrice: 80,
                          outputPrice: null,
                          apiKey: "",
                          clearKey: config.hasKey,
                        })
                      }
                    >
                      填入芊悦配置（北京）
                    </button>
                    {config.protocol === "dashscope" && (
                      <p className="muted">
                        使用阿里云百炼北京地域的 Key，不能使用 Modex
                        Key。保存配置不产生调用。官方原价约0.8元/万字符，下面按80元/百万字符填写；实际以账单为准。单句最多600字符。
                        <a
                          href="https://help.aliyun.com/zh/model-studio/get-api-key"
                          target="_blank"
                          rel="noreferrer"
                        >
                          {" "}
                          获取百炼 Key ↗
                        </a>
                      </p>
                    )}
                  </>
                )}
                <label>
                  API 基础地址
                  <input
                    value={config.baseUrl}
                    placeholder="https://你的服务地址/v1"
                    onChange={(e) => change({ baseUrl: e.target.value })}
                  />
                </label>
                <label>
                  模型名称
                  <input
                    value={config.model}
                    placeholder="填写服务支持的模型 ID"
                    onChange={(e) => change({ model: e.target.value })}
                  />
                </label>
                {kind === "speech" && (
                  <label>
                    音色 ID
                    <input
                      value={config.voice}
                      placeholder="填写服务支持的音色 ID"
                      onChange={(e) => change({ voice: e.target.value })}
                    />
                  </label>
                )}
                <label>
                  API Key{" "}
                  <small>
                    {config.hasKey ? "已有加密密钥；留空保留" : "尚未设置"}
                  </small>
                  <input
                    aria-label={
                      kind === "speech"
                        ? "云端配音 API Key"
                        : "文本模型 API Key"
                    }
                    type="password"
                    autoComplete="new-password"
                    value={config.apiKey ?? ""}
                    placeholder="仅保存在本机，不会回显"
                    onChange={(e) =>
                      change({ apiKey: e.target.value, clearKey: false })
                    }
                  />
                </label>
                {config.hasKey && (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={config.clearKey ?? false}
                      onChange={(e) => change({ clearKey: e.target.checked })}
                    />
                    删除已保存的密钥
                  </label>
                )}
                <div className="two-cols">
                  <label>
                    {kind === "text" ? "输入 / 百万 Token" : "配音 / 百万字符"}
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={config.inputPrice ?? ""}
                      placeholder="留空显示未知"
                      onChange={(e) =>
                        change({
                          inputPrice:
                            e.target.value === ""
                              ? null
                              : Number(e.target.value),
                        })
                      }
                    />
                  </label>
                  <label>
                    计价币种
                    <select
                      value={config.currency}
                      onChange={(e) =>
                        change({ currency: e.target.value as "USD" | "CNY" })
                      }
                    >
                      <option value="USD">USD</option>
                      <option value="CNY">CNY</option>
                    </select>
                  </label>
                </div>
                {kind === "text" && (
                  <label>
                    输出 / 百万 Token
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={config.outputPrice ?? ""}
                      placeholder="留空显示未知"
                      onChange={(e) =>
                        change({
                          outputPrice:
                            e.target.value === ""
                              ? null
                              : Number(e.target.value),
                        })
                      }
                    />
                  </label>
                )}
              </section>
            );
          })}
        </div>
      )}
      <button
        className="primary"
        disabled={busy || !data}
        onClick={() => void save()}
      >
        {busy ? "保存中…" : "保存服务设置"}
      </button>
      <p className="muted hint">
        未启用服务时不会调用。执行失败不会自动重发；费用是按填写价格估算，不代表账单。
      </p>
      <CreationPreferences />
      <DirectorRoles />
    </main>
  );
}
