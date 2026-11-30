import { existsSync } from "node:fs";
import { join } from "node:path";
export function findBrowser(env = process.env) {
  if (env.IDEAREEL_BROWSER)
    return existsSync(env.IDEAREEL_BROWSER) ? env.IDEAREEL_BROWSER : undefined;
  return [
    join(
      env.ProgramFiles ?? "C:/Program Files",
      "Google/Chrome/Application/chrome.exe",
    ),
    join(
      env["ProgramFiles(x86)"] ?? "C:/Program Files (x86)",
      "Microsoft/Edge/Application/msedge.exe",
    ),
    join(
      env.ProgramFiles ?? "C:/Program Files",
      "Microsoft/Edge/Application/msedge.exe",
    ),
  ].find((path) => existsSync(path));
}
