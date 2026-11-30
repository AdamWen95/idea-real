import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { QualityService } from "./service.js";
import { Id } from "../../shared/schema.js";
export function qualityRoutes(app: FastifyInstance, service: QualityService) {
  const id = (p: unknown) => z.object({ id: Id }).parse(p).id;
  app.get("/api/projects/:id/quality", async (req) => {
    const p = id(req.params);
    service.store.project(p);
    return service.records.list(p);
  });
  app.post("/api/projects/:id/quality", async (req) =>
    service.create(id(req.params), req.body),
  );
  app.get("/api/quality/:id", async (req) => {
    const key = id(req.params);
    return {
      run: service.records.get(key),
      attempts: service.records.attempts(key),
      events: service.records.history(key),
    };
  });
  app.post("/api/quality/:id/start", async (req) => {
    const body = z
      .object({
        version: z.number().int().positive(),
        acknowledgeUncertain: z.boolean().optional(),
      })
      .strict()
      .parse(req.body);
    return service.start(
      id(req.params),
      body.version,
      body.acknowledgeUncertain,
    );
  });
  app.post("/api/quality/:id/cancel", async (req) =>
    service.cancel(id(req.params)),
  );
  app.get("/api/quality/:id/events", async (req, reply) => {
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
      for (const event of service.records.history(key, cursor)) {
        reply.raw.write(
          `id: ${event.sequence}\ndata: ${JSON.stringify(event)}\n\n`,
        );
        cursor = event.sequence;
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
