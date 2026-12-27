# Continuum 应用开发交接

[English](development-handoff.md) | **简体中文**

收到改动需求时，先运行 `pnpm harness status`，查找并复用或创建对应的 Issue，再用这份交接说明查实现和测试。完整流程见[仓库协作约定](../AGENTS.zh-CN.md)。

## 用户为什么需要 Continuum

Continuum 是一个面向单用户、优先支持 macOS 的本地委托工作台。用户把事情交代一次，之后只需要在有结果、需要决定，或工作遇到阻碍时回来。这个设计参考了 [Super-agent 的注意力原则](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/main/docs/000-philosophy.md)。

- 用户在同一个主对话里用自然语言交代多件事、询问进度、纠正偏好，需要时才选择项目。委托详情用来核对单项工作的记录。
- 交付要让用户知道发生了什么，以及接下来需要做什么。先给用户能读的报告或能打开的软件，需要追溯时再展开运行依据。
- 石墨灰工作台采用窄侧栏、固定输入区和紧凑的消息流，靠文字、间距与分隔线区分层次。[界面设计与截图](../design-demos/macos/direction-approved.zh-CN.md)

## 一条消息如何变成两项委托

> “留意 GitHub 热榜上适合普通人用的新工具，有值得看的再说。另外，周五上午提醒我准备周会。”

这句话产生两项承诺。热榜委托在有值得推荐的工具时才发消息。如果用户说的是“每天给我一份”，即使当天没有新发现也要按约定交付。周五的提醒则到点直接写入主对话，无需启动 Codex。

随后问“现在都怎么样了？”，工作台直接汇总已有记录。在推荐下点「回复这条」说“以后少报插件”，只修改热榜委托。两项都活跃、又无法确定“先停一下”指哪项时，先询问用户。读取榜单失败要记为失败，暂停或修改过的委托也要在投递前重新核对。

## 从行为找到实现

主对话里可以有多项长期委托，每项用一个 `Goal` 保存。一次 `AgentRun` 代表一次执行尝试，Codex 的 thread 和 turn 记录执行器上下文。是否把结果交付到主对话，取决于这项委托约定的通知方式。

