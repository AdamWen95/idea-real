const freeze = (value) => {
  for (const child of Object.values(value)) if (child && typeof child === "object") freeze(child);
  return Object.freeze(value);
};
// CJK uses the pinned image's bundled family. Styles also change layout and strokes.
export const themes = freeze({
  whiteboard: {
    id: "whiteboard",
    fontFamily: '"WenQuanYi Zen Hei", sans-serif',
    monoFamily: '"DejaVu Sans Mono", "WenQuanYi Zen Hei", monospace',
    fontSize: 42,
    headingSize: 64,
    lineHeight: 1.45,
    lineWidth: 4,
    radius: 14,
    spacing: 32,
    gridSize: 0,
    jitter: 0,
    colors: {
      background: "#f8faf7",
      ink: "#18303d",
      muted: "#617078",
      accent: "#217d85",
      secondary: "#da8554",
      panel: "#ffffff",
      line: "#dce5e1",
    },
  },
  tech: {
    id: "tech",
    fontFamily: '"DejaVu Sans", "WenQuanYi Zen Hei", sans-serif',
    monoFamily: '"DejaVu Sans Mono", "WenQuanYi Zen Hei", monospace',
    fontSize: 40,
    headingSize: 60,
    lineHeight: 1.5,
    lineWidth: 2,
    radius: 3,
    spacing: 28,
    gridSize: 60,
    jitter: 0,
    colors: {
      background: "#101d2b",
      ink: "#eaf4ff",
      muted: "#9cb6cf",
      accent: "#65d9ec",
      secondary: "#a69eff",
      panel: "#1b3046",
      line: "#22384c",
    },
  },
  warm: {
    id: "warm",
    fontFamily: '"DejaVu Serif", "WenQuanYi Zen Hei", serif',
    monoFamily: '"DejaVu Sans Mono", "WenQuanYi Zen Hei", monospace',
    fontSize: 44,
    headingSize: 66,
    lineHeight: 1.55,
    lineWidth: 4.5,
    radius: 22,
    spacing: 38,
    gridSize: 0,
    jitter: 1.5,
    colors: {
      background: "#fbf3e5",
      ink: "#4e3b2e",
      muted: "#867361",
      accent: "#bb6746",
      secondary: "#758b67",
      panel: "#fffaf1",
      line: "#dfd0bb",
    },
  },
});
export const option = (value, fallback) => (value === undefined ? fallback : value);
export function finite(...values) {
  if (values.some((v) => typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > 100000))
    throw Error("Invalid drawing coordinate or number");
}
export function number(value, min, max, name = "number") {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max)
    throw Error(`Invalid ${name}: outside supported range`);
  return value;
}
export function bounds(x, y, width, height) {
  finite(x, y, width, height);
  if (width < 0 || height < 0) throw Error("Negative drawing dimension");
  return { x, y, width, height };
}
export function color(value) {
  if (
    typeof value !== "string" ||
    value.length > 128 ||
    !/^(?:#[\da-f]{3}|#[\da-f]{4}|#[\da-f]{6}|#[\da-f]{8}|[a-z]+|(?:rgba?|hsla?)\([\d\s.,%+\-/]+\))$/i.test(
      value,
    ) ||
    (typeof CSS !== "undefined" && !CSS.supports("color", value))
  )
    throw Error("Invalid drawing color");
  return value;
}
export function textValue(value, max = 2000) {
  if (typeof value !== "string" || value.length > max) throw Error("Text limit exceeded");
  return value;
}
