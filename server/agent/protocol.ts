import { z } from "zod";
import type { DirectorRun, DirectorMessage } from "../../shared/director.js";
import { toolDefinitions } from "./tools.js";
import { AppError } from "../errors.js";
import { drawingGuide, animationGuide,qualityDrawingGuide } from "../../shared/drawing-api.js";
import { styleAuthoringGuide } from "../../shared/style-packs/guides.js";
const WireId = z.string().regex(/^[\w-]{1,200}$/);
const Message = z.object({
  role: z.literal("assistant"),
  content: z.string().max(12000).nullable().default(null),
  tool_calls: z
    .array(
      z.object({
        id: WireId,
        type: z.literal("function"),
        function: z.object({
          name: z.string().max(64),
          arguments: z.string().max(100000),
        }),
      }),
    )
    .max(1)
    .optional(),
});
const ResponseItem = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("function_call"),
    id: WireId,
    call_id: WireId,
    name: z.string().max(64),
    arguments: z.string().max(100000),
    status: z.literal("completed"),
  }),
  z.object({
    type: z.literal("reasoning"),
    id: WireId,
    summary: z
      .array(
        z.object({
          type: z.literal("summary_text"),
          text: z.string().max(12000),
        }),
      )
      .max(32),
    encrypted_content: z.string().min(1).max(1000000),
  }),
  z.object({
    type: z.literal("message"),
    id: WireId,
    role: z.literal("assistant"),
    phase: z.enum(["commentary", "final_answer"]).nullable().optional(),
    status: z.literal("completed"),
    content: z
      .array(
        z.object({
          type: z.literal("output_text"),
          text: z.string().max(12000),
          annotations: z.array(z.unknown()).max(0),
        }),
      )
      .max(16),
  }),
]);
const Responses = z.object({
  object: z.literal("response"),
  id: WireId,
  status: z.literal("completed"),
  output: z.array(ResponseItem).min(1).max(32),
});
export function buildDirectorRequest(
  r: DirectorRun,
  model: string,
  context: unknown,
) {
  const style = (context as { visuals?: { filmKit?: { style?: string } } } | null)?.visuals?.filmKit?.style ?? "whiteboard";
  const messages: DirectorMessage[] = [
    ...r.messages,
    ...(r.phase === "visuals"
      ? [
          {
            role: "system" as const,
            content: drawingGuide + (r.animationRequired ? animationGuide : "") + qualityDrawingGuide + '\n' + styleAuthoringGuide(style, r.pipeline?.mode === 'planning') + (r.pipeline?.mode==='page'?'\n当前是整片编排的单页作者，只提交本页 submit_scene；检查、修复、接纳由编排器负责，不再调用request_preview/accept_scene/finish。':r.pipeline?.mode==='planning'?'\n当前只负责准备整片约定，请submit_filmkit后交由编排器制作各页。':''),
          },
        ]
      : []),
    ...(r.phase==='narration'&&r.narrationGuide?[{role:'system' as const,content:`旁白长度是本轮所有页面text合计的硬范围：至少${r.narrationGuide.minUnits??0}、最多${r.narrationGuide.maxUnits}个非空白字符，建议${r.narrationGuide.totalUnits}。这是全片合计，不是每页上限。请按current.narrationGuide.scenes.targetUnits分配，每页接近其目标；保留自然完整语句。`}]:[]),
    { role: "user", content: JSON.stringify({ current: context }) },
  ];
  const common = { model, tool_choice: "auto", parallel_tool_calls: false };
  const reasoningEffort = r.roles[r.phase === 'visuals' ? 'author' : 'director'].reasoningEffort;
  const tools = toolDefinitions(r);
  if (r.roles.protocol !== "responses") {
    // Some Chat templates accept exactly one initial system message. Keep the
    // instruction order and the user/tool history intact; adapt only the wire
    // request so persisted runs and the Responses protocol remain unchanged.
    const system = messages.filter((m) => m.role === "system");
    const ordered: DirectorMessage[] = [
      ...(system.length > 1
        ? [{ role: "system" as const, content: system.map((m) => m.content ?? "").join("\n\n") }]
        : system),
      ...messages.filter((m) => m.role !== "system"),
    ];
    return {
      suffix: "chat/completions",
      body: {
        ...common,
        messages: ordered.map(({ responseItems, ...m }) => m),
        tools,
        ...(reasoningEffort !== undefined ? {reasoning_effort:reasoningEffort} : {}),
        [r.roles.tokenParameter]: r.budget.maxOutputTokens,
      },
    };
  }
  const input: unknown[] = messages.flatMap((m): unknown[] => {
    if (m.role === "tool")
      return [
        {
          type: "function_call_output",
          call_id: m.tool_call_id,
          output: m.content ?? "",
        },
      ];
    if (m.role === "assistant" && m.responseItems) return m.responseItems;
    if (m.role === "assistant" && m.tool_calls?.length)
      throw new AppError(
        400,
        "该运行包含其他协议的历史，请新建导演运行。",
        "PROTOCOL_HISTORY",
      );
    return [{ role: m.role, content: m.content ?? "" }];
  });
  return {
    suffix: "responses",
    body: {
      ...common,
      input,
      tools: tools.map((t) => ({ type: "function", ...t.function })),
      max_output_tokens: r.budget.maxOutputTokens,
      store: false,
      include: ["reasoning.encrypted_content"],
    },
  };
}
export function directorUsage(data: unknown, responses: boolean) {
  const usage = z
    .object({
      usage: z
        .object({
          input_tokens: z.number().int().nonnegative().optional(),
          output_tokens: z.number().int().nonnegative().optional(),
          prompt_tokens: z.number().int().nonnegative().optional(),
          completion_tokens: z.number().int().nonnegative().optional(),
        })
        .optional(),
    })
    .safeParse(data);
  const u = usage.success ? usage.data.usage : undefined;
  return {
    input: responses ? u?.input_tokens : u?.prompt_tokens,
    output: responses ? u?.output_tokens : u?.completion_tokens,
  };
}
export function parseDirectorResponse(
  data: unknown,
  responses: boolean,
): DirectorMessage {
  if (!responses) {
    const result = z
      .object({
        choices: z
          .array(
            z.object({
              message: Message,
              finish_reason: z.string().optional(),
            }),
          )
          .length(1),
      })
      .safeParse(data);
    if (
      !result.success ||
      ["length", "content_filter"].includes(
        result.data.choices[0].finish_reason ?? "",
      )
    )
      throw new AppError(
        502,
        "模型返回的内容或工具协议无效、截断或过滤；每轮只支持一个工具。",
        "MODEL_INVALID",
      );
    return result.data.choices[0].message;
  }
  const result = Responses.safeParse(data);
  if (!result.success)
    throw new AppError(
      502,
      "Responses 返回未完成、拒绝、未知内容或缺少必要的加密推理上下文；未自动重试。",
      "MODEL_INVALID",
    );
  const items = result.data.output;
  const calls = items.filter((i) => i.type === "function_call");
  if (calls.length > 1 || new Set(items.map((i) => i.id)).size !== items.length)
    throw new AppError(
      502,
      "Responses 返回重复输出或多个工具调用；未执行。",
      "MODEL_INVALID",
    );
  const text = items
    .filter((i) => i.type === "message")
    .flatMap((i) => i.content.map((c) => c.text))
    .join("\n");
  if (text.length > 12000 || (!text.trim() && !calls.length))
    throw new AppError(
      502,
      "Responses 未返回可用文字或工具调用。",
      "MODEL_INVALID",
    );
  return {
    role: "assistant",
    content: text || null,
    tool_calls: calls.length
      ? calls.map((c) => ({
          id: c.call_id,
          type: "function",
          function: { name: c.name, arguments: c.arguments },
        }))
      : undefined,
    responseItems: items.map((i) =>
      i.type === "reasoning" ? { ...i, summary: [] } : i,
    ),
  };
}
