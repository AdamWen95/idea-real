import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Store } from "../../server/store.js";
import { ProviderSchema } from "../../shared/schema.js";
import { exampleProject } from "../../shared/example.js";
export function fixture() {
  const root = mkdtempSync(join(tmpdir(), "ideareel-agent-"));
  const store = new Store(root);
  store.setSetting("providers", {
    text: ProviderSchema.parse({
      enabled: true,
      baseUrl: "http://127.0.0.1:9/v1",
      model: "fixture",
    }),
    speech: ProviderSchema.parse({}),
  });
  store.setSetting("director.roles", {
    director: { model: "", tools: true },
    author: { model: "", tools: true },
    reviewer: { model: "", tools: false, vision: false },
    tokenParameter: "max_completion_tokens",
  });
  const project = store.create(exampleProject());
  return {
    store,
    project,
    clean: () => {
      store.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
export const brief = {
  audience: "初学者",
  conclusion: "理解缓存",
  duration: 60,
  style: "简明图解",
  constraints: "不能编造数字",
  assetIds: [],
};
export const tool = (name: string, args: unknown) => ({
  choices: [
    {
      message: {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: crypto.randomUUID(),
            type: "function",
            function: { name, arguments: JSON.stringify(args) },
          },
        ],
      },
    },
  ],
});
