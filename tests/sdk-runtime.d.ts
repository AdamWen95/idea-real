declare module "*sandbox/runtime/sdk.mjs" {
  export function createSDK(
    canvas: unknown,
    seed: number,
    cues?: unknown[],
    options?: Record<string, unknown>,
  ): {
    api: any;
    begin(time?: number): void;
    metrics(): Array<{
      kind: string;
      x: number;
      y: number;
      width: number;
      height: number;
      [key: string]: unknown;
    }>;
    caption(text: string): void;
  };
}
