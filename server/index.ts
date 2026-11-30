import { resolve } from "node:path";
import { buildApp } from "./app.js";
import { acquireLease } from "./lease.js";
const port = Number(process.env.IDEAREEL_PORT ?? 4327);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw new Error("IDEAREEL_PORT 必须是 1024–65535 之间的端口");
const dataRoot = resolve(process.env.IDEAREEL_DATA_DIR ?? ".local/data");
const releaseLease = await acquireLease(dataRoot);
process.once("exit", () => void releaseLease());
const { app, store, runner, sandbox, director, quality, production } = await buildApp(
  dataRoot,
  port,
);
try {
  store.recover();
  director.records.recover();
  await sandbox
    .recover()
    .catch(() =>
      console.error(
        "隔离渲染恢复未完成；可继续编辑，请检查 Docker 后重新启动工作台。",
      ),
    );
  await app.listen({ host: "127.0.0.1", port });
  console.log(`IdeaReel 已启动：http://127.0.0.1:${port}`);
} catch (e) {
  console.error("IdeaReel 启动失败，请检查端口是否被占用或数据目录权限。");
  await app.close();
  process.exit(1);
}
let closing = false;
const close = async () => {
  if (closing) return;
  closing = true;
  await production.stop();
  await quality.stop();
  await director.stop();
  await runner.stop();
  await sandbox.stop();
  app.server.closeAllConnections();
  await app.close();
  await releaseLease();
  process.exit(0);
};
process.on("SIGINT", () => void close());
process.on("SIGTERM", () => void close());

