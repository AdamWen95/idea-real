import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { Id } from "../../shared/schema.js";
import { CueEdit } from "../../shared/narration.js";
import { AnimationActions, resolveAnimations } from "../../shared/animation.js";
import { timeline, subtitles } from "../../shared/domain.js";
import { NarrationRepository } from "./repository.js";
import type { VisualRenderer } from "../visuals/render.js";
import { localCues } from "../visuals/fingerprint.js";
import { AppError } from "../errors.js";
export function narrationRoutes(
  app: FastifyInstance,
  renderer: VisualRenderer,
) {
  const repo = new NarrationRepository(renderer.store),
    params = (value: unknown) => z.object({ id: Id, sceneId: Id }).parse(value);
  const version = z
    .object({
      revision: z.number().int().positive(),
      version: z.number().int().positive(),
    })
    .strict();
  app.get("/api/projects/:id/narration/:sceneId", async (req) => {
    const { id, sceneId } = params(req.params),
      track = repo.get(id, sceneId),
      p = renderer.store.project(id),
      entry = timeline(p.scenes).find((e) => e.scene.id === sceneId)!;
    const visual = renderer.repo
        .project(id)
        .scenes.find((s) => s.head.sceneId === sceneId)!,
      timings = localCues(p, sceneId);
    const resolved = resolveAnimations(
      visual.draft.actions ?? [],
      timings,
      entry.durationSamples / 1600,
    );
    return {
      track,
      projectRevision: p.revision,
      startSample: entry.startSample,
      durationSamples: entry.durationSamples,
      timings,
      program: visual.draft,
      head: visual.head,
      acceptedId: visual.accepted?.id,
      resolved,
      estimatedCaptions: subtitles([entry.scene]).some(
        (c) => c.precision === "estimated-within-cue",
      ),
    };
  });
  app.put("/api/projects/:id/narration/:sceneId", async (req) => {
    const { id, sceneId } = params(req.params),
      {
        revision,
        version: v,
        cues,
      } = version
        .extend({ cues: z.array(CueEdit).min(1).max(160) })
        .parse(req.body);
    return repo.edit(id, sceneId, revision, v, cues);
  });
  app.post("/api/projects/:id/narration/:sceneId/upgrade", async (req) => {
    const { id, sceneId } = params(req.params),
      { revision, version: v } = version.parse(req.body);
    return repo.upgrade(id, sceneId, revision, v);
  });
  app.post("/api/projects/:id/narration/:sceneId/retime", async (req) => {
    const { id, sceneId } = params(req.params),
      { revision, headVersion, programId, actions } = z
        .object({
          revision: z.number().int().positive(),
          headVersion: z.number().int().positive(),
          programId: Id,
          actions: AnimationActions.optional(),
        })
        .strict()
        .parse(req.body);
    if (renderer.store.project(id).revision !== revision)
      throw new AppError(409, "项目已变化。", "REVISION_CONFLICT");
    return renderer.repo.retime(id, sceneId, headVersion, programId, actions);
  });
}
