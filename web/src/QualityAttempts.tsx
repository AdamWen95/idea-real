import type { QualityAttempt } from "../../shared/quality.js";
export function QualityAttempts({ attempts }: { attempts: QualityAttempt[] }) {
  if (!attempts.length) return null;
  const status = {
    started: "已发起",
    completed: "已收到响应",
    failed: "失败",
    uncertain: "结果不明",
  };
  return (
    <details>
      <summary>查看调用记录（核对服务账单）</summary>
      <ul className="quality-issues">
        {attempts.map((a) => (
          <li key={a.id}>
            <p>
              {new Date(a.createdAt).toLocaleString()} ·{" "}
              {a.role === "reviewer" ? "截图评审" : "页面修复"} · {a.model} ·{" "}
              {status[a.status]}
            </p>
            <p>
              请求 ID：{a.requestId ?? "服务未返回"}；输入{" "}
              {a.inputTokens ?? "未知"} / 输出 {a.outputTokens ?? "未知"}{" "}
              Token；{a.errorCode ?? "已记录"}。
            </p>
          </li>
        ))}
      </ul>
    </details>
  );
}
