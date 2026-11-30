# 第三方组件与来源

核对日期：2026-10-24。本文件记录当前已识别的主要第三方来源，不替换各组件自己的许可证，也不代表对所有间接依赖和容器系统包完成了法律审查。项目自有代码已采用 [Apache-2.0](LICENSE)，授权边界见 [许可说明](docs/license-recommendation.md)。

## 主要运行依赖

| 组件 | 当前版本 | 包声明许可证 |
| --- | --- | --- |
| @fastify/multipart | 10.1.4 | MIT |
| @fastify/static | 10.1.6 | MIT |
| fastify | 5.12.7 | MIT |
| ffmpeg-static | 5.3.0 | GPL-3.0-or-later |
| ffprobe-static | 3.1.0 | MIT，仅指包装包，二进制见下文 |
| pdfjs-dist | 6.4.299 | Apache-2.0 |
| playwright-core | 1.64.1 | Apache-2.0 |
| react / react-dom | 19.3.1 | MIT |
| sharp | 0.35.5 | Apache-2.0 |
| zod | 4.6.7 | MIT |

版本和来源锁定在 `package-lock.json`；完整依赖树还包括开发工具、平台二进制与间接依赖，应保留各包随附的许可证、版权及NOTICE。

## FFmpeg与ffprobe

本机已安装的Windows FFmpeg和ffprobe可执行文件均通过 `-L` 自报 **GPLv3或更新版本**。不能因为ffprobe-static的JavaScript包装包声明MIT，就把其携带的ffprobe二进制也视为MIT。

应用通过独立进程调用这些工具；源码仓库不纳入node_modules中的二进制。若以后再分发二进制、容器镜像或安装包，应核对实际编译选项、对应源码与分发要求，不能用本项目的Apache-2.0覆盖它们。[FFmpeg官方许可说明](https://ffmpeg.org/legal.html)

## Playwright与沙箱策略

`sandbox/seccomp-upstream.json`来自Microsoft Playwright，`sandbox/seccomp.json`为本项目记录过的策略调整。来源、版本、摘要和改动原因见 [沙箱第三方说明](sandbox/THIRD_PARTY_NOTICES.md)。

源文件对应的[Apache-2.0许可证副本](sandbox/licenses/Playwright-LICENSE.txt)和[Playwright NOTICE](sandbox/licenses/Playwright-NOTICE.txt)随仓库保留。Playwright自身的浏览器和其他第三方材料仍受各自许可证约束。

## 字体

当前使用系统或Docker基础镜像提供的字体；本项目未将Windows字体文件复制进源码目录。如果以后加入字体、图片或音效，需另行记录来源与许可。
