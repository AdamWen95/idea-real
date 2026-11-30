// Only the Canvas boundary is faked; layout, transforms and limits run real SDK code.
export function fakeCanvas(width = 1920, height = 1080) {
  const calls: Array<{
    op: string;
    args: any[];
    matrix: number[];
    alpha: number;
    font: string;
    fillStyle: string;
    strokeStyle: string;
  }> = [];
  const stack: any[] = [];
  const ctx: any = {
    matrix: [1, 0, 0, 1, 0, 0],
    globalAlpha: 1,
    font: "10px sans-serif",
    fillStyle: "#000000",
    strokeStyle: "#000000",
    lineWidth: 1,
    record(op: string, ...args: any[]) {
      calls.push({
        op,
        args,
        matrix: [...this.matrix],
        alpha: this.globalAlpha,
        font: this.font,
        fillStyle: this.fillStyle,
        strokeStyle: this.strokeStyle,
      });
    },
    reset() {
      this.matrix = [1, 0, 0, 1, 0, 0];
      this.globalAlpha = 1;
      stack.length = 0;
    },
    setTransform(...m: number[]) {
      this.matrix = m;
    },
    save() {
      stack.push({
        matrix: [...this.matrix],
        globalAlpha: this.globalAlpha,
        font: this.font,
      });
    },
    restore() {
      Object.assign(this, stack.pop());
    },
    measureText(value: string) {
      const size = Number(this.font.match(/([\d.]+)px/)?.[1] ?? 10);
      return {
        width: ([...value].length * size) / 2,
        actualBoundingBoxAscent: size * 0.8,
        actualBoundingBoxDescent: size * 0.2,
      };
    },
  };
  for (const op of [
    "fillRect",
    "strokeRect",
    "fillText",
    "beginPath",
    "moveTo",
    "lineTo",
    "bezierCurveTo",
    "quadraticCurveTo",
    "closePath",
    "arc",
    "roundRect",
    "rect",
    "fill",
    "stroke",
    "clip",
    "drawImage",
    "setLineDash",
  ])
    ctx[op] = (...args: any[]) => ctx.record(op, ...args);
  return { width, height, calls, ctx, getContext: () => ctx };
}