| 要改的行为 | 先读哪里 |
|---|---|
| 常驻群聊 | [群会话](../apps/web/src/GroupChat.tsx)复用长会话分页和滚动逻辑。[群聊受理](../apps/api/src/bot-groups.ts)只将允许自动接单的群成员交给主 Bot 规划，入队前再次核对成员。明确点名时直接进入原有队列。[独立回执](../migrations/070_bot_groups.sql)让调度器恢复进度，群结果只写回群聊。 |
| 技能历史 | [迁移 103](../migrations/103_bot_skill_history.sql)在修改 Bot 或更新共享库的同一事务内记录修改前的技能。[历史面板](../apps/web/src/SkillHistory.tsx)只把选中的一项复制到当前表单，保存时仍校验版本和权限。见[接口测试](../tests/bot-skill-history.test.ts)和[浏览器测试](../tests/browser/skill-history.spec.ts)。 |
| 私聊示例 | [迁移 102](../migrations/102_bot_chat_starters.sql)单独保存用户选择保留的示例。[私聊详情](../apps/api/src/bots.ts)读取示例，[空白对话](../apps/web/src/Bots.tsx)只允许填入空输入框。模板、任务指令、分派和列表都不读取示例。 |
| 内置 Bot 创建助手 | [侧栏固定入口](../apps/web/src/BotCreator.tsx)在当前标签页[暂存设计](../apps/web/src/creator-draft.ts)，包括还没填完的字段。刷新只恢复编辑内容，不重放请求。[分类示例](../apps/web/src/CreatorExamples.tsx)在本地追加，未编辑前可以替换或撤回。[浏览器测试](../tests/browser/creator-examples.spec.ts)覆盖编辑、语言和长度限制。[沿用配置](../apps/web/src/CreatorTemplate.tsx)仅从专用接口里选一项技能并复制文本，后续修改互不影响。[版本对比](../apps/web/src/CreatorRevisions.tsx)保留最近 5 次成功改稿前的内容。每版都保留当时的追问与回答。[追问选项](../packages/contracts/src/bot-creator.ts)包含标题和交付说明，也能读取旧版纯文字选项。[保留名称](../tests/browser/creator-name.spec.ts)在模型返回后由本地界面处理，手动改名和版本恢复仍然有效。改稿时模型只接收当前草稿和修改要求。重新回答时只发送原始需求、追问和新回答，未发送的改稿文字单独保留。独立页面让创建助手不会被分派任务、参加组队或混入自定义 Bot 列表。[起草服务](../apps/api/src/bot-creator.ts)复用主 Bot 的隔离模型调用，只传需求和追问上下文或编辑后的草稿。执行器、权限和自动接单由用户选。确认后沿用普通 Bot 创建接口并预填私聊草稿。见[接口测试](../tests/bot-creator.test.ts)与[私聊交接测试](../tests/browser/bot-creator.spec.ts)。 |
| 主 Bot 自动组队 | [消息理解](../apps/api/src/main-model.ts)同时规划分工和执行顺序。对已选项目中明确命名的文件交付，[项目文件权限](../apps/api/src/project-file-routing.ts)告诉主 Bot 各成员可写、只读或无法打开文件。当用户明确保留原件、只交付一个文件且上下文独立时，[简化规划](../apps/api/src/file-plan.ts)可先判断唯一合适的作者能否立即独立完成任务。核对输出文件名后，系统用完整原文生成委托。若明确要求按状态和截止时间筛选另一张表再按编号累计，直接走完整规划。这个判断只用用户原文，不读文件，也不要求组队。选择不明或结果无效时转为完整规划。[离线测试](../tests/file-plan.test.ts)核对两次调用的用量。如果只有一名自动成员配置了这个项目的可写目录，主 Bot 会在普通文件任务中优先考虑这名成员。职责相符时可由其单独交付。用户点名、单次组队授权和已登记的项目检查优先。入队前重新核对权限、候选作者的职责和模型提供方。对于误标为开发的两人文档、统计或跨表调整任务，主 Bot 可按原请求再核对一次。只有两次规划的作者和独立复核员一致、确认只需文件处理且没有预设项目检查，才改用文档验收。软件开发和混合任务保留原要求。[受理委托](../apps/api/src/main-conversation.ts)保留用户原话和等待选择项目的计划。[分派](../apps/api/src/bot-tasks.ts)重新核对成员资格，将先前各阶段成果传给后续成员。可离线运行 [Bot 测试](../tests/bots.test.ts)。`node tests/team-live.mjs --user-settings` 会在临时只读项目中调用两个真实执行器，消耗额度。去掉参数可使用终端中的 Claude 环境配置。 |
| 项目验收检查 | [项目设置](../apps/web/src/ProjectTest.tsx)保存精确参数。在选定项目明确修改源码并指定同一条已授权的沙箱测试时，[主 Bot](../apps/api/src/pinned-review.ts)会在有两名可用成员时要求开发和独立复核。支持先列两到三个源码文件及一份明确保持不变的 Node 测试，紧接着按数量要求修复源码。可重新规划一次，授权失效或仍缺复核时不入队。明确指定单人或只读的要求保留。[组队时绑定授权编号](../apps/api/src/project-checks.ts)，撤销授权后仍保留验收要求。桌面测试要求用[本机脚本](../scripts/authorize-desktop-test.ts)在项目外确认，单凭 HTTP 会话无法开启。[执行器](../packages/codex-adapter/src/check.ts)在首轮开发前运行一次预设沙箱测试以采集基线，桌面权限仅用于交卷后验收。基线不能替代验收结果。参见[进程测试](../tests/project-checks.test.ts)和[协作测试](../tests/bots.test.ts)。|
| 侧栏有 Bot 但打不开对话 | [Bot 详情](../apps/api/src/bots.ts)即使没有消息也会查询 `bot_folder_errors`。部分开发版数据库记录了第 52 次升级却缺少这张表。[第 55 次升级](../migrations/055_bot_folder_errors.sql)会在启动时补齐。见[旧数据库升级测试](../tests/bots.test.ts)。 |
| 新增事件来源或追查某条订阅为什么没有触发 | 先读[平台接口](../apps/api/src/connectors/provider.ts)，在[连接器清单](../apps/api/src/connectors/index.ts)登记。首个实现参考 [GitHub 模块](../apps/api/src/connectors/github/)和[脱敏样例](../apps/api/src/connectors/github/issue-labeled.json)。验证入口是 `node --test tests/connectors.test.ts` 和 `pnpm build && pnpm test:e2e connectors.spec.ts`。 自建 GitLab 的入口见[授权与读取模块](../apps/api/src/connectors/gitlab/)、[脱敏事件样例](../apps/api/src/connectors/gitlab/issue-label-added.json)和 [PKCE 与重启回归测试](../tests/gitlab.test.ts)。 |
| 输入一句话、回复归属、查进度、修改/暂停/恢复 | [`apps/api/src/main-conversation.ts`](../apps/api/src/main-conversation.ts)：`MainConversation.handle`、`progress`、`post`。明确归属和常见只读查询先用程序判断。没有已有委托时，首次在项目中按状态分组、按指定状态筛选记录（包括截至当日已付款的订单或已批准单据）或按正文状态归档的文件交付可直接进入常规规划。明确保护至少两份原件的派工请求中，“选择能按时做完的员工”属于分配条件，可跳过进度查询。已有委托、带回复或同时询问进度时仍保留进度判断。见[路由测试](../tests/status-planning.test.ts)。模型提议动作后，服务再校验和写入。 |
| 自然语言路由、热榜候选筛选 | [`apps/api/src/main-model.ts`](../apps/api/src/main-model.ts)：`interpret` 与 `chooseRepos`。只读研判与执行工作是不同职责，模型不能直接写库或自行扩大权限。 |
| 提醒、长期关注、重试和静默 | [`apps/api/src/main-agenda.ts`](../apps/api/src/main-agenda.ts)：`MainAgenda`。保存来源快照；先区分已观察与已通知，再决定是否发回主对话。连续三次失败提示一次；投递前检查委托是否仍有效。 |
| 普通任务、已有项目和恢复 | [`apps/api/src/service.ts`](../apps/api/src/service.ts) 管理运行和事务；[`apps/worker/src/index.ts`](../apps/worker/src/index.ts) 派发普通工作队列、处理旧排期和失联核对；[`packages/codex-adapter/src/`](../packages/codex-adapter/src/) 对接 Codex App Server。[Claude Code 适配器](../packages/claude-adapter/src/index.ts)负责临时研判和委托执行。[分流和恢复测试](../tests/claude.test.ts)。不要给同一委托接两套排期。 |
| 项目目录丢失、审批和撤销 | [目录恢复](../apps/api/src/directory-recovery.ts)保留待派发工作。项目决定工作在哪个目录执行，操作审批决定哪些动作可以执行。委托授权绑定当前委托和项目，可跨轮次。具体批准条件见[本机 API](api.zh-CN.md)。 |
| 审批范围和失效 | 从[服务](../apps/api/src/service.ts)的 `Service.decide` 开始。用[本轮审批](../tests/run-approvals.test.ts)和[委托授权](../tests/goal-approvals.test.ts)测试验证哪些决定可以沿用。 |
| 项目目录移动后重启 | 查看[服务](../apps/api/src/service.ts)的 `Service.recover`。[恢复测试](../tests/recovery.test.ts)在 Demo 等待审批时移动项目，重新打开数据库，再检查 API、旧审批和运行次数。[当时的启动故障](history/2026-11-23-spec-assessment.zh-CN.md#按优先级处理) |
| 防止重复执行 | 查看[调度器](../apps/worker/src/index.ts)如何认领租约、生成执行键。[委托测试](../tests/commission.test.ts)重复提交同一请求，[重启测试](../tests/recovery.test.ts)复现已派发的时段在租约过期后再次被检查。 |
| 消息、记忆与持久化 | 输入框与服务端共用[默认项目判断](../packages/contracts/src/chat-project.ts)。明确交付文件时，单纯的排序规则或单次计费规则可以跳过记忆判断。含偏好或有歧义的指令仍按常规流程处理。[`migrations/007_main_conversation.sql`](../migrations/007_main_conversation.sql)：`main_messages` / `main_refs` 是单一消息流及委托关联；`main_tasks` 保存排期、最近尝试与最近成功；`main_observations` 是观察快照；`main_notified` 是已推荐记录。**已观察、已通知、用户已读是三件不同的事。** |
| 消息发送、同步和翻历史 | [发送队列](../apps/web/src/conversation-outbox.ts)保留发送键和回复对象。主对话和自定义 Bot 共用[分页与增量合并逻辑](../apps/web/src/useHistory.ts)和[滚动逻辑](../apps/web/src/HistoryViewport.tsx)。恢复阅读位置时，Virtuoso 可能误报已到底部。自动跟随新消息前，要确认页面实际离底部有多远。收到新消息后只跟随到列表高度稳定，用户开始滚动就停止校正。[Bot 长对话测试](../tests/browser/bots.spec.ts)覆盖了这个场景。若让 Virtuoso 按序号跳到末尾，较早的消息改变行高时可能再次触发跳转，把刚向上滚动的读者拉回底部。[同步接口](api.zh-CN.md#主对话同步)说明旧审批的状态变化如何回到已打开的页面。 |
| 翻页后保持阅读位置 | [滚动逻辑](../apps/web/src/HistoryViewport.tsx)让 Virtuoso 在浏览器绘制前测量行高，避免已恢复位置的段落再次移动。展开长回复后跳到末页，列表会短暂变矮。只有已经滚到底又被挤回去时，才重新对齐底部，用户主动操作会取消校正。[万条消息测试](../tests/browser/conversation-history.spec.ts)会在收到新消息时和随后的几帧检查段落位置，再滚到底部并返回原处。 |
| 委托详情、简报与历史依据 | [委托详情](../apps/web/src/Goals.tsx)展示授权和交付记录。[今日简报](../apps/web/src/Feed.tsx)和[简报生成](../packages/briefing/src/index.ts)负责简报与历史快照。 |

SQLite 由本机 API 单实例持有写连接。改执行链路时，核对同一条指令重试、并发到达、暂停或重启后的结果。各进程的职责和恢复时序见[架构与数据流](architecture.zh-CN.md)。

每次受管检查都在项目之外分配私有临时目录，结束时核对目录身份再清理。沙箱可补跑构建和类型检查。[验收逻辑](../apps/api/src/team-verification.ts)要求最终改动后同时具备预设命令和实际测试的成功记录。

[权限中心](../apps/web/src/Permissions.tsx)通过[权限接口](../apps/api/src/permissions.ts)汇总待审批请求、可恢复的检查和项目权限。命令预览仍在收件箱查看。撤销时核对原审批 ID，避免旧页面撤销新授权。参见[审批测试](../tests/goal-approvals.test.ts)。

[项目检查](../packages/codex-adapter/src/check.ts)使用 argv 传首条命令，also 可追加最多三组参数。批量返回减少重复传入模型的上下文，各项仍有独立的沙箱进程、退出码和记录。修改前后分开检查，桌面授权不进入批次。开发反馈与独立审查共用 checkEvidence 对比结果，先保存沙箱检查记录，再返回对比结果。恢复旧线程时可能仍使用旧的工具定义。

[返修上下文](../apps/api/src/repair-context.ts)在分派时按原任务 ID 提取资料，与最终验收共用检查记录的筛选逻辑。只缩短交接文本，复验仍使用独立会话。日志内容不能授权操作。

权限受阻会暂缓原定的独立审查。[补测流程](../apps/api/src/check-retries.ts)在补测通过后恢复原计划。已有审查结果时，复验仍须核对余额。保留原问题记录，重启时不重放命令。

新建共用目录且指定交付文件时，[自动组队](../apps/api/src/document-team.ts)和派单采用相同的[文件权限判断](../apps/api/src/bot-capabilities.ts)。规划输入只增加权限类别。返回计划后重新检查候选人和权限，最后一位作者交稿后要有另一名可读文件的成员复核。[相关测试](../tests/bots.test.ts)覆盖缺少复核员、规划过程中权限变化和只讨论附件摘录的情况。

[任务附件](../apps/api/src/assignment-documents.ts)的正文直接放入执行指令。附件名只标明来源，不能据此查找本机同名文件。组队时，规划模型只接收任务说明与候选成员。实际交付的文件仍需打开核验。见[执行指令与恢复测试](../tests/bots.test.ts)。

[表格图表](../apps/web/src/TableChart.tsx)接收筛选后的全部记录，与 Excel 共用十进制数值检查。窄屏预览将数值移到条形上方，PNG 始终使用完整宽度。下载和加入草稿前均再次核对回执。[输入框](../apps/web/src/Conversation.tsx)沿用粘贴图片的限制并清除旧的收图确认，不会自动发送。[浏览器测试](../tests/browser/office-export.spec.ts)读取下载后的图像，验证正负方向、零值及窄屏筛选。

[查看表格](../apps/web/src/TableReview.tsx)在本地分页，最多 128 列、32,000 个单元格。先根据原表匹配所有行，再按列位置和原顺序取值，预览、图表与草稿共用结果。用于筛选的列可以不交接。再次核验回执后，将[按原分隔符编码的行](../packages/contracts/src/table-data.ts)交给现有草稿逻辑检查大小及脱敏。[浏览器测试](../tests/browser/office-export.spec.ts)覆盖跨页筛选、窄屏及原件变更。

[日程表识别](../packages/contracts/src/schedule-table.ts)只在 CSV、TSV 的文件核查结果中标记表头是否匹配。[日历预览](../apps/web/src/CalendarExport.tsx)仅用于完整且无需复核的交付，保存前重查原文件。预览按解析后的绝对时刻逐对检查，结束时刻不计入区间。只看重叠项时保留原序号，导出仍使用完整清单。[导出逻辑](../apps/web/src/calendar-output.ts)要求明确时区，按 [RFC 5545](https://www.rfc-editor.org/rfc/rfc5545.html) 处理文本转义和 UTF-8 折行。见[日历测试](../tests/calendar.test.ts)和[页面测试](../tests/browser/office-export.spec.ts)。

[PowerPoint 导出](../apps/web/src/PowerPointExport.tsx)在预览与保存时分别读取核查过的版本。后台线程只接受[简短提纲](../apps/web/src/briefing.ts)，遇到不支持的内容会停止转换。预览与[可编辑幻灯片](../apps/web/src/powerpoint-output.ts)共用布局，只在下载时加载生成库。参见[提纲限制](../tests/briefing.test.ts)和[浏览器复读与变更检查](../tests/browser/office-export.spec.ts)。

[PowerPoint 选页](../apps/web/src/slide-text.ts)按演示文稿的内部引用确定页序，只读取选中页的文本框和表格。跳过标为隐藏的页与形状，不跟随备注和媒体链接。[浏览器测试](../tests/browser/office-materials.spec.ts)检查页序、无效引用，以及手机和桌面发送的实际文字。

[文档复核](../apps/api/src/team-verification.ts)只影响交付状态。主 Bot 和复核员共用结论位置的规则，默认写在聊天回复。分工与原要求冲突时以原要求和用户明确补充为准。读取最后一轮实际工作中只读复核员报告的独立末行。忽略纯汇总和更早的草稿。开发验收、补证及等待答复各走原有判断流程。保留可下载的原件用于比对。[服务测试](../tests/bots.test.ts)覆盖复核结论，[浏览器测试](../tests/browser/task-documents.spec.ts)覆盖长报告。

[成员交接](../apps/api/src/team-handoff.ts)在分派时整理完整报告。无法识别的回复保留为普通文本。所有字段均为成员提供的资料。

[补证调度](../apps/api/src/team-evidence.ts)只接受指定只读成员按步骤编号提出的请求。一次事务预约补证和独立复核。仅为登记在案的只读补证步骤沿用复验的轮次计算方式。例如额度为 6.4 万 token 时，Claude 在一次调用中有两轮可读取和答复。总额度和最多 12 轮的限制不变。原有验收检查仍须满足，最终以新的复核结论为准。新增步骤不重复计入总预算。

[交接限额](../apps/api/src/team-handoff.ts)适用于报告文字。用户要求、待答问题和受管检查记录单独保留。[补证额度](../apps/api/src/team-evidence.ts)参考先前消耗且不超可用余额，执行器可能分批上报实际用量。

[消息文件解析](../apps/api/src/message-files.ts)在打开、查找正文和预览时复用交付版本，也核对指向同一文件的别名。新回执会记录只能预览或超过下载上限的文件版本，下载权限仍单独判断。见[文件链接测试](../tests/bots.test.ts)。

[复核结论补确认](../apps/api/src/document-confirmation.ts)适用于自动安排的两人项目文件交付。首次复核会明确提示通过、未通过和待核实的答复格式。结论缺失或格式含糊时，原复核员可在原会话内补答一次，沿用首次复核的文件版本、权限和预算。补答占用已有的一次续答机会，关闭文件工具和验收检查，不能再发起补证。明确否决、证据不足、文件变化或二次答复仍不明确都会暂停验收。系统保留首次复核意见，两次用量都计入复核员。

[编号脱敏核对](../apps/api/src/masked-column.ts)适用于单份具名 TXT 交付。同段中相邻的两句中文要求须明确指定星号数量、保留位数及无表头的竖线分列格式。列名须与要求中的编号名称对应。只保留列位置、列数、星号数和保留位数。每个非空行都要符合列数，指定列使用半角星号和字母或数字。交接、验收及补交都按记录的文件版本检查。要求不明确、末位内容和其他列仍需独立复核。[服务测试](../tests/bots.test.ts)覆盖错误放行、禁止下载和重启后补交。

若数组与合计同级，可用“只有”或“仅含”逐项列全 2 至 16 个顶层字段，每个字段用括号标注含义。[字段识别](../apps/api/src/json-item-fields.ts)跳过可选、重复和嵌套声明。仅保存排序后的字段名摘要和明确标注为数组的字段位置。已有明细检查继续生效。结构检查不能证明合计正确。

当用户用“包含”列出必填字段，并在最后注明一个数组时，系统按字段名摘要核对漏项和数组类型。比如“提交 report.json，包含 count（数量）、issues（问题编号字符串数组）。”这种检查允许多余的顶层字段，不判断计数值是否正确。业务测试仍按预先约定的完整答案评分。“只有”和“仅含”仍要求字段完全一致，以数组开头的报表仍按原规则处理。

两个数组也可共用类型说明。比如“交付 book.json，只有 kept、lost 两个编号字符串数组和 count（剩余数，整数）。”系统按排序后的字段位置和字段名摘要检查两个数组是否齐全、元素是否均为字符串，以及另一字段是否为安全整数。零也有效。名单是否漏人、排位是否正确、人数是否相符仍需另行核对。

只交付一个 JSON 文件时，也可以在同一行的下一句声明必填字段。比如“提交 book.json。rows 数组每项只有 code、name。”系统检查数组是否存在、每项字段是否齐全且无多余字段，允许其他顶层字段。这种写法中的日期和排序提示不触发值或顺序检查。系统不会跨示例、换行或其他交付文件关联要求。字段可选或前后要求冲突时不做此检查。

在 CSV 或 TSV 表头后，可以用中文逗号继续说明筛选条件或行的排序方式。此项只核对表头。后续说明改动表头或允许省略某些列时，不强制匹配原表头。

[交付要求核对](../apps/api/src/delivery-requirements.ts)只采用选定项目中用户原始消息里表达明确的中文交付要求。可核对 CSV/TSV 列名和顺序、指定的文档首行、明确要求的行间无空行，以及 JSON 顶层数组名称和是否只允许这一个字段。同句中[逐项列明](../apps/api/src/json-item-fields.ts)“每项只有”及 2 至 16 个互不重复的标识符时，逐行检查对象字段是否齐全且无多余项。只保留排好序的字段名集合摘要。遇到例外或可选字段时跳过这项核对。条数和数值仍需独立检查。明确声明[整数合计](../apps/api/src/json-totals.ts)时，按列名或无歧义的中文名称定位字段，核对整列之和、正数小计或负数绝对值之和。定义只用于对应名称，不执行任何表达式。列位置由排好序的字段名和摘要确定，明细与报告合计都须为安全整数，累加采用精确整数运算。含条件或有歧义时交由复核员判断。明确要求按单个字段的字典序升序排列时，还会检查每行的标识符。允许相同值，缺少字段、大小写混杂、含非 ASCII 字符或排序要求含糊时跳过顺序检查。语法和要求核对使用同一次版本检查和读取。内容不符会提示补交原因，超过 256 KiB 读取上限则无法验收这些要求。补交沿用首次规则。[离线测试](../tests/delivery-requirements.test.ts)分别检查语法正确但不符合要求的文件和正确样本。通过这些检查不能保证业务结论正确。

[文件清单](../apps/api/src/delivery-requests.ts)可以紧跟同段的背景说明。用户明确指定数量时，只有列全对应数量、名称互不重复的文件才会纳入交付要求。文件名与格式之间可用空格或逗号分隔，也可用“另交付”引出下一份。清单不全时只保留独立指定的交付命令。示例、询问和前文提到的输入文件不会被当作交付清单。调度和验收使用同一份清单。

[条款位置核对](../apps/api/src/project-insertions.ts)适用于已明确要求按批准批次升序修改、按合并顺序逐条编号且每条独占一行的文档。原文和变更记录都必须是受保护的文本原件，各不超过 64 KiB。原条款以方括号内的唯一编号定位。系统按批准的替换更新定位文字，仅记录最多八组应当相邻的条款摘要值。文字缺失、重复或改写，指令有歧义，或原件版本发生变化时，不据此认定位置有误。[测试](../tests/ordered-insertions.test.ts)覆盖前插、后插、撤回批次和冲突。

用户还明确要求未改动的文字及标点保持不变，并逐条重新编号时，[完整性核对](../apps/api/src/ordered-insertions.ts)将最终条文排序后只存一个摘要值。验收时去掉标题与编号，保留重复项进行比较。漏项、重复和文字不符与位置错误分开提示。批次有冲突、最终文字重复、要求节选或指定其他版式时不据此判断。原件变动后撤销依赖旧原件的判断并禁用补件。

[交付清单](../apps/api/src/delivery-checklist.ts)提醒作者提交前重新打开文件，逐项核对用户明确指定的要求。最后一位只读复核员可看到清单和交接版本中发现的差异，仍需独立检查业务内容。清单不包含文件正文、摘要值或验收结论。最终回执会另行核对文件。补交清单只列本次需要补齐的部分。

[原件核对](../apps/api/src/protected-inputs.ts)用于选定项目里的首次文件交付。有明确交付文件和保留要求时，“根据 orders.csv 核实各单是否超时”和“读取 stock.csv，判断各批次能否出库”都可以指定原件。判断资格时须明确业务对象和可识别的业务动作。询问能否读取、等待确认的指令不会因此获得权限。“rates.csv 的单价和 fees.csv 的费率”“jobs.csv 的工单分配给 staff.csv 的技师”这类两侧都注明用途的写法也会保护两份原件。仅提及接收方不会扩大保护范围。这类核实仍使用完整规划。用户明确要求保留原件时，只核对直接点名、位于项目根目录的 Markdown、文本、CSV、TSV 和 JSON，最多 8 份，每份不超过 256 KiB。跳过引用、附件任务、输出文件和不可信路径。只记录相对文件名、文件版本和内容摘要，在交接和最终交付时分别比对，重启后仍沿用原记录。发现替换、丢失或权限失效时，暂停验收和一键补交。核对数量只涵盖已识别的原件，不代表其他文件未变化或成果内容正确。

[文档复核版本](../migrations/100_delivery_reviews.sql)按同项目最后阶段的只读成员记录元数据。[交付核查](../apps/api/src/delivery-checks.ts)以复核成功时对应的派发记录为准，逐一比对指定和自动找到的文档。自动收集时保留第一份交接清单，即使它是空的。多个只读成员按路径核对版本，避免顺序不同造成误判。换版的文档不会获得下载权限或自动补交。补交和开发验收有各自的规则。

[自动收集](../apps/api/src/produced-documents.ts)只处理任务开始时为空且身份未变的专用目录，优先看同目录里已完成的变更和最终回复。若最后的只读复核仍然没有候选路径，再从每个 Codex 作者本轮最近 16 条成功命令中提取简单相对路径，每条最多检查 8,192 字符。不得执行命令、传递命令内容或遍历目录。见[交接、换版和移除测试](../tests/bots.test.ts)。

手动点名时，[交付路径](../apps/api/src/delivery-checks.ts)复用任务开始时保存的相对路径。只有新建共用目录中唯一的可写成员和之后的成员会收到这些路径。不能拼接其他步骤的自由文本，也不从附件提取路径。见[分工与重启测试](../tests/bots.test.ts)。

点名看图时，用户另外勾选 `imageReviewFolder` 才创建空目录。首步需要能写文件，后续步骤只读。[迁移 097](../migrations/097_image_workspaces.sql) 让文件核验和下载可以定位输出，同时保留原图逐步授权的边界。重发时也要核对这个选项。

[输入框](../apps/web/src/ProjectEntry.tsx)在成员名单加载完成时重新识别已输入的点名。等输入框失焦再关菜单可能使确认框在点击途中移位。[延迟加载测试](../tests/browser/chat-images.spec.ts)覆盖第一次勾选和更改后的重新确认。

[点名看图](../apps/api/src/image-team.ts)按顺序核对成员、执行器和配置版本。[迁移 096](../migrations/096_image_team_steps.sql)将每个原始步骤关联到同一条消息，不复制图片。排队中成员信息发生变化会停止该步，后续新消息不会继承收图资格。见[收图权限测试](../tests/bots.test.ts)与[浏览器测试](../tests/browser/chat-images.spec.ts)。

[团队补充要求](../apps/api/src/document-supplements.ts)只绑定到新建共用目录中正在执行的第一位作者，后续是另一名只读复核员。[迁移 095](../migrations/095_document_supplements.sql)独立存放回执，队列不会重复派单。仅将 Codex 明确接收或 Claude Code 已关联回复的要求交给复核员。重启时未确认的消息标记为不确定，复核员未确认修正则保留问题提示。见[服务测试](../tests/bots.test.ts)、[Claude Code 测试](../tests/claude.test.ts)和[浏览器测试](../tests/browser/task-documents.spec.ts)。

两位成员看图交付且明确否决后，[修订入口](../apps/api/src/document-revision.ts)核对原共用目录和原复核意见。[迁移 101](../migrations/101_image_revisions.sql)将本次确认的有序图片编号绑定到新修订。[逐步授权](../apps/api/src/image-team.ts)在派发时再次核对执行器、成员版本及原图顺序。两次委托均不把图片复制到任务目录，重发同一申请也不会新增修订。

[修订副本](../apps/api/src/document-revision.ts)通过[迁移 094](../migrations/094_document_revisions.sql)记录明确不通过的回执和原两次运行。仅限一个已核查的指定文本文件。在[对话框](../apps/web/src/DocumentRevision.tsx)提交修改要求后，服务重新核对两人的权限和原稿版本，再将原要求与意见作为普通资料放入新委托。新目录的根目录就是交付位置。重复提交相同内容只排队一次，复核不通过不会自动启动下一轮。见[服务回归](../tests/bots.test.ts)和[页面回归](../tests/browser/task-documents.spec.ts)。

[文件补交](../apps/api/src/delivery-repair.ts)只把缺交或不合格的项目列给作者。[补交核对](../apps/api/src/repair-evidence.ts)沿用初次记录的原件和已验收文档版本。点击补交时和排队后再次检查。若文件被替换或无法确认版本，则暂停补交。执行过程中发生变化时不能验收。连续多次补交也会核对先前通过的文档，保留原始回执。

[补交并复核](../apps/api/src/reviewed-repairs.ts)需要一位作者和另一位只读复核员。新建共用目录的规则不变。选定项目还要求有受保护的原件、新建的指定文本或数据文件、复核员明确通过后仍存在的文件缺口，以及可核实的剩余额度。[成员检查](../apps/api/src/delivery-participants.ts)要求两人仅有该项目目录的权限，补交和复核都要重查。文档修订和图片修订仍只适用于共用目录。[迁移 093](../migrations/093_reviewed_repairs.sql)记录原运行和已交文件的版本。首次回执与下载记录一起保留。复核等作者补交完毕才会启动，按原委托检查全部文件。调度时重查权限、用量和文件，交付时再比对版本。未通过时不再自动运行。[服务测试](../tests/bots.test.ts)与[浏览器测试](../tests/browser/task-documents.spec.ts)覆盖正常流程与失效情况。

[项目修订](../apps/api/src/project-revision.ts)适用于复核员明确退回并说明原因的情况。仅限有具体核查要求、原件未变、新建且可下载的单份文档。用户确认原地修订时必须带回原文件名，普通补交请求无法启动修订。排队和启动前核对两人权限、剩余额度、原件和交付件版本。脱敏、限长的复核意见仅作为执行者核查的材料。保留原回执，只有内容确实改变且原只读复核员明确通过，才可报告完成。再次拒绝不会继续循环。点名的输入文件未全部固定时不提供入口。若作者报告改动范围之外的文件，则停止复验。该判断只依据工具已报告的变更，不扫描目录，无法发现未报告的改动。复验结论相互矛盾时不能通过。

只有经确认退回、并且系统核实过复核意见的原作者，才会收到直接修改的提示，省去长任务的阶段汇报。复核意见只用于查证。原作者要检查实际文件，在授权范围内纠正已确认的错误，无法修改时说明缺口。只说打算修改不能通过验收。仍由原复核员独立复验，原有限额不变。普通补件或仿写按钮文字不会触发这条提示。

[成员答复](../apps/api/src/bot-tasks.ts)把问题、对应运行和用户文字绑定，并在一次事务内归档暂停消息和排队。[调度视图](../migrations/081_private_reviews.sql)只更新提问者的步骤。系统核对原线程、目录、权限版本、只读限制和剩余额度。提问前在同一目录成功写入的文件仍可交接。[服务测试](../tests/bots.test.ts)验证重启、重复答复和复验预留额度。[浏览器测试](../tests/browser/task-documents.spec.ts)覆盖小屏答复。

[协作调度](../apps/api/src/bot-tasks.ts)只取同一次运行最近的公开进展，最多 480 字符。禁止把 Claude 草稿、推理、工具参数或返回值保存为阶段成果。

[Codex](../packages/codex-adapter/src/index.ts) 为只读交卷预留 30%，其他工作预留 10%（最多 6.4 万）。交卷时拒绝新增托管检查，只读成员收到指令后再发起命令会中断。[Claude](../packages/claude-adapter/src/index.ts) 只读默认每 3.6 万 token 一轮。独立审查有局部改动时可多一轮，超过两个文件、记录有省略、检查缺失或失败、返修后复核可多两轮，至少一轮，最多每 2.2 万一轮且不超过 12 轮。CLI 启动时确定上限，实时用量保护照常生效。Codex 只读步骤连续两次用量增幅较大时，会把交卷预留提高至最多 50%。到轮次上限算中断。用量分批上报，仍可能超出阈值。

[团队协作](../apps/web/src/TeamActivity.tsx)在作者运行、失败或中断时显示[文件变更数](../apps/api/src/work-products.ts)。只查看当前运行中已完成的变更，从最近 33 条不同路径核对仍可访问的普通文件，去重显示至多 32 个。只读步骤、尝试操作、文字描述和较早轮次不计入。卡片不显示文件名或正文。重试前请先检查现有文件，计数不代表验收通过，也不会触发自动重跑。

[自动补交](../apps/api/src/team-recovery.ts)在扣除复验预留后至少剩 4.8 万 token 时，在同一事务内登记并排队。每个团队仅一次，上限 6.4 万。调度视图保留原任务身份、阶段和目录互斥。前后两次都记账，只有补交后的正式回复参与验收。运行 `node --test tests/bots.test.ts tests/claude.test.ts` 验证。

[调度器](../apps/api/src/service.ts)去除自动分工中与原始需求完全相同的内容。续接原团队线程时只补本轮要求、当前约束和验收条件。新线程仍保留原分工。

[进度提示](../apps/api/src/team-verification.ts)在每批检查结束后读取改动和实测记录。[托管检查](../packages/codex-adapter/src/check.ts)随原有结果返回变化的提示。只有改动后测试通过且无未解决的本地失败或过期检查时才提示交卷。提示不能证明覆盖充分，也不改变验收判定。后续成员单独接收当前预设检查的实测状态。改动前或其他轮次的记录不能证明本次已通过。

[批量查阅](../packages/codex-adapter/src/read-batch.ts)通过 Codex 的只读、禁网沙箱运行固定程序，参数单独传递。仅支持主目录下不超过 4 MiB 的普通 UTF-8 文本。查阅不能充当测试凭证。[测试](../tests/read-batch.test.ts)覆盖路径和重复读取。成员交接时列明章节或测试位置，避免重复查阅长文档。优先返回命中行，再补上下文，截断时提示未展示的位置。统计时分别记录 readBatch、batchIndex 为 1 的检查和普通命令。

[Claude 项目委托](../apps/api/src/project-brief.ts)只调整选定项目中单个 Bot 的首次执行。去掉开头点名后，须能按已知前缀核对脱敏任务与原文，才将任务提前。保留职责、记忆、技能、验收条件及后续回执。只有一个可写目录且与实际工作目录一致时，用文字说明范围，避免重复绝对路径。只读和多目录仍提供目录列表。[模拟 CLI 测试](../tests/claude.test.ts)核对首条消息和实际文件读写。拒绝执行不会触发自动重试或扩大权限。对于[普通项目团队](../apps/api/src/bot-tasks.ts)首次可写的 Claude 步骤，先展示核对过的原文，再展示分工。只有保存的委托与原文一致，且没有前序结果、待补充事项、补证轮次或软件验收时才省去重复的 JSON。普通项目团队末位 Claude 成员首次只读复核时，也把核实过的原文放在复核分工之前。只省去与原文完整首行相同且紧接完整分工的重复标题。JSON 中的 previousResults 保留前序报告，仅作核实线索。只读权限、文件核对、验收结论要求继续生效。委托内容有变化、续办、软件复核和补证仍使用原有交接格式。在单个已授权目录首次交付并明确指定要保留的原件时，Claude 作者或只读复核员会收到定位原件的提示。普通文本读取不传页码。搜索已获允许时才提示按全名精确查找。提示本身不会列目录或附加本机路径。

Claude 首次执行选定项目的原始委托时，如果只有一份点名文档、一位执笔者和随后一位只读复核者，[交接说明](../apps/api/src/bot-tasks.ts)会要求执笔者完成必要核对后直接交接，列明位置、验证和缺口。用户要求复查或有具体疑点时仍要核实。多份交付、委托不一致、软件验收和复核步骤保留原有长任务进度提示。提示不会强制终止正在执行的模型调用。

[Claude Code 执行器](../packages/claude-adapter/src/index.ts)按消息编号统计用量，按工具调用记录读写进度。同一条回复可以先到文字、再到多个工具调用。查阅开始表示一次尝试。[查阅回执](../packages/claude-adapter/src/lookup-outcomes.ts)在同一次运行中匹配顶层 Read、Glob 和 Grep，最多等待 256 项。搜索完成仍可能没有匹配项。忽略重放、嵌套调用、错误标记异常和相互冲突的回执。只记录操作类型及完成或失败，不保存查阅编号、路径、关键词、返回内容、错误详情和草稿。最终用量取自结果事件。可写任务中，只匹配同一会话的顶层 Write 或 Edit 及对应的成功回执。[服务](../apps/api/src/service.ts)核验文件后，只用相对路径记录变更，交接和下载时分别重新检查。[回归测试](../tests/claude.test.ts)覆盖分批到达和重放。

可写任务中，只有顶层 Write 或 Edit 明确报告失败，才记录操作类型和失败状态。再次尝试要有新编号，成功后仍要核实文件。[结果核对](../packages/claude-adapter/src/file-results.ts)会忽略格式异常或同一条消息里编号重复的结果。等待确认期间，同一编号若对应不同文件或工具，该次写入作废。最多跟踪 256 次未确认写入。只看到工具启动时，不能据此判定失败或已交付。

Claude Code 在当前会话内报告重试时，活动记录只保存重试标志及距上一条顶层事件的毫秒数。首条事件从本次执行开始计时。期间可能有工作未上报，无法据此推断网络耗时。忽略回放和嵌套事件，不保存错误正文和响应码。统计时把这类内部重试和 Continuum 重新发起的调用分开。

[Claude Code 执行器](../packages/claude-adapter/src/index.ts)在末行看到“待补充：无。”等明确表示没有问题的短语时，保留回复原文并正常交付。只对整行的标记值做判断。“无发票时如何处理？”等具体问题仍会等待用户答复。

主 Bot 只选择每步的复杂度档位，服务端按实现与审查中较高的一档分配独立审查预算（20、22.4 或 24 万，均含复验预留 8 万）。档位不全时保留原上限。[团队预算](../apps/api/src/team-budget.ts)通过[迁移 067](../migrations/067_team_reserves.sql)保存后续步骤预留和本步验证目标。首轮执行阈值只扣除后续预留，团队总量只计算一次原始额度。返修、补测后复验都核对实际余额。追问、返修和复验按原始步骤归集。恢复 Codex 会话后按线程累计用量的增量计费，Claude 按本次调用用量计算。

## 在隔离数据上验证

[开发协作实测](../tests/code-team-live.mjs)用两个临时项目调用真实模型，消耗两个账号的额度。执行 `node tests/code-team-live.mjs --user-settings` 使用已配置的 Claude 连接，省略选项则沿用终端设置。可追加 `codex` 或 `claude` 只测试指定的开发方。每组修复一个临界值错误，复核已有测试。程序逐字节核对源码及测试，只在另一目录中执行已知样例，并分别检查代码结果和团队验收状态。两个方向均需记录修改前的失败、修改后的预设测试通过、独立验收通过。合成附件仅含业务规则。[文件对照](../apps/api/src/project-comparison.ts)在开发开工前和派发复核时读取用户点名的文件，双方都要仍有同一项目的读取权限。[迁移 098](../migrations/098_project_comparisons.sql)只保存路径、项目身份和摘要。内存原稿在验收、缓存淘汰或一小时后释放。复核提示仅附带改动范围和短运算符变化。[复核指纹](../migrations/099_comparison_reviews.sql)按复核运行记录派发时的内容，[汇总验收](../apps/api/src/team-verification.ts)在判定通过前再次比对。恢复上下文不会刷新指纹。范围不涵盖其他文件和交付后的编辑。

[测试文件保护](../apps/api/src/test-file-comparison.ts)只用于首次委托的源码修改。用户须明确要求保留测试，并写出与项目沙箱授权完全相同的命令。当前支持项目根目录下不超过 16 KiB 的单个 Node 测试文件，文件名需带 test 或 spec 标记。[对照记录](../apps/api/src/project-comparison.ts)只保存该测试文件的版本和内容摘要，不把正文放入差异缓存。阅读清单里同时列出这份测试和两到三个不重复的源码文件，下一句明确要求按该数量修复源码时，可一起对照源码。手动列出的对照文件优先于推断的源码路径。重启后仍可判断文件是否改动，无法恢复精确的修改位置。运行预设测试、补测、独立复核和最终验收都须沿用原始版本。即使字节相同，替换文件也会使核验失效。其他脚本和桌面命令仍按原流程检查。

[Claude Code 项目补测](../apps/api/src/check-retries.ts)只适用于作者已经交卷、独立复核员还在等待、最后一次改动后的托管沙箱测试受阻的任务。命令摘要和原有可重复使用的授权都须匹配。排队、启动和收到结果时重查项目、工具权限版本、受保护的测试文件及当前受阻状态。[团队卡片](../apps/web/src/TeamActivity.tsx)说明补测条件。通过后恢复原有复核队列，重启不重放命令。[服务测试](../tests/bots.test.ts)覆盖记录过期、补测失败和中断。

[Claude Code 开发验收](../apps/api/src/claude-check.ts)只接入可写目录的预设沙箱测试。[独立执行器](../apps/api/src/standalone-check.ts)仅使用 Codex 命令通道。启动前检查授权、目录快照和当前权限。等待用户答复时不跑交卷检查，结束检查后才交接，中断要覆盖开工和交卷两个阶段。见[离线测试](../tests/claude.test.ts)。

[整数列小计](../apps/api/src/table-subtotals.ts)和时间窗口共用项目原始消息、权限检查和按版本读取原件的逻辑。须明确指定交付文件、保留原件并声明一条加减公式。最多读取 3 张点名的 CSV 或 TSV，每张不超过 16 KiB、32 列、200 条记录。只接受唯一一张含全部指定列的表。列标识符不得重复，可带中文含义，单元格须为安全整数。使用精确整数累加。末项需要[跨表调整](../apps/api/src/table-adjustments.ts)时，须写明唯一的截止日（含当天）、状态、日期列和按同一编号多批累加。调整表只有关联字段、日期、状态（`state` 或 `status`）和数量（`qty` 或 `quantity`）四列。关联值和状态值须精确匹配。最多提示 12 行调整后结果及行列位置。未知编号、映射歧义或未支持的调整会停用部分数值提示。系统不执行公式代码，也不据此验收。[测试](../tests/table-subtotals.test.ts)覆盖歧义、原件限制和行数上限。

[编号完整性核对](../apps/api/src/project-coverage.ts)只用于明确要求列全的 JSON 数组。受保护的 CSV 文件名去掉扩展名后须与数组同名。首列、排序键、逐项声明的首个字段须一致。原表上限为 200 条记录、32 列、16 KiB。编号须唯一，以英文字母开头，限 64 位英文字母、数字、下划线和连字符。只记录数量、字段摘要及排序后整份编号列表的摘要。比较时保留重复项。原表变更后，旧结论失效且不能补件。这个检查不判断排序、其他字段的业务结论或另行筛选的对外名单。

[JSON 跨表核对](../apps/api/src/project-adjustments.ts)要求两份受保护的原件保持不变，唯一的成果文件已列全明细字段并要求整数。编号字段须与关联键对应，数值字段须明确对应公式名称，可带原文明确指定的操作限定，例如补货单里的“补货前预计结余”。核对覆盖提示以外的行，只保存字段位置、编号摘要及编号与数值组合的摘要。若明确要求按整箱买够并且只列需要采购的商品，[采购名单核对](../apps/api/src/replenishment.ts)会按调整后的结余筛出低于安全库存的编号，只存编号集合摘要、字段摘要与数量。达到阈值就无需采购，全部达标时明细应为空。若明确标注采购箱数和采购件数，逐项用缺口除以每箱件数，向上取整得到最少箱数，再乘回每箱件数。只保存字段位置与编号、箱数、件数组合的整体摘要，能发现合计正确但不同商品数量互相抵消的错误。字段含义不清、识别到促销或加购条件、结果超出安全整数范围时不核对数量。缺列、箱规无效、识别到预算限制时跳过此项。[测试](../tests/project-replenishment.test.ts)覆盖合计自洽却漏项、重复、多列和空名单。其他筛选条件与含义不清的字段仍需复核。数值不符时禁止从回执下载，可按原流程手动补交。原件有变时停用旧的核对结论。[测试](../tests/project-adjustments.test.ts)覆盖带符号数值、部分交付和歧义。

[时间窗口核对](../apps/api/src/time-window-evidence.ts)只处理用户在选定项目中明确指定的一张 CSV 或 TSV 和一个时限。每位执行或复核成员按当前权限重新读取至多 16 KiB 和 200 条数据。对带时区的时间戳，[本地计算](../apps/api/src/table-intervals.ts)提供最多 12 组行列位置和秒数差。成员仍须核对记录归属和完整结果。附件、链接、多个时限及无权限输入均跳过。

[工作实测](../tests/work-benchmark/README.md)用同样的示例项目对比 Codex、Claude Code、点名单个 Bot、固定写作与复核分工、主 Bot 自主调度。按实际角色和模型配对，分别统计文件正确率、完整通过率、耗时和用量。`pnpm test` 只跑离线评分测试。超时或等待用户输入时，尚在执行的调用只保留已观察的耗时，不把临时读数当最终用量。此前已结束的调用仍可查，总用量和差额保持未知。实测需显式开启，会消耗模型额度。默认仍运行原来的 20 题。第 21 至 25 题须按编号显式选择，按三份输入同时核对 JSON 汇总和 CSV 明细，另有独立参考计算。第 26 至 30 题也须按编号选择，核对决定所依据的原始记录，并检查对外文稿是否遗漏信息或泄露内部细节。第 31 至 35 题检查库存、时间和容量受限时的安排，逐项核对计划和 CSV 明细。第 36 至 40 题要求同时修复两份源码并保留原测试。评分器比对补丁，不执行提交的代码。

[双执行器实测](../tests/dual-provider-live.mjs)需要手动运行。登录 Codex 和 Claude Code 后执行 `node tests/dual-provider-live.mjs --user-settings`。它会向模型提交合成资料，消耗两个账号的额度。省略选项时沿用终端的 Claude 连接。可在命令末尾加 `inventory` 或 `expenses` 单独验证一个方向。库存案例明确点名两位成员，报销案例由主 Bot 组队。测试检查共用目录、复核成员只读权限、模型标识、用量、下载文件的实际内容和独立计算结果。写入者只把交接码写进文件，复核者必须读出。模型标识来自本机配置的服务，无法独立证明远端模型身份。

从仓库根目录运行表中链接的 Node 回归测试。例如，运行 `node --test tests/recovery.test.ts` 可核对目录移动后的行为。

新检出按 [README](../README.zh-CN.md#在本机启动) 安装依赖并启动。若要确认默认端口上的工作台是否就绪，运行 `curl -fsS http://127.0.0.1:4317/api/v1/health` 并查看 `data.ready`。在 macOS 上独立试验时，可在安装依赖后运行 `CONTINUUM_DATA="$(mktemp -d)" CONTINUUM_SEED=0 PORT=4396 pnpm dev`，用临时空库和另一个端口验证。

| 要验证的行为 | 用哪组测试 |
| --- | --- |
| 一句话交代多件事、问进度、回复和断线后补读 | [主对话测试](../tests/main-conversation.test.ts)，运行 `node --test tests/main-conversation.test.ts`。调整下一次交付要求另见[委托测试](../tests/commission.test.ts)。 |
| 同一委托跨轮授权，同项目下其他委托仍单独审批 | [委托授权测试](../tests/goal-approvals.test.ts)，运行 `node --test tests/goal-approvals.test.ts`。 |
| 输入后立即显示、发送失败、审批折叠 | [主对话交互测试](../tests/browser/graphite.spec.ts)。 |
| 长会话空闲、收到新消息、翻页时的阅读位置 | [同步测试](../tests/browser/conversation-sync.spec.ts)检查空闲时的请求数。[主对话测试](../tests/browser/conversation-history.spec.ts)和 [Bot 测试](../tests/browser/bots.spec.ts)用 1 万条示例消息检查渲染行数、翻页后能否保留阅读位置，以及停在底部时能否自动跟随新消息。 |

运行上表的界面测试时，先 `pnpm build`，再运行 `pnpm test:e2e graphite.spec.ts conversation-sync.spec.ts conversation-history.spec.ts`。测试会启动隔离服务。运行完整浏览器套件时可用 `SCREENSHOT_DIR="$(mktemp -d)" pnpm test:e2e` 把截图写到临时目录。

## 判断一项委托的交付质量

普通工作可以把执行器的末条回复作为交付。核对具体结果时，还要查看报告、产物或关联的运行依据。持续关注则要同时考虑是否按约定提醒，以及提醒是否值得用户打开。可以用同一项关注观察五个工作日，记录哪些消息值得收到、哪些重复、何时漏报，以及何时必须主动问进度。

向新会话交接时，写明本次要解决的用户问题，然后附上对应的实现和测试入口。支持的来源、排期和提醒渠道见 [README](../README.zh-CN.md#试着交代两件事)。

首次独立审查与返修共用有限的已完成编辑记录，按项目相对路径定位。检查编号可追溯到事件。历史尝试或后续有改动的旧通过不能证明覆盖，审查员仍须独立核实原件和缺口。
