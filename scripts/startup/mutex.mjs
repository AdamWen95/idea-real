import { spawn } from "node:child_process";
/** @returns {Promise<() => Promise<void>>} */
export async function acquireMutex(name, helper) {
  if (process.platform !== "win32")
    throw Error("当前仅支持 Windows 实例互斥。");
  return new Promise((resolveLease, reject) => {
    const child = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        helper,
        "-Name",
        name,
      ],
      { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
    );
    let acquired = false,
      settled = false,
      releasing = false,
      output = "";
    const fail = (message) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill();
      reject(Error(message));
    };
    const timer = setTimeout(() => fail("Windows 互斥初始化超时。"), 10000);
    child.stdout.on("data", (b) => {
      output += b.toString();
      if (output.includes("BUSY"))
        fail("同一目录已有工作台或准备任务运行，请等待或关闭旧实例。");
      if (!settled && output.includes("READY")) {
        settled = true;
        acquired = true;
        clearTimeout(timer);
        resolveLease(
          () =>
            new Promise((done) => {
              releasing = true;
              if (child.exitCode !== null) {
                done();
                return;
              }
              const stop = setTimeout(() => child.kill(), 2000);
              child.once("exit", () => {
                clearTimeout(stop);
                done();
              });
              child.stdin.end();
            }),
        );
      }
    });
    child.stderr.on("data", () => {});
    child.stdin.on("error", () => {});
    child.on("error", () => fail("无法建立 Windows 实例互斥。"));
    child.on("exit", () => {
      if (!acquired) fail("Windows 实例互斥初始化失败。");
      else if (!releasing)
        throw Error("Windows 实例互斥意外丢失，已停止以避免并发写入。");
    });
  });
}
