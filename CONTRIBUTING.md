# 贡献指南

欢迎提交问题、文档修正和代码改进。项目自有源码使用 [Apache-2.0](LICENSE)，第三方内容保留原有许可；请确保你有权提交和授权贡献，不要复制来源或许可不清楚的代码、字体、图片和音频。

## 开发环境

当前验证范围是Windows x64、Node.js24、本机Docker Linux引擎及Chrome/Edge。按 [README](README.md) 从源码准备：

```powershell
npm run setup
npm run typecheck
npm test
npm run build
```

完整测试包含真实Windows本地中文语音和DPAPI测试，需要可用中文系统音色；云端模型和配音使用本机模拟服务，不需要真实Key。只有验证隔离绘图、浏览器交互或渲染改动时，再执行对应的 `test:sandbox`、`test:director` 或 `test:e2e`。

## 按改动范围验证

需要操作运行中工作台的浏览器验收，先在一个终端运行 `npm start`，再在另一个终端执行：

```powershell
npm run test:e2e
node scripts/acceptance-visuals.mjs
node scripts/acceptance-cues.mjs
```

浏览器验收会在运行实例中创建清楚标识的验收项目，截图写入 `.local/evidence`。执行前确认目标实例和数据目录，避免把测试项目当作用户内容。

涉及隔离绘图、媒体或导演编排时，按相应范围执行：

```powershell
npm run test:sandbox
npm run test:director
node scripts/test-phase3-runtime.mjs
node scripts/test-phase4-runtime.mjs
```

这些检查使用本机模拟模型、真实 Windows 语音、浏览器或 Docker；不调用付费服务，模拟结果不能证明真实服务可用或生成质量。隔离回归会创建带 IdeaReel 测试标签的临时容器并清理。修改沙箱运行时后可运行 `npm run sandbox:build`，再进行相应验证。

源码目录：`shared` 定义领域契约和时间轴；`server` 管理 HTTP、持久化、Provider、配音和导出；`web` 提供编辑器和媒体预览；`sandbox/runtime` 是预览与导出共用的隔离绘图内核。关键决策见 [架构文档](docs/architecture.md)，隔离策略及第三方修改见 [沙箱说明](sandbox/THIRD_PARTY_NOTICES.md)。

## 提交改动前

- 让一次改动解决一个清楚的问题，描述触发条件、修改后的行为和验证结果。
- 对行为变更加能复现问题的测试，保留失败、取消、版本冲突和预算边界。不要降低检查阈值或吞掉异常以取得通过结果。
- 依赖使用package-lock.json锁定；安全更新说明涉及哪些依赖及兼容验证，不夹带无关升级。
- 新增手写源码单文件不超过500行，按职责拆分；第三方原文件和标准许可证保持原文。
- 公共API、数据格式或迁移变化要补文档。已执行的历史迁移不直接修改，使用新迁移，并说明备份和恢复条件。
- 代码、测试、日志和截图中不包含真实Key、口令、私钥、个人数据库、私有服务地址或用户原始资料。演示使用合成数据。

## 报告问题

普通问题请提供系统和Node版本、复现步骤、预期与实际行为、脱敏后的错误信息；不要上传整个数据目录或服务配置。

安全问题按 [SECURITY.md](SECURITY.md) 处理，不在公开讨论中发布秘密或可直接利用的细节。

当前本地准备尚未创建公开仓库或发布地址。维护者在正式公开后提供仓库入口；本文不会虚构提交地址、维护者邮箱或CLA要求。
