import { option, finite, number, bounds, color, textValue } from "./sdk-theme.mjs";

export function textAPI(state, theme, draw) {
  const { ctx } = state;
  function settings(opts = {}) {
    const size = number(option(opts.size, theme.fontSize), 8, 200, "font size");
    const weight = number(option(opts.weight, 400), 100, 900, "font weight");
    const family = option(opts.fontFamily, theme.fontFamily);
    if (![theme.fontFamily, theme.monoFamily].includes(family))
      throw Error("Font family is not registered");
    const ink = color(option(opts.color, theme.colors.ink));
    return { size, weight, family, ink };
  }
  function measure(text, opts) {
    const style = settings(opts);
    ctx.font = `${style.weight} ${style.size}px ${style.family}`;
    const m = ctx.measureText(text);
    return {
      width: m.width,
      above: m.actualBoundingBoxAscent ?? style.size,
      below: m.actualBoundingBoxDescent ?? style.size * 0.25,
      style,
    };
  }
  function lineSettings(opts = {}) {
    const style = settings(opts);
    const lineHeight = number(
      option(opts.lineHeight, style.size * theme.lineHeight),
      style.size,
      500,
      "line height",
    );
    const maxLines = number(option(opts.maxLines, 100), 1, 100, "maximum lines");
    if (!Number.isInteger(maxLines)) throw Error("Maximum lines must be an integer");
    return { ...style, lineHeight, maxLines };
  }
  function measureParagraph(text, width, opts = {}) {
    textValue(text, 8000);
    number(width, 1, 100000, "paragraph width");
    const { maxLines } = lineSettings(opts),
      lines = [];
    const push = (text) => {
      if (lines.length >= maxLines) throw Error("Paragraph line overflow");
      lines.push({ text, width: measure(text, opts).width });
    };
    for (const block of text.replace(/\r\n?/g, "\n").split("\n")) {
      let line = "";
      for (const char of block) {
        if (measure(char, opts).width > width) throw Error("Character exceeds paragraph width");
        if (line && measure(line + char, opts).width > width) {
          push(line);
          line = "";
        }
        line += char;
      }
      push(line);
    }
    return lines;
  }
  const api = {
    text(text, x, y, opts = {}) {
      textValue(text);
      finite(x, y);
      if (/[\r\n]/.test(text)) throw Error("Use paragraph for multiline text");
      const m = measure(text, opts),
        align = option(opts.align, "left");
      if (!["left", "center", "right"].includes(align)) throw Error("Invalid text alignment");
      const left = x - (align === "center" ? m.width / 2 : align === "right" ? m.width : 0);
      state.node("text", bounds(left, y - m.above, m.width, m.above + m.below), {
        text,
        fontSize: m.style.size,
        color: m.style.ink,
        fontFamily: m.style.family,
        missingGlyph: /\uFFFD|[\uD800-\uDBFF][\uDC00-\uDFFF]/.test(text),
      });
      ctx.fillStyle = m.style.ink;
      ctx.textAlign = align;
      ctx.textBaseline = "alphabetic";
      ctx.fillText(text, x, y);
    },
    paragraph(text, x, y, width, opts = {}) {
      finite(x, y);
      const { lineHeight } = lineSettings(opts),
        lines = measureParagraph(text, width, opts);
      state.ensure(lines.length);
      lines.forEach((line, i) => api.text(line.text, x, y + i * lineHeight, opts));
      return {
        width: Math.max(...lines.map((line) => line.width)),
        height: lines.length * lineHeight,
        lines: lines.length,
      };
    },
    code(text, x, y, width, opts = {}) {
      textValue(text, 8000);
      finite(x, y);
      const padding = number(option(opts.padding, 24), 0, 200, "code padding");
      const style = { ...opts, size: option(opts.size, 28), fontFamily: theme.monoFamily };
      const { size, lineHeight, maxLines } = lineSettings(style);
      number(width, padding * 2 + 1, 100000, "code width");
      const lines = text.replace(/\r\n?/g, "\n").replace(/\t/g, "  ").split("\n");
      if (
        lines.length > maxLines ||
        lines.some((line) => line.length > 2000 || measure(line, style).width > width - padding * 2)
      )
        throw Error("Code line or width overflow");
      state.ensure(lines.length + 1);
      const height = lines.length * lineHeight + padding * 2;
      draw.rect(x, y, width, height, { fill: option(opts.background, theme.colors.panel) });
      lines.forEach((line, i) =>
        api.text(line, x + padding, y + padding + size + i * lineHeight, style),
      );
      return { width, height, lines: lines.length };
    },
    formula(expression, x, y, opts = {}) {
      finite(x, y);
      const { size } = settings(opts),
        budget = { count: 0 };
      function layout(expr, size, depth = 0) {
        if (++budget.count > 64 || depth > 4) throw Error("Formula expression limit exceeded");
        if (typeof expr === "string") {
          textValue(expr, 256);
          const m = measure(expr, { ...opts, size });
          return {
            width: m.width,
            above: m.above,
            below: m.below,
            text: [{ text: expr, x: 0, y: 0, size }],
            lines: [],
          };
        }
        if (!expr || typeof expr !== "object" || Array.isArray(expr))
          throw Error("Invalid formula expression");
        const child = (e, s) => layout(e, Math.max(8, s), depth + 1);
        const offset = (part, dx, dy) => ({
          text: part.text.map((t) => ({ ...t, x: t.x + dx, y: t.y + dy })),
          lines: part.lines.map((l) => ({ ...l, x1: l.x1 + dx, x2: l.x2 + dx, y: l.y + dy })),
        });
        if (Object.hasOwn(expr, "fraction")) {
          const f = expr.fraction;
          if (
            Object.keys(expr).length !== 1 ||
            !f ||
            typeof f !== "object" ||
            Object.keys(f).sort().join() !== "denominator,numerator"
          )
            throw Error("Invalid formula fraction");
          const a = child(f.numerator, size * 0.8),
            b = child(f.denominator, size * 0.8),
            gap = size * 0.2;
          const width = Math.max(a.width, b.width) + size * 0.4;
          const top = offset(a, (width - a.width) / 2, -gap - a.below),
            bottom = offset(b, (width - b.width) / 2, gap + b.above);
          return {
            width,
            above: gap + a.above + a.below,
            below: gap + b.above + b.below,
            text: [...top.text, ...bottom.text],
            lines: [...top.lines, ...bottom.lines, { x1: 0, x2: width, y: 0 }],
          };
        }
        if (
          !Object.hasOwn(expr, "base") ||
          Object.keys(expr).some((k) => !["base", "sup", "sub"].includes(k))
        )
          throw Error("Invalid formula expression");
        const base = child(expr.base, size),
          text = [...base.text],
          lines = [...base.lines];
        let width = base.width,
          above = base.above,
          below = base.below;
        for (const key of ["sup", "sub"]) {
          if (!Object.hasOwn(expr, key)) continue;
          const part = child(expr[key], size * 0.65),
            dy = key === "sup" ? -size * 0.6 : size * 0.4;
          const moved = offset(part, base.width + size * 0.08, dy);
          text.push(...moved.text);
          lines.push(...moved.lines);
          width = Math.max(width, base.width + size * 0.08 + part.width);
          above = Math.max(above, part.above - dy);
          below = Math.max(below, part.below + dy);
        }
        return { width, above, below, text, lines };
      }
      const result = layout(expression, size);
      state.ensure(result.text.length + result.lines.length);
      result.text.forEach((t) => api.text(t.text, x + t.x, y + t.y, { ...opts, size: t.size }));
      result.lines.forEach((l) =>
        draw.line(x + l.x1, y + l.y, x + l.x2, y + l.y, {
          color: option(opts.color, theme.colors.ink),
          width: 2,
        }),
      );
      return { width: result.width, height: result.above + result.below };
    },
  };
  return { api, measureParagraph, measureText: (text, opts) => measure(text, opts).width };
}
