import { parsers } from "prettier/plugins/acorn";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { QualityIssue } from "../../shared/quality.js";
import { sdkTypes } from "./sdk-types.js";
const exec = promisify(execFile);
// TS 7 removed the old compiler API; use the installed, pinned CLI.
export async function inspectCode(
  source: string,
  assets: string[],
  components: string[],
): Promise<QualityIssue[]> {
  const issues: QualityIssue[] = [];
  let ast: any;
  try {
    ast = await parsers.acorn.parse(source, {} as any);
  } catch {
    return [
      {
        code: "CODE_SYNTAX",
        category: "code",
        severity: "error",
        message: "绘图代码存在语法错误。",
      },
    ];
  }
  const add = (n: any, message: string) =>
    issues.push({
      code: "CODE_CONTRACT",
      category: "code",
      severity: "error",
      message,
      line: source.slice(0, n.start).split("\n").length,
    });
  let render: any;
  function visit(n: any) {
    if (!n || typeof n !== "object") return;
    if (
      n.type === "ImportDeclaration" ||
      n.type === "ImportExpression" ||
      n.type === "ExportAllDeclaration" ||
      (n.type === "ExportNamedDeclaration" && n.source)
    )
      add(n, "不允许外部导入或重新导出。");
    if (
      n.type === "ExportNamedDeclaration" &&
      n.declaration?.type === "FunctionDeclaration" &&
      n.declaration.id?.name === "render"
    )
      render = n;
    if (n.type === "CallExpression" && n.callee.type === "MemberExpression") {
      const name = n.callee.property.name,
        arg = n.arguments[0];
      if (
        ["image", "component"].includes(name) &&
        arg?.type === "Literal" &&
        !(name === "image" ? assets : components).includes(arg.value)
      )
        add(n, `${name === "image" ? "图片" : "组件"}引用未声明。`);
    }
    if (
      n.type === "Identifier" &&
      [
        "globalThis",
        "window",
        "document",
        "fetch",
        "XMLHttpRequest",
        "WebSocket",
        "eval",
        "Function",
        "Date",
        "performance",
        "crypto",
        "setTimeout",
        "setInterval",
        "Worker",
      ].includes(n.name)
    )
      add(n, "使用了绘图契约之外的环境或非确定性接口。");
    for (const [k, v] of Object.entries(n))
      if (!["comments", "tokens", "loc"].includes(k)) {
        if (Array.isArray(v)) v.forEach(visit);
        else if (v && typeof v === "object") visit(v);
      }
  }
  visit(ast);
  if (!render)
    issues.push({
      code: "RENDER_EXPORT",
      category: "code",
      severity: "error",
      message: "必须导出 render(d,t,v) 函数。",
    });
  if (issues.length) return issues.slice(0, 40);
  // Remove comments, including triple-slash references, JSDoc imports and suppressions.
  let clean = source;
  for (const c of [...(ast.comments ?? [])].sort(
    (a: any, b: any) => b.start - a.start,
  ))
    clean =
      clean.slice(0, c.start) +
      clean.slice(c.start, c.end).replace(/[^\r\n]/g, " ") +
      clean.slice(c.end);
  const annotation = render.declaration.params
    .map((p: any, i: number) =>
      p.type === "Identifier"
        ? `@param {${i === 0 ? "Drawing" : i === 1 ? "number" : "any"}} ${p.name}`
        : "",
    )
    .join(" ");
  clean =
    clean.slice(0, render.start) +
    `/** ${annotation} */ ` +
    clean.slice(render.start);
  const folder = await mkdtemp(join(tmpdir(), "ideareel-type-"));
  try {
    await Promise.all([
      writeFile(join(folder, "scene.js"), clean),
      writeFile(join(folder, "drawing.d.ts"), sdkTypes),
      writeFile(
        join(folder, "tsconfig.json"),
        JSON.stringify({
          compilerOptions: {
            allowJs: true,
            checkJs: true,
            noImplicitAny: false,
            noEmit: true,
            target: "es2023",
            lib: ["es2023"],
            types: [],
            skipLibCheck: true,
          },
          files: ["scene.js", "drawing.d.ts"],
        }),
      ),
    ]);
    let stdout = "";
    try {
      ({ stdout } = await exec(
        process.execPath,
        [
          join(
            dirname(
              fileURLToPath(import.meta.resolve("typescript/package.json")),
            ),
            "bin",
            "tsc",
          ),
          "--project",
          join(folder, "tsconfig.json"),
          "--pretty",
          "false",
        ],
        { windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024 },
      ));
    } catch (e) {
      const failure = e as { stdout?: string };
      if (!failure.stdout) throw e;
      stdout = failure.stdout;
    }
    for (const line of stdout.split(/\r?\n/)) {
      const m = line.match(/scene\.js\((\d+),\d+\): error TS\d+: (.+)/);
      if (m)
        issues.push({
          code: "CODE_TYPE",
          category: "code",
          severity: "error",
          message: m[2].slice(0, 500),
          line: Number(m[1]),
        });
    }
    if (stdout.trim() && !issues.length)
      throw Error("Type checker failed outside the scene");
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
  return issues.slice(0, 40);
}
