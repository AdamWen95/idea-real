# 依赖审计修复记录

核对日期：2026-10-24。用户授权处理依赖审计问题、推荐许可证，明确暂不提交或推送。

## 修复范围

修复前npm audit报告fast-uri一个依赖项受影响，覆盖四个安全通告和两个已安装主版本。依赖由Fastify的校验/序列化链引入，应用没有直接声明fast-uri。

| 锁文件位置 | 修复前 | 修复后 | 上游允许范围 |
| --- | --- | --- | --- |
| node_modules/ajv/node_modules/fast-uri | 3.1.8 | 3.1.9 | AJV的^3.0.1 |
| node_modules/fast-uri | 4.2.2 | 4.2.3 | Fastify编译器/序列化器的^4.0.0 |

先在隔离目录解析候选锁文件，再检查差异。仅以上两条记录的version、resolved、integrity变化；package.json字节不变，没有新增override、跨主版本升级、工具链升级或其他依赖变动。

通告及修复版本依据：

- [编码scheme被解码成活动scheme](https://github.com/advisories/GHSA-w74x-v6f9-j3xg)
- [主机规范化混淆](https://github.com/advisories/GHSA-wjr9-j795-jxcr)
- [相对路径归一化改变引用含义](https://github.com/advisories/GHSA-xhq7-xmqj-769h)
- [suffix引用首段冒号引入scheme](https://github.com/advisories/GHSA-333x-w4r6-6crp)

## 验证

- 两个安装副本各覆盖四类安全回归，共8项。旧版失败，修复后通过；合法主机与相对解析行为同时检查。
- suffix最初测试没有显式构造无authority的路径引用；根据上游`reserved-path-normalization.test.js`补充`scheme:'x'`，并增加serialize路径断言。在独立诊断目录用旧3.1.8/4.2.2复验仍失败，新3.1.9/4.2.3通过，没有删减安全断言掩盖失败。
- `npm audit --json`：**0项漏洞**，日期以本记录为准；这是npm当前数据库对依赖树的检查，不代表应用、操作系统或容器不存在其他风险。
- 完整 **196项测试通过**；类型检查和构建通过，源码启动正常，实际浏览器设置页正常，无浏览器/服务端错误，Key不回显。
- 更新前确认没有进行中的制作任务，正常停止服务后安装。通过现有setup入口重新安装锁定依赖并构建；重启后项目、服务设置和调用记录摘要保持不变。
- 无真实模型或云端配音调用；回归包含临时数据下的真实Windows本地语音和DPAPI测试。
- 独立只读复核无P0/P1/P2问题；没有Git提交、标签或推送。

证据保存在`.local/open-source-prep/`：`audit-before.json`、`audit-after.json`、`lock-diff.json`、`regression-before.log`、`regression-after.log`、`suffix-before-after.json`、`tests-final.log`、`setup-upgrade.log`、`restart-verification.json`、`browser-smoke.json`。

旧版本库仅作为本地回归夹具保留在该忽略目录，不供服务使用，也不纳入源码分发。

## 许可证准备

本次审计修复完成时曾建议自有代码采用Apache-2.0。随后项目所有者已确认，根LICENSE与package.json许可字段已补齐。详见[许可说明](license-recommendation.md)与[第三方说明](../THIRD_PARTY_NOTICES.md)。

补齐了随源码分发的Playwright策略对应LICENSE/NOTICE副本。实际FFmpeg和ffprobe二进制都自报GPLv3+，已与ffprobe-static包装包的MIT声明区分。未把这项准备当作完整的全仓来源追溯或法律审查。
