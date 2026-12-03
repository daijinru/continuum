# Continuum · 本地委托工作台

[English](README.md) | **简体中文**

在一个主对话里交代事情、询问进度、接收结果。每项委托有自己的排期和偏好；你不用打开多个聊天室，也不用盯着执行日志。

想了解一句话如何变成几项委托、每轮结果又如何回到这段对话，可以看[主会话与委托架构图](docs/architecture.zh-CN.md#主对话与委托)。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/readme/zh-CN-dark.png">
  <img src="docs/screenshots/readme/zh-CN-light.png" alt="中文版主对话中的更新说明、关联委托，以及右上角的「中」语言图标和主题按钮">
</picture>

*正式界面，截图使用示例数据。* [浅色大图](docs/screenshots/readme/zh-CN-light.png) · [深色大图](docs/screenshots/readme/zh-CN-dark.png)

<details>
<summary>查看窄屏布局</summary>

<img src="docs/screenshots/readme/zh-CN-mobile.png" width="320" alt="375 像素窄屏：可折叠的导航和底部输入区">

</details>

## 在本机启动

已验证 macOS、Node.js 24.x（至少 24.10）、pnpm 10.4.1。

```sh
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm dev
```

打开 **<http://127.0.0.1:4317/>**。首次启动默认带有无需账号的 DEMO 记录；想从空工作台开始，在首次启动前把 `.env.example` 复制为 `.env`，加入 `CONTINUUM_SEED=0`。这不会清空已有数据。已有前端构建时可直接 `pnpm start`。

右上角主题按钮旁的图标显示当前语言（**EN** 或 **中**），点击即可切换。首次打开时跟随浏览器或桌面语言，手动选择后会记住。消息、项目名称和历史交付保留原文。

需要重启时，打开「设置 → 本地服务 → 重启服务」。工作台会释放数据库后以原来的端口和数据目录重新启动，页面确认新实例就绪后自动刷新。运行中的工作可能中断；建议先在「运行监测」查看。适用于支持 Node `process.execve` 的本机启动方式，包括 macOS 的 launchd 和 `pnpm start`。

自然语言研判与真实执行需要本机 Codex CLI 和有效登录，已验证的协议基线是 `0.169.1`。在「设置 → 检查连接」核对；DEMO 不代表模型已连接。

## macOS 桌面端

每次开始桌面开发时运行一次 `pnpm desktop:dev`。修改界面后，构建成功就会自动刷新窗口。构建出错时仍可使用上一版，保存修复后会再试。修改后台、执行器、共享包、数据库迁移或 Electron 代码时，窗口会提示有更新，默认等当前运行的委托结束再重启。要提前更新，点「立即重启更新」，再选「中断委托并重启」。选「继续等待」会让委托继续执行。更新后保留原来的页面和主对话草稿，关着的窗口会保持关闭。新增或升级依赖时需要先运行 `pnpm install`。

开发版使用独立的数据目录和系统分配的本机端口，可与安装版同时运行。从 Dock 或菜单栏可以打开工作台。网页开发入口 `pnpm dev` 在浏览器标签页显示同款图标。选择「完全退出」或在启动终端按 Ctrl+C 会结束这次桌面开发会话。用 `node tests/desktop-dev.mjs` 可以在临时源码和数据上验证自动更新。

在目标架构的 Mac 上安装依赖后运行 `pnpm desktop:package`，把输出的 `Continuum.app` 复制到「应用程序」，双击打开。这个本机签名的包自带 Node 和网页资源。新工作台默认使用空数据。真实执行仍需要已登录的 Codex CLI。

关闭最后一个窗口后，可以从菜单栏重新打开主对话；等待中的提醒会继续执行。「完全退出 Continuum」（⌘Q）同时停止本机服务。菜单栏的「登录时启动 Continuum」可选，登录启动时只显示菜单栏。用户手动退出后，下次打开才恢复调度。服务子进程意外退出时会重启，若一分钟内连续失败三次，会提示检查配置。

已有工作台切换前，先运行 `pnpm desktop:test`。它会打开刚构建的应用，使用临时数据检查关窗后的提醒、服务异常恢复和完全退出。正式切换前等运行中的委托结束，停用原工作台启动项，确认端口释放，备份原数据目录。可在 `~/Library/Application Support/Continuum/workbench.json` 中设置 `dataDirectory` 为原数据目录的绝对路径。若原服务使用特定的 Codex CLI，再将 `codexBinDirectory` 设为包含该命令的绝对目录。直接沿用原目录可以保留历史记录中引用的项目路径。回退时完全退出桌面端，再恢复原启动项。工作台默认监听本机 4317 端口。

### 发布 Mac 版

对仓库中的 AI 说“发版”，或运行 `pnpm harness release`。命令会选择日期标签，跟进 GitHub Actions，并验证公开的 Mac 下载包。[发版与续跑说明](docs/harness.zh-CN.md#发版)。

GitHub Actions 会在 Apple 芯片 Mac 上构建标签对应的提交，解压并测试应用，再把 ZIP 发布到 [GitHub Releases](https://github.com/daijinru/continuum/releases)。应用版本号与标签一致。安装包使用本机签名，未经 Apple 公证，macOS 首次打开时可能拦截。如果流程失败，可在 Actions 页面重新运行同一次发布。

## 试着交代两件事

> 帮我留意 GitHub 热榜上适合普通人用的新工具，有值得看的再说。另外，周五上午提醒我准备周会。

- 工作台在主对话里确认两项安排。「有变化再报」和「每天给我一份」是不同的承诺；读取失败不会被当成没有变化。
- 点 **问进度** 只查询记录，不重跑委托，也不会覆盖输入框里的草稿。点某条结果下的 **回复这条**，可以单独调整那项委托。发出的回复会引用原消息，从委托中继续对话则引用委托标题。点引用可以回看，刷新后也能找到。
- **我的委托** 查看排期与历史，**今日简报** 阅读交付、查看待决定的事。需要追溯时再展开「关联记录」。
- 点击侧栏底部的 **运行监测** 查看正在工作、等待决定、等待排期和暂停的委托，以及工作台和子进程的 CPU、常驻内存。可从进程明细打开关联运行；仅在监测页可见时自动采样。
- `⌘K` 聚焦输入，`⌘↵` 发送。未手动指定时跟随系统明暗外观。

Mac 版会在一轮委托完成、失败或中断时发送系统通知。关窗后仍能收到，点击即可查看对应的运行记录。可以在「系统设置 → 通知 → Continuum」调整横幅。

当前原生关注来源是 GitHub Trending 日榜；支持单次、每天、工作日的本地排期。定时提醒发到主对话。机器睡眠或服务关闭时不能准点执行，恢复后的补发提醒会标明原定时间。

## 在主对话里继续工作

**发送和翻历史。** 点发送后，消息立即出现在对话里，可以接着写下一条。如果消息显示「发送未确认」，在原消息上点「重试发送」，之前选的回复对象会保留。打开主对话会先看到最近的消息，向上点「查看更早的消息」可以逐页往回读。翻页或收到新回复时，正在读的旧消息会留在原处。断线重连后，页面会补上错过的消息和审批状态变化。

执行器明确要求即时送出的阶段结果或问题会直接出现在主对话；普通过程说明会在输入框上方按委托各显示一行，随执行更新。点击可查看完整运行记录，运行结束后该行自动收起。

**补充线索。** 如果委托停下来等资料，点问题下的「回复这条」补充即可。可以分几次回答，问进度时能看到还差什么。资料齐备后工作台会把回复交回原委托继续执行。

**指定项目。** 交代事情时提到项目名即可。每项委托分别匹配「设置 → 已授权项目」，归属不明确或首次需要授权时，工作台会在对话里询问。已经接下的委托如果因项目目录找不到而无法开始，会提醒一次。恢复原目录，或在提醒里为这项委托确认新位置，就能接着做。

**处理审批。** 已有项目中的 Codex 委托直接在工作目录沙箱内执行常规命令和文件修改。需要额外权限时，主对话会出现「去处理」入口。可以允许这一次或拒绝。支持会话授权的命令或文件修改还可选择「允许后续请求」，让 Codex 在当前会话内对匹配的请求沿用这次决定。命令预览有遮盖时，先点「在本机查看完整命令」核对原文再批准。

## 数据与执行边界

SQLite 默认在 `.local/continuum.sqlite`，API 监听本机回环地址。独立委托在专属目录的写入沙箱内运行，已有项目沿用其授权策略。运行失联时，工作台先核对上次执行到哪一步，再决定如何继续。[本机配置](.env.example)

**查看 token 用量。** 主对话输入框下方显示理解消息的用量，委托详情显示该项执行与筛选的用量，「设置」汇总工作台累计的输入、输出和总量。统计来自 Codex 上报的数据。没有用量记录的委托显示「暂无记录」，缓存和推理用量各只计入一次。

临时研判的用量来自 `codex exec --json` 的 `turn.completed.usage`。执行委托时，工作台按线程更新 `thread/tokenUsage/updated` 累计快照。要从本机会话日志生成日、月或会话报告，可以使用 [ccusage](https://ccusage.com/guide/codex/)。

## 开发与验证

```sh
pnpm harness status
pnpm lint
```

日常 PR 以 GitHub Actions 的 `lint` 为必需检查；按改动补跑 `pnpm typecheck`、`pnpm test`、`pnpm build` 或构建后的 `pnpm test:e2e`。浏览器测试使用临时数据库和 4389 端口，可设置 `CHROME_PATH`。`pnpm test:codex` 是独立的真实模型验收，需要有效登录并消耗模型配额。 在 macOS 上，构建后运行 `node tests/desktop-resume.mjs` 可用独立桌面实例和真实 Codex 验证批准、退出、重启及原线程续跑。

在 macOS 上，先运行 `pnpm desktop:package` 打包，再运行 `pnpm desktop:test:approvals`。测试使用已登录的 Codex 和独立的临时项目，分别在等待审批、仅查看完整命令、刚允许一次、刚拒绝时退出。每种情况都会在重启后从原进度消息继续，并在再次打开时核对只交付了一次。

使用同一安装包运行 `node tests/desktop-named-continuation.mjs`，可以验证两个项目之间的续跑。测试在一项委托执行时退出软件，重启后回复另一项委托的旧消息，点名继续中断的那一项。第三次打开时会核对原线程、两个目录中的实际文件和交付次数。

运行 `node --test tests/followup-evaluation.mjs`，可使用已登录的 Codex 模型回放主会话追问。测试使用临时数据和可控的执行器，核对每条消息进入了哪个委托，也覆盖重启后继续对话的情况。

运行 `node --test tests/followup-worker.mjs` 可连同真实执行器一起验收。测试在重启后将要求放宽为只看标题，并核对交付包含临时项目里两条带随机标识的标题。

工作分支推送后，用 `pnpm harness pr submit --issue N` 申请自动合并并跟到合入 **`main`**。若检查失败，在原分支修复、验证并推送，用 `pnpm harness pr watch <PR编号> --finish` 接续。合入后 harness 自动切回并同步 `main`，再清理已合并的本地分支。收尾回执和分支保留条件见 [分支清理](docs/harness.zh-CN.md#分支清理)。

第一次接手开发，可以从[开发交接](docs/development-handoff.zh-CN.md)了解一条消息如何变成委托，以及该从哪个测试开始。按需查阅[架构与恢复](docs/architecture.zh-CN.md)、[本机 API](docs/api.zh-CN.md)、[Codex 协议](docs/protocol.zh-CN.md)、[仓库 harness](docs/harness.zh-CN.md) 和[界面设计](design-demos/macos/direction-approved.zh-CN.md)。

## 许可证

Continuum 采用 [MIT 许可证](LICENSE)。
