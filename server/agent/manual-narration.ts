import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DirectorRecords } from "./records.js";
import { applyTool } from "./operations.js";
import { AppError } from "../errors.js";
import { toolSchemas } from "./tools.js";
export function saveManualNarration(
  records: DirectorRecords,
  id: string,
  version: number,
  input: unknown,
) {
  const r = records.check(id, version);
  if (
    ![
      "ready",
      "paused",
      "awaiting_user",
      "failed",
      "budget_exhausted",
    ].includes(r.status) ||
    r.phase !== "narration" ||
    !r.approvedProposalId
  )
    throw new AppError(409, "请先进入已确认分镜的旁白修订阶段。");
  const data = toolSchemas.submit_narration.parse(input);
  const p = records.store.project(r.projectId);
  if (p.revision !== r.projectRevision)
    throw new AppError(409, "项目版本已变化，人工草稿未覆盖新内容。");
  const folder = join(records.store.root, "revisions", p.id);
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, `${p.revision}-${randomUUID()}.json`),
    JSON.stringify(p),
    { flag: "wx" },
  );
  return records.transaction(() => {
    const { run } = applyTool(records, r, {
      id: randomUUID(),
      type: "function",
      function: { name: "submit_narration", arguments: JSON.stringify(data) },
    });
    const saved = records.save({
      ...run,
      status: "ready",
      stopAfterNarration: true,
      message: "人工旁白已保存，继续只制作本地配音并校验时长。",
      messages: [
        ...run.messages,
        {
          role: "user",
          content: JSON.stringify({
            manualNarration: data.scenes,
            note: "用户明确人工修订，非模型调用；以当前项目为准。",
          }),
        },
      ],
    });
    records.event(
      id,
      "manual_narration",
      "人工修订旁白已保存；未调用模型，原稿和未变更页音频保留。",
    );
    return saved;
  });
}
