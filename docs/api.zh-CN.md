# 本机 API

[English](api.md) | **简体中文**

统一前缀为 `/api/v1`。成功响应使用 `{"data": ...}`，失败返回 `{"data":null,"error":"说明"}`。读取 `GET /session` 可以取得当前进程的令牌，修改操作通过 `X-Continuum-Token` 请求头携带令牌。浏览器请求须同源。本服务仅供本机用户使用。界面通过 `Accept-Language` 指定服务回复的语言；未发送该请求头的已有客户端默认使用中文。

| 资源 | 主要操作 |
| --- | --- |
| 主 Bot | 用 `GET /main-bot` 读取内置身份，向 `PATCH /main-bot` 提交不含 ID 的[配置](../packages/contracts/src/bots.ts)。可选的 `folders` 字段沿用自定义 Bot 的目录格式。`dailyRuns` 和 `dailyTokens` 为 0 表示不限。返回今日总次数 `todayRuns`、其中的对话与筛选次数 `todayChat` 和可为空的 `todayTokens`。超限拦截消息理解时返回 HTTP 429。主 Bot 继续使用 `/conversation/messages`，不走自定义 Bot 私聊接口。 |
| 技能历史 | `GET /bots/:id/skill-history` 按从新到旧返回最近 20 份非空技能记录，包含被替换的能力版本号、替换时间 `savedAt` 和 `skills`。选取旧版文本，去掉共享引用，使用当前 `capabilityRevision` 提交主 Bot 或自定义 Bot 的设置。版本过期返回 409。 |
| 私聊示例 | `POST /bots` 和 `PATCH /bots/:id` 可传入最多 1000 字符的 `privateStarter`。省略时保留原值，传空串时删除。只有 `GET /bots/:id` 返回已保存的示例，不会产生待发消息。 |
| 沿用已有 Bot | `GET /bot-creator/templates/:id` 返回建议的新名称、头像、职责和已启用的技能文本。不会调用模型，也不返回共享技能引用或私聊资料。主 Bot 和不存在的 ID 返回 404。 |
| Bot 创建助手 | `POST /bot-creator/draft` 按[草稿契约](../packages/contracts/src/bot-creator.ts)接收 `{provider,message,context?}`。传入界面显示的主 Bot 执行器，执行器不一致返回 409，额度不足返回 429。首次可能返回空草稿和最多三个选项。每项包含标题 `label`（最多 48 字符）和交付说明 `description`（最多 160 字符），兼容旧的纯文本选项。`message` 只传编辑后的回答。回答追问时附上 `context: {request,question}`，改稿时附上 `context: {draft}`。成功返回 `{reply,choices,draft}`，不会创建 Bot 或发送消息。确认后另调 `POST /bots`。 |
| Bot | `GET /bots` 列出 Bot，`POST /bots` 创建，`PATCH /bots/:id` 替换[完整配置](../packages/contracts/src/bots.ts)。`folders` 是按顺序排列的 `{path,writable}` 数组，主目录排在第一位。`GET /bots/:id` 返回最近 80 轮消息、今日运行次数和已上报的 token。用 `?before=seq` 翻旧页，用 `?since=version` 取变化。`more` 为真时分别用首条 seq 或返回的 version 继续。按消息 ID 合并，按 seq 排序。向 `POST /bots/:id/messages` 传入 `{key,text}`，每条消息使用独立的 UUID 作为 key。 |
| Bot 会话 | `GET /bots/:id/conversations` 列出当前和已归档会话。向同一路径 POST `{}` 创建，PATCH `{id,action}` 归档、恢复或删除（archive、restore、delete），重命名用 `{id,action:"rename",title}`。写入后返回应打开的会话 ID。删除时保留本地运行和用量记录。读取 Bot 详情的查询串和发消息的请求体可传 `conversationId`，默认使用最近活跃的未归档会话。翻页和增量同步时应固定使用返回的 `conversation.id`。 |
| 手动标记未读 | 向 `/chat-replies/unread` POST `{scope: "bot" 或 "group", id: 消息 UUID}`，仅接受未归档话题中已有答复的消息。重复标记返回同一提醒编号。手动标记的侧栏目标包含 `unread.mark`，消息上有 `manualUnread`。向 `/chat-replies/read` POST `{ids: [提醒编号], manual: true}` 取消。自动已读不会清除手动提醒。答复更新后会得到新编号。 |
| 未读回复 | `GET /bots` 和 `GET /groups` 返回的 `unread` 指向最早的未读回复，包含 thread、title 和 seq。没有未读回复时省略。私聊和群聊消息中的 `unreadId` 是该次回复的编号。向 `/chat-replies/read` POST `{ids: [1, 2]}`，提交 1 至 80 个已看到的编号，返回实际清除数。已读或已被替换的编号会忽略。收到事件流的 `unread` 事件后刷新列表。 |
| 草稿 | `GET /conversation/draft-targets?ids=…` 接收 1 至 80 个用逗号分开的会话 UUID。返回可编辑私聊和群聊的类别、会话编号、所属 Bot 或群聊的编号、名称和话题标题。忽略不存在、已归档或已删除的会话。草稿正文留在当前标签页。 |
| 引用消息预览 | `POST /conversation/preview` 接收 `scope`（main、bot 或 group）、消息 UUID `id` 和正整数 `seq`。私聊和群聊还需要 `owner`、`thread` 两个 UUID 和 `part`（question 或 reply）。返回创建时间、是否为提问、可选会话名和最多 240 个字符的摘录，超长时加省略号。找不到目标时返回 null。查阅预览不会标记已读。 |
| 会话内查找 | `POST /conversation/search` 只读本机消息。提交 `scope`（main、bot 或 group）和 1 至 160 字的 `query`，私聊和群聊还需在 `id` 中指定会话或话题 UUID。按原文匹配，`matches` 从新到旧返回最多 25 条，每条包含 `id`、`seq`、`created` 及命中的提问或回复片段（`question`、`reply`）。若 `more` 为真，把最后一条的 seq 作为 `before` 继续。关键词只放在请求体里。排除已归档或已删除的私聊、审批控件和运行过程记录。 |
| Bot 定时委托 | `GET /bots/:id/schedules` 和 `GET /main-bot/schedules` 分别列出自定义 Bot 和主 Bot 名下的定时委托。每项委托只列一次，返回编号、标题、排期状态、本轮执行状态 `runStatus` 和最早的有效时间 `nextAt`。暂停或受阻时，时间为 null。查询不会触发执行。 |
| 补交文件 | 暂停消息有 `fileRepair: "available"` 时，向 `/conversation/messages/:id/repair-files` 提交空对象。若带有 `repairTeam`，其中列出原作者与复核员。服务端根据原回执确定文件和成员。重复请求只确认已排队的补交。 |
| 答复协作成员 | 主对话暂停消息带有 `teamQuestion` 时，向 `POST /conversation/messages` 提交 `key`、`text`、`replyTo`（消息编号）和 `answerRun`（提问运行编号）。只接受文字。相同请求重发返回原回执。过期的答复返回 409。 |
| 分派 | `POST /conversation/messages` 可直接描述即时协作任务，主 Bot 从 `automatic=true` 的可用成员中组队。也可用 `@名称` 直接点名，后面可加 `/daily HH:mm`。通过 `GET /goals/:id` 的 `tasks` 核对分工及状态。向 `POST /connector-subscriptions` 传入 `botId` 可指定接收事件的 Bot，省略时使用默认执行器。 |
| 记忆管理 | `GET /memory/manager` 返回已保存的记忆及来源、项目规则最近的使用、待确认建议和正在累计的选择。向 `/conversation/memory/:id` POST `{"apply":true}` 或 `{"apply":false}` 采纳或忽略建议，响应携带实际回执文本。 |
| 项目选择的记忆依据 | 主对话消息的 `projectMemories` 列出命中的规则和当时的项目。调用 `GET /conversation/project-memory/:id` 查看来源消息和规则现状。向同一路径 POST `{"workspaceId":"…"}` 更正目录或 `{"forget":true}` 忘记规则；版本冲突返回 HTTP 409。 |
| GitLab 应用登记与授权 | 向 `/connectors/gitlab/setup` POST 服务地址 `base` 可取得应登记的本机回调地址。向 `/connectors/gitlab/instances` POST `base` 和 `client_id` 保存应用。向 `/connectors/gitlab/instances/:id/authorize` POST，取得浏览器地址及本次授权编号。在 `/connectors/gitlab/authorization/:id` 下向 `status` 或 `cancel` 发起 POST，授权成功会返回本地账号编号。向 `authorize` 传 `{"manual":true}` 开始手动 PKCE 授权。此模式可附带 `redirect_uri`（HTTPS 地址或本机 HTTP 地址），仅本次生效。留空或省略时使用已保存的回调地址。将 `{"callback":"<完整回调地址>"}` POST 到 `/connectors/gitlab/authorization/:id/callback`，再读取 `status` 获取结果。刷新页面时，可以通过 `status.manual` 找回进行中的手动授权链接和服务编号。 |
| 编辑 GitLab 应用配置 | `GET /connectors` 返回各实例的实际回调地址 `redirect_uri` 和版本 `revision`。向 `/connectors/gitlab/instances/:id` POST `base`、`client_id`、可选的 `redirect_uri` 及当前 `revision`。省略回调地址可恢复默认值。登记和团队导入也支持 `redirect_uri`。版本过期或应用配置冲突会返回 HTTP 409。 |
| GitLab 项目监听 | 在 `/connectors/gitlab/accounts/:id` 下向 `repositories` POST 列出成员项目，向 `watch` POST `sources` 数组添加监听。向 `disconnect` POST 断开本机账号，或通过 `POST /connectors/:id/disconnect` 单独移除一个项目的监听。 |
| GitHub 网页授权 | `POST /connectors/github/device` 返回本机会话编号、显示给用户的短码、到期时间戳（毫秒）和轮询间隔（秒）。在 `/connectors/github/device/:id` 下，向 `poll` 发 POST 请求，直到状态变为 `choose`、`denied` 或 `expired`。向 `repositories` 发 POST 请求可查看或刷新已授权仓库。向 `connect` 提交 `{ "source": "owner/name" }` 保存连接，或向 `cancel` 发 POST 请求取消。安装应用的入口由 `GET /connectors` 返回。 |
| 管理监听仓库 | 短码授权完成后向 `/connectors/github/device/:id/account` 发 POST 保存账号。向 `/connectors/github/manager` 发 POST 重新打开已有授权；没有可用账号时返回 null。在 `/connectors/github/accounts/:id` 下向 `repositories` 发 POST 查看授权仓库，向 `watch` 提交 `sources` 数组添加选中的仓库。每项返回仓库名以及连接编号或错误。按连接编号取消单个监听。 |
| 连接器 | `GET /connectors` 查看平台清单、连接健康状态和订阅。向 `POST /connectors` 提交平台和来源可验证匿名公开仓库。需要身份授权的连接使用 GitHub 网页授权流程。`POST /connectors/:id/sync` 立即检查；出现历史缺口时传 `resetGap: true` 接受新起点。`POST /connectors/:id/disconnect` 停止读取、暂停规则并释放该来源对凭据的引用。 |
| 订阅 | `GET /connectors/drafts/:id` 读取主对话建议的预览。`POST /connector-subscriptions` 提交请求键、连接、事件、条件、项目和指令；编辑时附上订阅编号和版本。`POST /connector-subscriptions/:id` 按版本暂停或恢复。`GET /connectors/:id/history?search=…` 读取最近 100 个事件，或按事件编号、资源全名精确查找，同时返回订阅判定和委托编号。 |
| 系统 | GET /health、/system/status、/settings、/agent-connections。POST /agent-connections/check 接受 `{"provider":"claude"}`，省略时检查 Codex。 |
| 执行器 | `PATCH /settings` 和 `PATCH /main-bot` 共用同一个 `provider`，可选 `codex`（默认）或 `claude`。主 Bot 的对话、热榜筛选和新委托使用该执行器，模型自动选择。已有委托保留原执行器和之前指定的模型。`POST /goals` 还支持 `demo`。 |
| 运行监测 | GET /system/monitor：`sampledAt`、`processes`（采样失败为 null）、`tasks`；仅在读取时采样，3 秒内复用进程快照。 |
| 服务重启 | `GET /settings` 的 `service` 提供 `instance` 和 `canRestart`。同源 `POST /system/restart` 需会话令牌和 `{ "instance": "当前实例 UUID" }`。收到 `accepted` 仅表示已受理；以 `GET /health` 返回不同的 `instance` 且 `ready: true` 为准。 |
| 自动选模 | `GET /models` 返回可见通用文本模型、三档候选与最近 20 次调用。`GET /runs/:id` 的 `selection` 返回本轮选择与已报告用量，历史运行可能为 null。 |
| 设置 | PATCH /settings；POST /workspaces；PATCH /workspaces/:id |
| 目标 | GET、POST /goals；GET、PATCH /goals/:id；POST /goals/:id/check |
| 控制 | POST /goals/:id/start、/pause、/resume、/interrupt；POST /runs/:id/reconcile |
| 运行 | GET /goals/:id/runs、/runs/:id、/runs/:id/events、/runs/:id/artifacts |
| 进展和证据 | GET /stories、/stories/:id、/stories/:id/events、/events/:id |
| 简报 | GET /briefings、/briefings/:id；POST /briefings/generate、/briefings/:id/acknowledge |
| 收件箱 | GET /inbox、/inbox/:id；POST /inbox/:id/decision |
| 跟进 | POST /chat/messages；目标详情返回指令历史 |
| 主对话消息 | `POST /conversation/messages` 接受 `text`、唯一的 UUID `key`，以及可选的回复消息 ID `replyTo` 或委托 ID `focus`。成功后返回已保存的 `id`、`seq`、`created`、`body`。重试沿用原请求。读取历史与更新见[主对话同步](#主对话同步)。 |
| 文件内查找 | 向 `/conversation/file-text` POST `{message, path}`（原回复编号与引用路径）或 `{artifact}`（已核验的文件记录编号）。服务重新检查本轮项目仍然启用且文件位置有效，返回不超过 512 KiB 的 UTF-8 文本。关键词匹配在页面内进行。只提交路径无效，文件超限返回 413。 |
| 回复中的文件 | `GET /conversation/messages/:id/files` 列出这条回复引用且能在本轮项目中打开或预览的本地文件。每项包含原文中的路径 `reference`、能否打开 `canOpen` 和能否预览 `canPreview`。打开或预览时会再次检查路径。 |
| 主对话审批 | `GET /conversation` 将已提醒的操作审批按委托汇总，返回委托 ID、总数、待处理数及下一项待办 ID。用 `GET /conversation/approvals/:id` 按委托读取明细，每页 30 条，`before` 取上一页最后一条的 `seq`。 |
| 主对话中的目录提醒 | `GET /conversation` 返回提醒及原路径。向 `POST /conversation/directories/:id` 传 `{}` 可立即检查原目录，传 `{"path":"/new/project"}` 可为这项委托确认新位置。`:id` 为提醒消息的 ID。同一提醒重试会返回已有处理结果。 |
| 计划 | POST /goals/:id/schedules、/schedules/:id/stop；PATCH /goals/:id/limits |
| 活动 | GET /activity、/stream |

新建目标提供 `title, description, criteria[], workspaceId, provider`。启动请求提供 UUID 格式的 `key`；携带 `continue:true` 可继续上次已有线程。审批答复提供 `decision, version, key`。审批使用 approve、deny、defer。输入类请求用 answer 和 answers。失联核对使用 record、observed 和 note。过期或并发竞争返回 409。输入错误及策略拒绝返回 422。

Codex 在已有项目使用按需审批（`on-request`），沙箱内的常规操作直接执行。新建或恢复会话时，默认由 Codex 自动审核符合条件的请求（`auto_review`）。需要手动审批时，可在启动 Continuum 服务时设置 `CONTINUUM_MANUAL_APPROVALS=1`。Codex 转交给用户的审批带有 `single_use: 1`。当 `GET /inbox/:id` 返回 `allow_for_session: true` 时，可提交 `decision: "approve_session"`。Codex 收到 `acceptForSession` 后，可在当前会话中对匹配的请求沿用这次决定。命令有遮盖时需先在本机核对并携带 `reviewKey`。以下本轮授权和委托授权适用于 `single_use: 0` 的历史请求。

当待处理审批返回 `allow_for_run: 1` 时，可提交 `decision: "approve_run"`。它批准当前请求，并允许同一轮 Codex 执行中符合条件的待批命令和文件修改。每次答复都会重新检查项目授权。额外权限和补充信息继续单独询问。自动批准的决策记录用 `actor: "run_grant"` 标记，记录详情中的 `grant` 指向用户最初批准的请求。运行结束、断线或工作台重启后授权失效。

同一类待处理审批也接受 `decision: "approve_goal"`。这会把授权保存在本机，只用于这项委托在当前项目中的常规操作，后续手动或定时运行均可沿用。暂停期间不自动批准。结束委托、更换项目或停用项目会取消委托授权。自动批准记为 `actor: "goal_grant"`，详情中的 `grant` 指向原始审批。委托详情 `GET /goals/:id` 返回 `approvalGrant`（原审批 ID 或 null）。向 `POST /goals/:id/revoke-approval` 提交 `{"grant":"原审批 ID"}` 可撤销它。

对于 `masked_command: 1` 的待处理命令，本机会话可向 `POST /inbox/:id/review` 提交当前 `version`，临时查看原始命令和执行目录。选择 `approve` 或 `approve_goal` 时带上响应的 `reviewKey`。选择委托授权后，同一委托后续符合条件的脱敏命令可自动通过。普通委托授权和本轮授权不会自动扩大。委托详情的 `maskedCommandGrant` 指向这次扩展授权的审批；撤销委托授权时一并撤销。历史记录仅包含脱敏预览。

列表通常接受 limit 和 offset。活动列表可按 goalId、runId、provider、severity、type、search 过滤。活动不带 cursor 时逆序，带 cursor 时返回该序号以后的事件并升序排列。故事证据支持 until，以便重现历史快照。

## 主对话同步

对话目录通过 `GET /conversation/turns?before=<seq>` 读取该序号之前最近的 50 条用户提问，按序号升序返回。`turns` 中包含消息 ID、序号、提问摘要和首条直接回复的摘要（如有），`more` 表示还有更早的提问。

1. **打开主对话。** `GET /conversation` 在 `data` 数组中返回最近最多 80 行，按 `seq` 从小到大排列。同一委托的操作审批合为一行。保存响应头 `X-Conversation-Version`，后续用它追更新。
2. **翻看更早的消息。** `GET /conversation?before=<当前最早一行的 seq>` 返回严格早于该行的一页，顺序相同。把结果加在列表前面，继续沿用原来的变更版本。
3. **补上变化。** `GET /stream` 在连接、重连和主对话变化时发送 `conversation` 事件，`data` 是当前变更版本。如果版本有差异，用上次已同步的版本请求 `GET /conversation/changes?since=<version>`。响应的 `data` 含 `rows`、`version`、`more`。按消息 `id` 合并，审批汇总按委托 `approvalGoal` 合并。每次处理后保存返回的 `version`，只要 `more` 为真就用它继续读。审批汇总可能把多条变更合成一行，不能用行数判断是否读完。

历史页和增量更新都返回 `quote`。回复消息时，`quote.type` 为 `message`，含原消息 ID、作者角色、类别、创建时间、来源和正文开头的 240 个字符。针对委托发送时，类型为 `goal`，含委托 ID 和当前标题。两者的预览文字都放在 `text` 字段里。普通消息的 `quote` 为 `null`。

例如，页面上已有一行操作审批。用户在另一个标签页处理后，`rows` 可以只返回更新后的汇总行。按 `approvalGoal` 替换原行就能显示最新待处理数。

同一条 SSE 连接也发送活动流的 `change` 事件，其 `id` 是原始活动的 SQLite 序号，`data` 含事件和目标标识。活动重放支持首次连接的 `cursor` 及重连的 `Last-Event-ID`。主对话的 `conversation` 事件只带版本数据，两种进度分别保存。心跳为 SSE 注释。
