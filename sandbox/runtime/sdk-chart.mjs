import { option, finite, number, bounds, color, textValue } from "./sdk-theme.mjs";

export function chartAPI(state, theme, draw, measureText) {
  return {
    chart(type, data, x, y, width, height, opts = {}) {
      if (!["bar", "line"].includes(type)) throw Error("Unsupported chart type");
      if (!Array.isArray(data) || !data.length || data.length > 24)
        throw Error("Chart data must contain 1 to 24 values");
      bounds(x, y, width, height);
      number(width, 160, 1920, "chart width");
      number(height, 120, 1080, "chart height");
      const points = data.map((item) => {
        if (!item || typeof item !== "object") throw Error("Invalid chart data");
        if (typeof item.value !== "number") throw Error("Chart value is missing");
        textValue(item.label, 100);
        finite(item.value);
        return {
          label: item.label,
          value: item.value,
          color: item.color === undefined ? undefined : color(item.color),
        };
      });
      const ink = color(option(opts.color, theme.colors.accent));
      const progress = number(option(opts.progress, 1), 0, 1, "chart progress");
      const labelSize = number(option(opts.labelSize, 20), 8, 80, "chart label size");
      const min = Math.min(0, ...points.map((p) => p.value)),
        max = Math.max(0, ...points.map((p) => p.value));
      const domain = max - min || 1,
        bottom = y + height - 44,
        top = y + 20,
        span = bottom - top;
      const py = (value) => bottom - ((value - min) / domain) * span;
      const baseline = py(0),
        left = x + 48,
        right = x + width - 12,
        step = (right - left) / points.length;
      // Fail before painting; labels are never silently shortened to fit a chart.
      if (points.some((p) => measureText(p.label, { size: labelSize }) > step - 8))
        throw Error("Chart label width overflow; shorten labels or enlarge the chart");
      state.ensure(points.length * (type === "bar" ? 2 : 3) + 3);
      draw.line(left, top, left, bottom, { color: theme.colors.line, width: 2 });
      draw.line(left, baseline, right, baseline, { color: theme.colors.line, width: 2 });
      draw.text(String(max), x, top + labelSize, { size: labelSize, color: theme.colors.muted });
      let previous;
      points.forEach((point, i) => {
        const center = left + step * (i + 0.5),
          valueY = py(point.value * progress),
          pointInk = point.color ?? ink;
        if (type === "bar")
          draw.rect(
            center - step * 0.32,
            Math.min(valueY, baseline),
            step * 0.64,
            Math.abs(valueY - baseline),
            { fill: pointInk, radius: Math.min(theme.radius, 5) },
          );
        else {
          // A point owns the incoming segment, so per-item colors have stable semantics.
          if (previous) draw.line(previous.x, previous.y, center, valueY, { color: pointInk });
          draw.circle(center, valueY, 5, { fill: pointInk });
          previous = { x: center, y: valueY };
        }
        draw.text(point.label, center, bottom + 30, {
          size: labelSize,
          color: theme.colors.muted,
          align: "center",
        });
      });
      return { min, max, baseline };
    },
  };
}
