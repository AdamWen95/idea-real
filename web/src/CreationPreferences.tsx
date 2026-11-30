import { useEffect, useState } from "react";
import { api } from "./api.js";
import type { CreationDefaultsValue } from "../../shared/creation-defaults.js";

export function CreationPreferences() {
  const [value, setValue] = useState<CreationDefaultsValue>(),
    [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    void api<CreationDefaultsValue>("/api/creation-defaults")
      .then(setValue)
      .catch((e) => setError(e.message));
  }, []);
  const save = async () => {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      setValue(await api("/api/creation-defaults", "PUT", value));
      setMessage("默认声音方式和节奏已保存，新项目会沿用。");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="provider-card">
      <h2>以后制作的默认设置</h2>
      {error && (
        <p role="alert" className="error-box">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {value ? (
        <>
          <label>
            新项目默认配音方式
            <select
              aria-label="新项目默认配音方式"
              value={value.speechMode}
              onChange={(e) =>
                setValue({
                  ...value,
                  speechMode: e.target.value as "local" | "cloud",
                })
              }
            >
              <option value="local">Windows本地语音</option>
              <option value="cloud">使用上方云端服务的音色</option>
            </select>
          </label>
          <label>
            默认成片节奏
            <select
              aria-label="默认成片节奏"
              value={value.playbackRate}
              onChange={(e) =>
                setValue({
                  ...value,
                  playbackRate: Number(
                    e.target.value,
                  ) as CreationDefaultsValue["playbackRate"],
                })
              }
            >
              <option value={1}>1倍</option>
              <option value={1.2}>1.2倍</option>
              <option value={1.25}>1.25倍</option>
            </select>
          </label>
          <p className="muted">
            保存偏好不会发起调用。云端配音由你在工作台确认分镜后制作，再继续整片制作；AI导演的自动配音目前仅支持本地方式。
          </p>
          <button disabled={busy} onClick={() => void save()}>
            {busy ? "保存中…" : "保存默认设置"}
          </button>
        </>
      ) : (
        !error && <p>正在读取默认设置…</p>
      )}
    </section>
  );
}
