import { runtimeHash as computeRuntimeHash } from "./runtime-hash.mjs";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { build as bundle } from "esbuild";
const root = resolve(".");
const build = resolve(".local/sandbox-build");
await mkdir(build, { recursive: true });
const docker = (args) =>
  execFileSync("docker", args, {
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 2 * 1024 * 1024,
  }).trim();
const context = docker(["context", "show"]);
const info = JSON.parse(docker(["context", "inspect", context]))[0];
if (!info.Endpoints?.docker?.Host?.startsWith("npipe://"))
  throw Error("Only a local Windows Docker engine is supported");
const base =
  "mcr.microsoft.com/playwright@sha256:7852dc5a7d72f5fe458a597d690f6c42fbc8e9e26ddfa95f8e6ef552558d9bbf";
if (
  JSON.parse(
    await readFile("node_modules/playwright-core/package.json", "utf8"),
  ).version !== "1.64.1"
)
  throw Error("Expected playwright-core 1.64.1");
await cp("sandbox/Dockerfile", join(build, "Dockerfile"));
await cp("sandbox/runtime", join(build, "runtime"), { recursive: true });
await bundle({
  entryPoints: ["sandbox/runtime/sdk.mjs"],
  outfile: join(build, "runtime/sdk.bundle.mjs"),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "chrome130",
});
await cp("node_modules/playwright-core", join(build, "playwright-core"), {
  recursive: true,
});
await writeFile(join(build, ".dockerignore"), "**/.git\n**/.env*\n");
const result = spawnSync(
  "docker",
  [
    "--context",
    context,
    "build",
    "--label",
    "cn.ideareel.runtime=phase3",
    "-t",
    "ideareel-sandbox:phase5",
    build,
  ],
  { stdio: "inherit", windowsHide: true },
);
if (result.status !== 0) process.exit(result.status ?? 1);
const imageId = docker([
  "--context",
  context,
  "image",
  "inspect",
  "ideareel-sandbox:phase5",
  "--format",
  "{{.Id}}",
]);
const seccompHash = createHash("sha256")
  .update(await readFile("sandbox/seccomp.json"))
  .digest("hex");
const runtimeHash = await computeRuntimeHash();
await mkdir(".local/sandbox", { recursive: true });
await writeFile(
  ".local/sandbox/runtime.json",
  JSON.stringify(
    {
      imageId,
      base,
      context,
      seccompHash,
      runtimeHash,
      sdkVersion: "phase5-sdk-1",
      builtAt: new Date().toISOString(),
    },
    null,
    2,
  ),
);
console.log(JSON.stringify({ imageId, context, sdkVersion: "phase5-sdk-1" }));
