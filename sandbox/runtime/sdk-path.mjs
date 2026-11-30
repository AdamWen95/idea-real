import { finite, bounds, textValue } from "./sdk-theme.mjs";
// Control-point hulls (and arc envelopes) deliberately overestimate curve bounds.
// Caller-provided bounds cannot shrink this envelope and hide content from QA.
export function pathBounds(source) {
  textValue(source, 16000);
  const token = /[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;
  if (source.replace(token, "").replace(/[\s,]/g, "")) throw Error("Invalid SVG path syntax");
  const tokens = source.match(token) ?? [];
  if (tokens.length > 4096 || !/^[Mm]$/.test(tokens[0] ?? ""))
    throw Error("Invalid SVG path or path limit exceeded");
  const arities = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7 };
  let i = 0,
    x = 0,
    y = 0,
    sx = 0,
    sy = 0,
    cmd = "",
    last = "",
    control = [0, 0];
  const xs = [],
    ys = [];
  const add = (px, py) => {
    finite(px, py);
    xs.push(px);
    ys.push(py);
  };
  while (i < tokens.length) {
    if (/^[a-z]$/i.test(tokens[i])) cmd = tokens[i++];
    if (!cmd) throw Error("Invalid SVG path command");
    const upper = cmd.toUpperCase(),
      relative = cmd !== upper;
    if (upper === "Z") {
      x = sx;
      y = sy;
      add(x, y);
      cmd = "";
      last = "Z";
      continue;
    }
    const arity = arities[upper];
    if (!arity || i + arity > tokens.length) throw Error("Incomplete SVG path command");
    const n = tokens.slice(i, i + arity).map(Number);
    finite(...n);
    i += arity;
    const point = (offset) => [n[offset] + (relative ? x : 0), n[offset + 1] + (relative ? y : 0)];
    let end;
    if (upper === "H") end = [n[0] + (relative ? x : 0), y];
    else if (upper === "V") end = [x, n[0] + (relative ? y : 0)];
    else if (upper === "A") {
      if (n[0] < 0 || n[1] < 0 || ![0, 1].includes(n[3]) || ![0, 1].includes(n[4]))
        throw Error("Invalid SVG path arc");
      end = point(5);
      if (n[0] && n[1] && (end[0] !== x || end[1] !== y)) {
        const angle = (n[2] * Math.PI) / 180,
          dx = (x - end[0]) / 2,
          dy = (y - end[1]) / 2;
        const u = Math.cos(angle) * dx + Math.sin(angle) * dy,
          v = -Math.sin(angle) * dx + Math.cos(angle) * dy;
        const scale = Math.max(1, Math.hypot(u / n[0], v / n[1]));
        const radius = 2 * Math.hypot(n[0] * scale, n[1] * scale);
        add(Math.min(x, end[0]) - radius, Math.min(y, end[1]) - radius);
        add(Math.max(x, end[0]) + radius, Math.max(y, end[1]) + radius);
      }
    } else {
      end = point(arity - 2);
      if (upper === "C" || upper === "Q") {
        add(...point(0));
        control = point(arity - 4);
        add(...control);
      }
      if (upper === "S" || upper === "T") {
        const reflect = upper === "S" ? ["C", "S"].includes(last) : ["Q", "T"].includes(last);
        const reflected = reflect ? [2 * x - control[0], 2 * y - control[1]] : [x, y];
        add(...reflected);
        control = upper === "S" ? point(0) : reflected;
        add(...control);
      }
    }
    [x, y] = end;
    add(x, y);
    if (upper === "M") {
      sx = x;
      sy = y;
      cmd = relative ? "l" : "L";
    }
    last = upper;
  }
  const left = Math.min(...xs),
    top = Math.min(...ys);
  return bounds(left, top, Math.max(...xs) - left, Math.max(...ys) - top);
}
