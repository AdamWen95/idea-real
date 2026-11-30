import { option, finite, number, bounds, color } from "./sdk-theme.mjs";
import { pathBounds } from "./sdk-path.mjs";

export function drawingAPI(state, theme, imageRegistry = {}) {
  const { ctx } = state,
    images = new Map();
  let pixels = 0;
  for (const [id, image] of Object.entries(imageRegistry)) {
    if (!id || id.length > 128 || images.size >= 32 || !image || typeof image !== "object")
      throw Error("Invalid registered image");
    const width = number(image.naturalWidth ?? image.width, 1, 8192, "image width");
    const height = number(image.naturalHeight ?? image.height, 1, 8192, "image height");
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      image.complete === false ||
      (pixels += width * height) > 16777216
    )
      throw Error("Registered image pixel limit exceeded or image not decoded");
    images.set(id, { image, width, height });
  }
  const strokeWidth = (value) => number(option(value, theme.lineWidth), 0.1, 100, "line width");
  const expand = (b, p) => bounds(b.x - p, b.y - p, b.width + 2 * p, b.height + 2 * p);
  const stroke = (paint, width) => {
    ctx.strokeStyle = color(paint);
    ctx.lineWidth = width;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
  };
  const api = {
    rect(x, y, width, height, opts = {}) {
      const box = bounds(x, y, width, height),
        fill = color(option(opts.fill, theme.colors.accent));
      const radius = number(option(opts.radius, theme.radius), 0, 1000, "corner radius");
      const edge = opts.stroke === undefined ? undefined : color(opts.stroke);
      const lineWidth = strokeWidth(opts.width);
      state.node("rect", edge ? expand(box, lineWidth / 2) : box, {fill});
      ctx.fillStyle = fill;
      if (radius && width && height) {
        ctx.beginPath();
        ctx.roundRect(x, y, width, height, Math.min(radius, width / 2, height / 2));
        ctx.fill();
      } else ctx.fillRect(x, y, width, height);
      if (edge) {
        stroke(edge, lineWidth);
        if (radius && width && height) ctx.stroke();
        else ctx.strokeRect(x, y, width, height);
      }
    },
    circle(x, y, r, opts = {}) {
      finite(x, y);
      number(r, 0, 100000, "radius");
      const fill = color(option(opts.fill, theme.colors.secondary));
      const edge = opts.stroke === undefined ? undefined : color(opts.stroke),
        width = strokeWidth(opts.width);
      const box = bounds(x - r, y - r, 2 * r, 2 * r);
      state.node("circle", edge ? expand(box, width / 2) : box);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      if (edge) {
        stroke(edge, width);
        ctx.stroke();
      }
    },
    line(x1, y1, x2, y2, opts = {}) {
      finite(x1, y1, x2, y2);
      const paint = color(option(opts.color, theme.colors.ink)),
        width = strokeWidth(opts.width);
      const jitter = theme.jitter;
      const bend = jitter * Math.sin(x1 * 0.013 + y1 * 0.017 + x2 * 0.019 + y2 * 0.023);
      const mx = (x1 + x2) / 2 + bend,
        my = (y1 + y2) / 2 - bend;
      const left = Math.min(x1, x2, mx),
        top = Math.min(y1, y2, my);
      state.node(
        "line",
        expand(
          bounds(left, top, Math.max(x1, x2, mx) - left, Math.max(y1, y2, my) - top),
          width / 2,
        ),
      );
      stroke(paint, width);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      if (jitter) ctx.quadraticCurveTo(mx, my, x2, y2);
      else ctx.lineTo(x2, y2);
      ctx.stroke();
    },
    path(source, opts = {}) {
      let box = pathBounds(source);
      if (opts.bounds !== undefined) {
        const b = bounds(opts.bounds.x, opts.bounds.y, opts.bounds.width, opts.bounds.height);
        const x = Math.min(box.x, b.x),
          y = Math.min(box.y, b.y);
        box = bounds(
          x,
          y,
          Math.max(box.x + box.width, b.x + b.width) - x,
          Math.max(box.y + box.height, b.y + b.height) - y,
        );
      }
      const fill = opts.fill === undefined ? undefined : color(opts.fill);
      const edge =
        opts.stroke === undefined ? (fill ? undefined : theme.colors.ink) : color(opts.stroke);
      const width = strokeWidth(opts.width),
        path = new Path2D(source);
      state.node("path", edge ? expand(box, width / 2) : box, { boundsKind: "conservative" });
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill(path);
      }
      if (edge) {
        stroke(edge, width);
        ctx.stroke(path);
      }
    },
    connector(x1, y1, x2, y2, opts = {}) {
      finite(x1, y1, x2, y2);
      const head = number(option(opts.headSize, 18), 1, 100, "arrow head size");
      if (x1 === x2 && y1 === y2) throw Error("Connector endpoints must differ");
      const paint = color(option(opts.color, theme.colors.ink)),
        width = strokeWidth(opts.width);
      state.ensure(3);
      const angle = Math.atan2(y2 - y1, x2 - x1);
      api.line(x1, y1, x2, y2, { color: paint, width });
      for (const turn of [-0.5, 0.5])
        api.line(x2, y2, x2 - head * Math.cos(angle + turn), y2 - head * Math.sin(angle + turn), {
          color: paint,
          width,
        });
    },
    image(id, x, y, width, height, opts = {}) {
      const input = images.get(id);
      if (!input) throw Error("Image is not registered");
      bounds(x, y, width, height);
      number(width, 1, 100000, "image width");
      number(height, 1, 100000, "image height");
      const fit = option(opts.fit, "contain");
      if (!["contain", "cover"].includes(fit)) throw Error("Invalid image fit");
      if (fit === "contain") {
        const scale = Math.min(width / input.width, height / input.height),
          w = input.width * scale,
          h = input.height * scale;
        const dx = x + (width - w) / 2,
          dy = y + (height - h) / 2;
        state.node("image", bounds(dx, dy, w, h), { assetId: id });
        ctx.drawImage(input.image, dx, dy, w, h);
      } else {
        const scale = Math.max(width / input.width, height / input.height),
          sw = width / scale,
          sh = height / scale;
        state.node("image", bounds(x, y, width, height), { assetId: id });
        ctx.drawImage(
          input.image,
          (input.width - sw) / 2,
          (input.height - sh) / 2,
          sw,
          sh,
          x,
          y,
          width,
          height,
        );
      }
    },
  };
  return api;
}
