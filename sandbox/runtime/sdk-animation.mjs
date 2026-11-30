import { number, finite, bounds } from "./sdk-theme.mjs";
export function animationAPI(state, api, inputs, getTime) {
  if (!Array.isArray(inputs) || inputs.length > 64)
    throw Error("ANIMATION_LIMIT");
  const actions = new Map();
  for (const value of inputs) {
    if (
      !value ||
      typeof value.id !== "string" ||
      actions.has(value.id) ||
      typeof value.enabled !== "boolean"
    )
      throw Error("ANIMATION_INVALID");
    for (const edge of ["startFrame", "endFrame"]) {
      number(value[edge], 0, 9000, "animation frame");
      if (!Number.isInteger(value[edge])) throw Error("ANIMATION_INVALID");
    }
    if (value.endFrame < value.startFrame) throw Error("ANIMATION_RANGE");
    actions.set(value.id, Object.freeze({ ...value }));
  }
  const frame = () => Math.floor(getTime() * 30 + 1e-7),
    lerp = (a, b, p) => {
      finite(a, b);
      return a + (b - a) * p;
    };
  const offset = (id, edge, frames = 0) => {
    number(frames, -60, 60, "cue offset");
    if (!Number.isInteger(frames)) throw Error("CUE_OFFSET");
    return (Math.ceil(api.cue(id)[edge] * 30 - 1e-9) + frames) / 30;
  };
  function action(id) {
    const a = actions.get(id);
    if (!a) throw Error("ACTION_NOT_FOUND");
    const f = frame(),
      span = a.endFrame - a.startFrame;
    const progress = !a.enabled
      ? 0
      : span
        ? Math.max(0, Math.min(1, (f - a.startFrame) / span))
        : Number(f >= a.startFrame);
    const result = Object.freeze({
      ...a,
      progress,
      started: a.enabled && f >= a.startFrame,
      active: a.enabled && f >= a.startFrame && f < a.endFrame,
      complete: a.enabled && f >= a.endFrame,
      start: a.startFrame / 30,
      end: a.endFrame / 30,
    });
    state.node("animation", bounds(0, 0, 0, 0), {
      actionId: id,
      target: a.target,
      actionKind: a.kind,
      frame: f,
      startFrame: a.startFrame,
      endFrame: a.endFrame,
      progress,
      enabled: a.enabled,
    });
    return result;
  }
  return {
    action,
    cueStart: (id, frames = 0) => offset(id, "start", frames),
    cueEnd: (id, frames = 0) => offset(id, "end", frames),
    cueProgress(id, startOffsetFrames = 0, endOffsetFrames = 0) {
      const start = offset(id, "start", startOffsetFrames),
        end = offset(id, "end", endOffsetFrames);
      if (end < start) throw Error("ANIMATION_RANGE");
      return api.progress(frame() / 30, start, end - start);
    },
    reveal(id, draw) {
      const a = action(id);
      if (a.started) return api.group({ opacity: a.progress }, draw);
    },
    highlight(id, draw) {
      const a = action(id);
      if (a.enabled) return api.group({ opacity: a.active ? 1 : 0.25 }, draw);
    },
    move(id, from, to, draw) {
      const a = action(id);
      if (a.enabled)
        return api.group(
          {
            x: lerp(from.x, to.x, a.progress),
            y: lerp(from.y, to.y, a.progress),
          },
          draw,
        );
    },
    count(id, from, to, options = {}) {
      const a = action(id);
      const value = lerp(from, to, a.progress),
        integer = options.integer ?? false;
      if (
        typeof integer !== "boolean" ||
        (integer && (!Number.isInteger(from) || !Number.isInteger(to)))
      )
        throw Error("ANIMATION_INVALID");
      return !integer
        ? value
        : a.complete
          ? to
          : to >= from
            ? Math.floor(value)
            : Math.ceil(value);
    },
    drawLine(id, x1, y1, x2, y2, opts = {}) {
      const a = action(id);
      if (a.started)
        api.line(
          x1,
          y1,
          lerp(x1, x2, a.progress),
          lerp(y1, y2, a.progress),
          opts,
        );
    },
    focus(id, from, to, draw) {
      const a = action(id);
      if (!a.enabled) return api.group({}, draw);
      return api.camera(
        {
          x: lerp(from.x, to.x, a.progress),
          y: lerp(from.y, to.y, a.progress),
          zoom: lerp(from.zoom, to.zoom, a.progress),
        },
        draw,
      );
    },
    transition(id, draw) {
      const a = action(id);
      if (a.enabled && !a.complete)
        return api.group({ opacity: 1 - a.progress }, draw);
    },
  };
}
