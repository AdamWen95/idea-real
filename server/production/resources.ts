import { randomUUID } from "node:crypto";
import { monitorEventLoopDelay } from "node:perf_hooks";
import type { VisualRenderer } from "../visuals/render.js";
import { runtimeConfig } from "../sandbox/config.js";
import { executeSandbox } from "../sandbox/execute.js";
import { docker } from "../sandbox/docker.js";
import { SandboxRequest } from "../../shared/sandbox.js";
export async function benchmarkResources(renderer: VisualRenderer) {
  return renderer.sandbox.benchmark(async () => {
    const config = await runtimeConfig(),
      info = await docker([
        "--context",
        config.context,
        "info",
        "--format",
        "{{json .NCPU}} {{json .MemTotal}}",
      ]),
      [cpus, memory] = info.stdout.trim().split(/\s+/).map(Number),
      lag = monitorEventLoopDelay({ resolution: 10 });
    lag.enable();
    const input = SandboxRequest.parse({
      source: `export function render(d,t){d.clear();d.text('并行资源基准',120,140,{size:52});for(let i=0;i<80;i++){const x=100+i%10*170,y=240+Math.floor(i/10)*80;d.rect(x,y,140,55,{fill:d.theme.colors.panel});d.text(String(i),x+20,y+40,{size:30});}}`,
      times: Array.from({ length: 8 }, (_, i) => i / 2),
      seed: 17,
      render: {
        width: 960,
        height: 540,
        style: "tech",
        components: [],
        images: [],
      },
    });
    const owner = "bench-" + randomUUID(),
      signal = new AbortController().signal;
    const run = () => executeSandbox(config, input, [], { owner, signal });
    const t = Date.now();
    await run();
    await run();
    const serialMs = Date.now() - t,
      start = Date.now();
    const pair = await Promise.all([run(), run()]);
    const parallelMs = Date.now() - start;
    lag.disable();
    const maxLagMs = lag.max / 1e6,
      passed =
        cpus >= 4 &&
        memory >= 12 * 1024 ** 3 &&
        parallelMs < serialMs * 1.4 &&
        maxLagMs < 500 &&
        pair.every((p) => p.frames.length === 8);
    const result = {
      checkedAt: new Date().toISOString(),
      runtimeId: config.imageId,
      cpus,
      memoryBytes: memory,
      serialMs,
      parallelMs,
      maxEventLoopDelayMs: maxLagMs,
      maxContainerMemoryBytes: 2 * 4 * 1024 ** 3,
      maxContainerCpus: 4,
      passed,
      maxParallel: passed ? 2 : 1,
    };
    renderer.store.setSetting("sandbox.parallel", result);
    renderer.sandbox.previewConcurrency = result.maxParallel;
    return result;
  });
}
