// Owned runtime: generated scene and FilmKit code execute only inside Docker.
import {
  themes,
  option,
  finite,
  number,
  bounds,
  color,
  textValue,
} from "./sdk-theme.mjs";
import { createState } from "./sdk-state.mjs";
import { drawingAPI } from "./sdk-shapes.mjs";
import { textAPI } from "./sdk-text.mjs";
import { chartAPI } from "./sdk-chart.mjs";
import { animationAPI } from "./sdk-animation.mjs";

function frozenProps(value, depth = 0, budget = { nodes: 0 }) {
  if (++budget.nodes > 512 || depth > 8)
    throw Error("Component props limit exceeded");
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "string") return textValue(value);
  if (typeof value === "number") {
    finite(value);
    return value;
  }
  if (Array.isArray(value))
    return Object.freeze(value.map((v) => frozenProps(v, depth + 1, budget)));
  if (
    !value ||
    typeof value !== "object" ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
    throw Error("Component props must be plain data");
  const result = Object.create(null);
  for (const [key, child] of Object.entries(value)) {
    if (key.length > 64) throw Error("Component prop name limit exceeded");
    result[key] = frozenProps(child, depth + 1, budget);
  }
  return Object.freeze(result);
}

export function createSDK(canvas, seed, cues = [], options = {}) {
  number(seed, 0, 4294967295, "seed");
  if (!Number.isInteger(seed)) throw Error("Seed must be an integer");
  const style = option(options.style, "whiteboard");
  if (!Object.hasOwn(themes, style)) throw Error("Unknown visual style");
  const theme = themes[style],
    state = createState(canvas),
    { ctx } = state;
  const components = new Map(Object.entries(option(options.components, {})));
  if (
    components.size > 64 ||
    [...components].some(
      ([name, fn]) => name.length > 64 || typeof fn !== "function",
    )
  )
    throw Error("Invalid component registry");
  if (!Array.isArray(cues) || cues.length > 256)
    throw Error("Cue limit exceeded");
  const cueMap = new Map();
  for (const cue of cues) {
    if (!cue || typeof cue.id !== "string" || cueMap.has(cue.id))
      throw Error("Invalid or duplicate Cue");
    for (const key of ["startSample", "endSample", "sceneStartSample"]) {
      number(cue[key], 0, Number.MAX_SAFE_INTEGER, "Cue sample");
      if (!Number.isSafeInteger(cue[key]))
        throw Error("Cue sample must be an integer");
    }
    if (
      cue.endSample < cue.startSample ||
      cue.startSample < cue.sceneStartSample ||
      (cue.sampleRate !== undefined && cue.sampleRate !== 48000)
    )
      throw Error("Invalid Cue timing");
    cueMap.set(
      cue.id,
      Object.freeze({
        ...cue,
        start: (cue.startSample - cue.sceneStartSample) / 48000,
        end: (cue.endSample - cue.sceneStartSample) / 48000,
      }),
    );
  }
  let randomState = seed >>> 0,
    time = 0;
  const api = {
    size: Object.freeze({ width: 1920, height: 1080 }),
    theme,
    clear(fill = theme.colors.background) {
      color(fill);
      state.root(() => {
        state.reset();
        state.background(fill);
        ctx.save();
        try {
          ctx.globalAlpha = 1;
          ctx.fillStyle = fill;
          ctx.fillRect(0, 0, 1920, 1080);
          if (theme.gridSize) {
            ctx.strokeStyle = theme.colors.line;
            ctx.lineWidth = 1;
            ctx.beginPath();
            for (let x = 0; x <= 1920; x += theme.gridSize) {
              ctx.moveTo(x, 0);
              ctx.lineTo(x, 1080);
            }
            for (let y = 0; y <= 1080; y += theme.gridSize) {
              ctx.moveTo(0, y);
              ctx.lineTo(1920, y);
            }
            ctx.stroke();
          }
        } finally {
          ctx.restore();
        }
      });
    },
    progress(t, start, duration) {
      finite(t, start, duration);
      if (duration < 0) throw Error("Negative animation duration");
      return duration === 0
        ? Number(t >= start)
        : Math.max(0, Math.min(1, (t - start) / duration));
    },
    element(meta, fn) { return state.element(meta, fn); },
    random() {
      randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
      return randomState / 4294967296;
    },
    cue(id) {
      if (!cueMap.has(id)) throw Error("Cue not found");
      return cueMap.get(id);
    },
    group(transform, fn) {
      const x = option(transform.x, 0),
        y = option(transform.y, 0),
        rotate = option(transform.rotate, 0);
      finite(x, y, rotate);
      const scale = number(
        option(transform.scale, 1),
        0.001,
        100,
        "group scale",
      );
      const opacity = number(
        option(transform.opacity, 1),
        0,
        1,
        "group opacity",
      );
      const c = Math.cos(rotate) * scale,
        s = Math.sin(rotate) * scale;
      return state.scope([c, s, -s, c, x, y], opacity, undefined, fn);
    },
    clip(rect, fn) {
      const box = bounds(rect.x, rect.y, rect.width, rect.height);
      return state.scope(state.identity(), 1, box, fn);
    },
    camera(camera, fn) {
      const x = option(camera.x, 0),
        y = option(camera.y, 0);
      finite(x, y);
      const zoom = number(option(camera.zoom, 1), 0.01, 100, "camera zoom");
      return state.scope(
        [zoom, 0, 0, zoom, -x * zoom, -y * zoom],
        1,
        undefined,
        fn,
      );
    },
    component(name, props = {}) {
      const component = components.get(name);
      if (!component) throw Error("Component is not registered");
      const snapshot = frozenProps(props);
      return state.scope(state.identity(), 1, undefined, () =>
        component(api, time, snapshot),
      );
    },
  };
  const typography = textAPI(state, theme, api);
  Object.assign(
    api,
    drawingAPI(state, theme, options.images),
    typography.api,
    chartAPI(state, theme, api, typography.measureText),
    animationAPI(state, api, options.actions ?? [], () => time),
  );
  Object.freeze(api);
  return {
    api,
    begin(value = 0) {
      number(value, 0, 3600, "frame time");
      time = value;
      randomState = seed >>> 0;
      state.reset(true);
      api.clear();
    },
    metrics: state.metrics,
    caption(text) {
      textValue(text);
      if (!text) return;
      state.root(() => {
        const size = 36,
          width = 1600,
          x = 160;
        const lines = typography.measureParagraph(text, width - 64, {
          size,
          lineHeight: 48,
          maxLines: 2,
        });
        const height = lines.length * 48 + 24,
          y = 1052 - height;
        state.ensure(lines.length + 2);
        api.rect(x, y, width, height, { fill: theme.colors.ink, radius: 12 });
        lines.forEach((line, i) =>
          api.text(line.text, (1920 - line.width) / 2, y + 48 + i * 48, {
            size,
            color: theme.colors.background,
          }),
        );
        state.node("caption", bounds(x, y, width, height), { safeArea: true });
      });
    },
  };
}
