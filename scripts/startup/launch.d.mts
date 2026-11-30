import type { ChildProcess } from "node:child_process";
export function probeInstance(
  base: string,
  identity: string,
  fetcher?: typeof fetch,
): Promise<"same" | "foreign" | "free">;
export function launchConfig(
  root: string,
  env?: NodeJS.ProcessEnv,
): { port: number; base: string; dataRoot: string };
export function openBrowser(url: string): Promise<void>;
export function startServer(
  root: string,
  options?: {
    open?: boolean;
    log?: (message: string) => void;
    env?: NodeJS.ProcessEnv;
  },
): Promise<{
  reused: boolean;
  child?: ChildProcess;
  done: Promise<number>;
  stop: () => Promise<void>;
}>;
