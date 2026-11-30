import type { QualityReport, QualityIssue } from "../../shared/quality.js";
export function contentGuard(
  before: QualityReport,
  after: QualityReport,
): QualityIssue[] {
  const visible = new Set(
    after.frames.flatMap((f) =>
      f.metrics
        .filter(
          (n) =>
            n.kind === "text" &&
            n.role !== "decoration" &&
            n.opacity >= 0.5 &&
            n.x >= 0 &&
            n.y >= 0 &&
            n.x + n.width <= 1921 &&
            n.y + n.height <= 941 &&
            !n.clipped,
        )
        .map((n) => String(n.text).replace(/\s/g, "")),
    ),
  );
  const missing = before.content.filter(
    (t) => t.trim() && !visible.has(t.replace(/\s/g, "")),
  );
  const originalExemptions = new Set(
    before.frames.flatMap((f) =>
      f.metrics
        .filter((n) => n.allowClip || n.allowOverlap || n.role === "decoration")
        .map((n) => String(n.elementId)),
    ),
  );
  const newExemptions = after.frames
    .flatMap((f) => f.metrics)
    .some(
      (n) =>
        (n.allowClip || n.allowOverlap || n.role === "decoration") &&
        !originalExemptions.has(String(n.elementId)),
    );
  return [
    ...(missing.length
      ? [
          {
            code: "CONTENT_REMOVED",
            category: "content" as const,
            severity: "error" as const,
            message: `修复后未清晰显示原有文字：${missing.slice(0, 5).join("、")}。停止自动修复，需人工核实。`,
          },
        ]
      : []),
    ...(newExemptions
      ? [
          {
            code: "CONTENT_EXEMPTION",
            category: "content" as const,
            severity: "error" as const,
            message:
              "修复新增了忽略重叠、裁切或装饰标记，需人工核实，不能用它绕过错误。",
          },
        ]
      : []),
  ];
}
