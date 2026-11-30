import type { EnvironmentReport, EnvironmentCheck } from "./environment.mjs";
type Inspection = Partial<EnvironmentReport> & { blockers: EnvironmentCheck[] };
export function runNpm(root: string, args: string[]): Promise<void>;
export function prepareSource(
  root: string,
  ports?: {
    inspect?: () => Promise<Inspection>;
    run?: (args: string[]) => Promise<void>;
    log?: (message: string) => void;
    repair?: boolean;
  },
): Promise<EnvironmentReport>;
