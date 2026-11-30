import { finite, number, bounds } from "./sdk-theme.mjs";
const identity = () => [1, 0, 0, 1, 0, 0];
export function multiply(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}
function transformBox(matrix, box) {
  const { x, y, width, height } = box;
  const points = [
    [x, y],
    [x + width, y],
    [x, y + height],
    [x + width, y + height],
  ].map(([a, b]) => [
    matrix[0] * a + matrix[2] * b + matrix[4],
    matrix[1] * a + matrix[3] * b + matrix[5],
  ]);
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  const left = Math.min(...xs),
    top = Math.min(...ys);
  return bounds(left, top, Math.max(...xs) - left, Math.max(...ys) - top);
}
function intersection(a, b) {
  const x = Math.max(a.x, b.x),
    y = Math.max(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x),
    height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y),
  };
}
export function createState(canvas) {
  const width = number(canvas.width, 16, 3840, "canvas width");
  const height = number(canvas.height, 9, 2160, "canvas height");
  if (!Number.isInteger(width) || !Number.isInteger(height) || width * 9 !== height * 16)
    throw Error("Canvas must have a 16:9 aspect ratio");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("Canvas 2D context unavailable");
  const pixelScale = width / 1920;
  let matrix = identity(),
    clip,
    depth = 0,
    nodes = [],
    elements = 0,
    alpha = 1,
    semantic = {}, background = "#ffffff";
  const apply = () => ctx.setTransform(...matrix.map((n) => n * pixelScale));
  const state = {
    ctx,
    reset(newFrame = false) {
      if (depth) throw Error("Cannot reset a frame inside a drawing group");
      ctx.reset();
      matrix = identity();
      clip = undefined;
      nodes = [];
      if (newFrame) elements = 0;
      alpha = 1;
      semantic = {};
      apply();
    },
    ensure(count = 1) {
      if (elements + count > 2000) throw Error("Drawing element limit exceeded");
    },
    node(kind, box, detail = {}) {
      state.ensure();
      const transformed = transformBox(matrix, box);
      elements++;
      const visible = clip ? intersection(transformed, clip) : transformed;
      const clipped =
        !!clip &&
        (visible.x !== transformed.x ||
          visible.y !== transformed.y ||
          visible.width !== transformed.width ||
          visible.height !== transformed.height);
      const painted = kind === "text" ? [...nodes].reverse().find(n =>
        ["rect","circle","path","image","line","text"].includes(n.kind) && n.opacity > 0 &&
        intersection(n, transformed).width > 0 && intersection(n, transformed).height > 0) : undefined;
      const knownBackground = !painted ? background :
        painted.kind === "rect" && painted.opacity === 1 && !painted.boundsKind &&
        painted.x <= transformed.x && painted.y <= transformed.y &&
        painted.x+painted.width >= transformed.x+transformed.width && painted.y+painted.height >= transformed.y+transformed.height
        ? painted.fill : undefined;
      nodes.push({
        kind,
        ...transformed,
        opacity: alpha,
        ...semantic,
        elementId: semantic.elementId ?? `node-${nodes.length}`,
        effectiveFontSize: detail.fontSize === undefined ? undefined : detail.fontSize * Math.hypot(matrix[0],matrix[1]),
        background: knownBackground,
        ...(Math.abs(matrix[1]) > .001 || Math.abs(matrix[2]) > .001 ? {boundsKind:"conservative"} : {}),
        ...detail,
        ...(clip ? { clipped, clipBounds: { ...clip }, visibleBounds: visible } : {}),
      });
    },
    metrics: () => structuredClone(nodes),
    background(value) { background = value; },
    element(meta, fn) {
      if (!meta || typeof meta.id !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,79}$/.test(meta.id) || typeof fn !== "function") throw Error("ELEMENT_METADATA");
      if (meta.role !== undefined && !["content","decoration"].includes(meta.role)) throw Error("ELEMENT_METADATA");
      if ((meta.role === "decoration" || meta.allowClip || meta.allowOverlap) && (typeof meta.reason !== "string" || meta.reason.length < 4 || meta.reason.length > 200)) throw Error("ELEMENT_REASON_REQUIRED");
      const before = semantic;
      semantic = {elementId:meta.id,role:meta.role??"content",allowClip:meta.allowClip===true,allowOverlap:meta.allowOverlap===true,reason:meta.reason};
      try { return state.scope(identity(),1,undefined,fn); } finally { semantic = before; }
    },
    root(fn) {
      if (depth) throw Error("Operation requires the root drawing scope");
      return fn();
    },
    scope(local, opacity, clipBox, fn) {
      if (typeof fn !== "function" || fn.constructor?.name === "AsyncFunction")
        throw Error("Drawing callback must be synchronous");
      if (depth >= 8) throw Error("Drawing nesting depth exceeded");
      finite(...local);
      const next = multiply(matrix, local);
      finite(...next);
      const before = { matrix, clip, alpha };
      ctx.save();
      depth++;
      try {
        matrix = next;
        alpha *= opacity;
        ctx.globalAlpha = alpha;
        apply();
        if (clipBox) {
          ctx.beginPath();
          ctx.rect(clipBox.x, clipBox.y, clipBox.width, clipBox.height);
          ctx.clip();
          const screenBox = transformBox(matrix, clipBox);
          clip = clip ? intersection(clip, screenBox) : screenBox;
        }
        const result = fn();
        if (result && typeof result.then === "function")
          throw Error("Drawing callback must be synchronous");
        return result;
      } finally {
        matrix = before.matrix;
        clip = before.clip;
        alpha = before.alpha;
        depth--;
        ctx.restore();
      }
    },
    identity,
  };
  return state;
}
