export type EnvironmentCheck = {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
  fix: string;
  required: boolean;
};
export type EnvironmentReport = {
  checks: EnvironmentCheck[];
  blockers: EnvironmentCheck[];
  dependenciesReady: boolean;
  runtimeReady: boolean;
  appReady: boolean;
  dependencyHash: string;
  appHash: string;
  context?: string;
  browser?: string;
};
export type InspectPorts = {
  platform?: string;
  arch?: string;
  nodeVersion?: string;
  env?: NodeJS.ProcessEnv;
  command?: (file: string, args: string[]) => Promise<string>;
};
export function command(file: string, args: string[]): Promise<string>;
export function readJson(path: string): Promise<any>;
export function applicationHash(root: string): Promise<string>;
export function inspectEnvironment(
  root: string,
  ports?: InspectPorts,
): Promise<EnvironmentReport>;
export function printChecks(info: EnvironmentReport): void;
