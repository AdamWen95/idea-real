import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ProductionService } from "./service.js";
import { benchmarkResources } from "./resources.js";
import { Id } from "../../shared/schema.js";
import { OutputRate } from "../../shared/output-pace.js";
const Version = z.object({ version: z.number().int().positive() });
export function productionRoutes(
  app: FastifyInstance,
  service: ProductionService,
) {
  const id = (x: unknown) => z.object({ id: Id }).parse(x).id;
  app.get("/api/projects/:id/production", async (req) =>
    service.records.list(id(req.params)),
  );
  app.post("/api/projects/:id/production", async (req) =>
    service.create(id(req.params), req.body),
  );
  app.get(
    "/api/production/resources",
    async () =>
      service.store.setting("sandbox.parallel") ?? {
        passed: false,
        maxParallel: 1,
      },
  );
  app.post("/api/production/resources", async () =>
    benchmarkResources(service.renderer),
  );
  app.get("/api/production/:id", async (req) => service.detail(id(req.params)));
  app.post("/api/production/:id/start", async (req) => {
    const x = Version.extend({
      acknowledgeUncertain: z.boolean().optional(),
      feedback: z.string().max(3000).optional(),
    })
      .strict()
      .parse(req.body);
    return service.start(
      id(req.params),
      x.version,
      x.acknowledgeUncertain,
      x.feedback,
    );
  });
  app.post("/api/production/:id/approve", async (req) => {
    const x = Version.extend({ proposalId: Id }).strict().parse(req.body);
    return service.approve(id(req.params), x.version, x.proposalId);
  });
  app.post("/api/production/:id/pause", async (req) =>
    service.pause(id(req.params)),
  );
  app.post("/api/production/:id/recheck", async (req) => {
    const x = Version.extend({ sceneId: Id }).strict().parse(req.body);
    return service.actions.recheckPage(id(req.params), x.version, x.sceneId);
  });
  app.post("/api/production/:id/cancel", async (req) =>
    service.pause(id(req.params), true),
  );
  app.post("/api/production/:id/budget", async (req) => {
    const x = Version.extend({ budget: z.unknown() }).strict().parse(req.body);
    return service.budget(id(req.params), x.version, x.budget);
  });
  app.post("/api/production/:id/export", async (req) => {
    const x = Version.extend({
      watched: z.literal(true),
      note: z.string().trim().min(1).max(2000),
      playbackRate: OutputRate,
    })
      .strict()
      .parse(req.body);
    return service.reviewAndExport(
      id(req.params),
      x.version,
      x.note,
      x.playbackRate,
    );
  });
  app.get("/api/production/:id/events", async (req, reply) => {
    const key = id(req.params);
    service.records.get(key);
    let cursor = Number(req.headers["last-event-id"] ?? 0);
    if (!Number.isSafeInteger(cursor) || cursor < 0) cursor = 0;
    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
      Connection: "keep-alive",
    });
    const send = (changed = key) => {
      if (changed !== key || reply.raw.destroyed) return;
      for (const e of service.records.history(key, cursor)) {
        reply.raw.write(`id: ${e.sequence}\ndata: ${JSON.stringify(e)}\n\n`);
        cursor = e.sequence;
      }
    };
    send();
    service.records.events.on("change", send);
    const timer = setInterval(() => reply.raw.write(": heartbeat\n\n"), 15000);
    reply.raw.on("close", () => {
      clearInterval(timer);
      service.records.events.off("change", send);
    });
  });
}
