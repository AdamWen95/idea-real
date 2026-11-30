import { z } from "zod";
import { randomUUID } from "node:crypto";
import { Id } from "../shared/schema.js";
import { exampleProject } from "../shared/example.js";
import { creationDefaults } from "./creation-defaults.js";
import { transaction } from "./visuals/initialize.js";
import { digest } from "./visuals/fingerprint.js";
import { AppError } from "./errors.js";
import type { Store } from "./store.js";
export function createProject(store: Store, value: unknown) {
  const body = z
    .object({
      example: z.boolean().optional(),
      title: z.string().max(100).optional(),
      idea: z.string().max(50000).optional(),
      requestId: Id.optional(),
    })
    .strict()
    .parse(value);
  return transaction(store.db, () => {
    const key = body.requestId
        ? `project-request.${body.requestId}`
        : undefined,
      prior = key
        ? store.setting<{ projectId: string; hash: string }>(key)
        : undefined;
    if (prior) {
      if (prior.hash !== digest(body))
        throw new AppError(409, "此创建请求已经使用，请刷新后重新创建。");
      return store.project(prior.projectId);
    }
    const p = body.example
      ? store.create(exampleProject(), true)
      : store.create({
          title: body.title || "未命名知识视频",
          idea: body.idea ?? "",
          speech: {
            mode: creationDefaults(store).speechMode,
            voice: "",
            rate: 0,
          },
          scenes: [
            { id: randomUUID(), kind: "title", title: "从一个想法开始" },
          ],
        });
    if (key) store.setSetting(key, { projectId: p.id, hash: digest(body) });
    return p;
  });
}
