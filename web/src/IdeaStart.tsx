import { useRef, useState } from "react";
import { api } from "./api.js";
import type { Project } from "../../shared/schema.js";
export function IdeaStart({ onCreated }: { onCreated: (p: Project) => void }) {
  const [idea, setIdea] = useState(""),
    [title, setTitle] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const request = useRef({ id: crypto.randomUUID(), input: "" }),
    gate = useRef(false);
  return (
    <section className="director-card">
      <h2>从一个想法开始</h2>
      <label>
        想讲什么
        <textarea
          aria-label="视频想法"
          value={idea}
          maxLength={50000}
          rows={5}
          disabled={busy}
          onChange={(e) => setIdea(e.target.value)}
          placeholder="例如：用排队取号和叠盘子，给初学者讲清队列与栈的区别。"
        />
      </label>
      <label>
        项目名称（可选）
        <input
          value={title}
          maxLength={100}
          disabled={busy}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      <button
        disabled={busy || !idea.trim()}
        onClick={() =>
          void (async () => {
            if (gate.current) return;
            gate.current = true;
            setBusy(true);
            setError("");
            try {
              const input = JSON.stringify({ idea, title });
              if (request.current.input !== input)
                request.current = { id: crypto.randomUUID(), input };
              const p = await api<Project>("/api/projects", "POST", {
                requestId: request.current.id,
                title: title.trim() || idea.trim().slice(0, 35),
                idea,
              });
              onCreated(p);
              request.current = { id: crypto.randomUUID(), input: "" };
              setIdea("");
              setTitle("");
            } catch (e) {
              setError((e as Error).message);
            } finally {
              gate.current = false;
              setBusy(false);
            }
          })()
        }
      >
        下一步：制作要求与调用预算
      </button>
      <p className="muted">
        此步只在本地保存想法，不调用模型。也可以在下方继续已有项目。
      </p>
    </section>
  );
}
