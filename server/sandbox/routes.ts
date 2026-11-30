import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Id } from "../../shared/schema.js";
import { sandboxFixtures } from "../../shared/sandbox-fixtures.js";
import { cueTrack } from "../cues.js";
import type { SandboxService } from "./service.js";
export function sandboxRoutes(app: FastifyInstance, service: SandboxService) {
  app.get("/api/sandbox/status", () => service.status());
  app.get("/api/sandbox/fixtures", async () => sandboxFixtures);
  app.get("/api/sandbox/runs", async () => service.records.list());
  app.post("/api/sandbox/runs", (req) => service.create(req.body));
  app.get("/api/sandbox/runs/:id", async (req) => {
    const { id } = z.object({ id: Id }).parse(req.params);
    return {
      run: service.records.get(id),
      steps: service.records.steps(id),
      artifacts: service.records.artifacts(id),
    };
  });
  app.post("/api/sandbox/runs/:id/cancel", async (req) =>
    service.cancel(z.object({ id: Id }).parse(req.params).id),
  );
  app.get("/api/sandbox/runs/:id/artifacts/:artifactId", async (req, reply) => {
    const { id, artifactId } = z
      .object({ id: Id, artifactId: Id })
      .parse(req.params);
    const { artifact, bytes } = await service.artifact(id, artifactId);
    return reply
      .type(artifact.kind === "frame" ? "image/png" : "application/json")
      .send(bytes);
  });
  app.get("/api/projects/:id/cues", async (req) =>
    cueTrack(service.store.project(z.object({ id: Id }).parse(req.params).id)),
  );
}
