export async function prepareScene(browser, input, sdk, bounded) {
  const width = input.render?.width ?? 960,
    height = input.render?.height ?? 540;
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: 1,
    serviceWorkers: "block",
  });
  page.setDefaultTimeout(10000);
  await page.route("**/*", (route) => route.abort());
  await page.routeWebSocket("**/*", (socket) => socket.close());
  await page.setContent(
    `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; worker-src 'none'; frame-src 'none'; form-action 'none'"></head><body style="margin:0"><canvas id="stage" width="${width}" height="${height}"></canvas></body></html>`,
  );
  await bounded(() =>
    page.evaluate(
      async ({ sdk, input, width, height }) => {
        const load = async (source) => {
          const url = URL.createObjectURL(
            new Blob([source], { type: "text/javascript" }),
          );
          try {
            return await import(url);
          } finally {
            URL.revokeObjectURL(url);
          }
        };
        const { createSDK } = await load(sdk);
        let now = 0;
        const RealDate = Date;
        class FixedDate extends RealDate {
          constructor(...args) {
            super(...(args.length ? args : [now * 1000]));
          }
          static now() {
            return now * 1000;
          }
        }
        Object.defineProperty(globalThis, "Date", {
          value: FixedDate,
          writable: false,
          configurable: false,
        });
        Object.defineProperty(globalThis, "crypto", {
          get() {
            throw Error("Use draw.random()");
          },
          configurable: false,
        });
        Object.defineProperty(performance, "timeOrigin", {
          value: 0,
          writable: false,
          configurable: false,
        });
        Object.defineProperty(performance, "now", {
          value: () => now * 1000,
          writable: false,
          configurable: false,
        });
        const scene = document.createElement("canvas");
        scene.width = width;
        scene.height = height;
        const stage = document.querySelector("#stage"),
          final = stage.getContext("2d");
        const reset = final.reset.bind(final),
          drawImage = final.drawImage.bind(final),
          setTransform = final.setTransform.bind(final),
          fillRect = final.fillRect.bind(final),
          fillText = final.fillText.bind(final),
          measure = final.measureText.bind(final),
          encode = stage.toDataURL.bind(stage);
        const setters = {};
        for (const key of ["fillStyle", "font", "textAlign", "textBaseline"])
          setters[key] = Object.getOwnPropertyDescriptor(
            CanvasRenderingContext2D.prototype,
            key,
          ).set.bind(final);
        const images = {};
        for (const asset of input.render?.images ?? []) {
          const image = new Image();
          image.src = "data:image/png;base64," + asset.base64;
          await image.decode();
          images[asset.id] = image;
        }
        const renderers = {};
        const components = Object.fromEntries(
          (input.render?.components ?? []).map((c) => [
            c.name,
            (...args) => {
              if (!renderers[c.name]) throw Error("COMPONENT_EXPORT");
              return renderers[c.name](...args);
            },
          ]),
        );
        const engine = createSDK(scene, input.seed, input.cues, {
          style: input.render?.style ?? "whiteboard",
          images,
          components,
          actions: input.render?.actions ?? [],
        });
        Object.defineProperty(Math, "random", {
          value: engine.api.random,
          writable: false,
          configurable: false,
        });
        const freeze = (value) => {
          if (value && typeof value === "object") {
            Object.values(value).forEach(freeze);
            Object.freeze(value);
          }
          return value;
        };
        const data = freeze(input.data);
        for (const c of input.render?.components ?? []) {
          const m = await load(c.source);
          if (typeof m.render !== "function") throw Error("COMPONENT_EXPORT");
          renderers[c.name] = m.render;
        }
        const module = await load(input.source);
        if (typeof module.render !== "function") throw Error("RENDER_EXPORT");
        const fontsReady = document.fonts.ready;
        const render = async (t, format = "png") => {
          now = t;
          engine.begin(t);
          await module.render(engine.api, t, data);
          await fontsReady;
          stage.width = width;
          stage.height = height;
          reset();
          drawImage(scene, 0, 0, width, height);
          const caption = input.render?.captions?.find(
            (c) => t >= c.start && t < c.end,
          );
          if (caption) {
            setTransform(width / 1920, 0, 0, height / 1080, 0, 0);
            setters.font('42px "WenQuanYi Zen Hei"');
            setters.textAlign("center");
            setters.textBaseline("middle");
            const lines = caption.text.split("\n");
            if (lines.length > 2) throw Error("CAPTION_LINES");
            const box = Math.min(
              1720,
              Math.max(...lines.map((line) => measure(line).width)) + 64,
            );
            const captionHeight = lines.length * 48 + 24,
              y = 1060 - captionHeight;
            setters.fillStyle("rgba(12,20,28,0.88)");
            fillRect((1920 - box) / 2, y, box, captionHeight);
            setters.fillStyle("#ffffff");
            lines.forEach((line, i) => fillText(line, 960, y + 36 + i * 48));
          }
          return {
            image: encode(
              format === "jpeg" ? "image/jpeg" : "image/png",
              0.94,
            ).split(",")[1],
            metrics: engine.metrics(),
          };
        };
        Object.defineProperty(window, "__render", {
          value: render,
          writable: false,
          configurable: false,
        });
      },
      { sdk, input, width, height },
    ),
  );
  return page;
}
