# 数据模型

## 原则

- MySQL 是唯一运行时数据源。
- `data/*.json` 和旧 `missionNotes/*.md` 仅在目标表为空时导入一次。
- 业务写入必须经过 `MysqlStore`、`MysqlDataStore` 或相应领域仓储，不能由浏览器直接拼接 SQL 或只更新镜像的一侧。
- 新表、字段必须带中文备注，并通过幂等迁移创建。
- 完整特工卡只维护一套实际 payload；其他表是镜像、索引、审批或状态记录。

## 权威数据关系

```mermaid
erDiagram
  users ||--o| agency_agents : binds
  users ||--o{ dice_rolls : rolls
  users ||--o{ agent_change_requests : requests
  agency_agents ||--o| agent_change_requests : pending_draft
  users ||--o{ inbox_email_reads : reads
  inbox_emails ||--o{ inbox_email_reads : has
  users ||--o{ inbox_emails : creates
  users ||--o{ agency_current_mission : updates
  app_documents ||--o{ agency_agents : "statuses sync"
  tldraw_campaigns ||--o{ tldraw_rooms : contains
  users ||--o{ tldraw_rooms : creates
  users ||--o{ tldraw_assets : uploads
  tldraw_campaigns ||--o{ tldraw_catalog_items : owns
  tldraw_assets ||--o{ tldraw_catalog_items : catalogs
  users ||--o{ tldraw_catalog_items : registers
  users ||--o{ chat_messages : sends
  users ||--o{ chat_channel_members : reads
  users ||--o{ chat_message_reactions : reacts
  users ||--o{ chat_custom_emojis : creates
  chat_channels ||--o{ chat_messages : contains
  chat_channels ||--o{ chat_channel_members : tracks
  chat_messages ||--o{ chat_message_mentions : mentions
  chat_messages ||--o{ chat_message_reactions : receives
  chat_attachments ||--o| chat_messages : attaches
  users ||--o{ music_tracks : creates
  users ||--o{ music_audit_logs : acts
  users ||--o| music_playback_state : updates
  music_tracks ||--o| music_playback_state : selected
  music_tracks ||--o{ music_audit_logs : concerns
  users ||--o{ agency_item_purchases : buys
  agency_agents ||--o{ agency_item_purchases : receives
  agency_items ||--o{ agency_item_purchases : snapshots
  users ||--o{ attendance_sessions : opens_or_closes
  attendance_sessions ||--o{ attendance_records : contains
  users ||--o{ attendance_records : clocks
  agency_agents ||--o{ attendance_records : identifies
  anomaly_question_templates ||--o{ anomaly_question_polls : instantiates
  agency_agents ||--o{ anomaly_question_polls : targets
  users ||--o{ anomaly_question_polls : initiates
  anomaly_question_polls ||--o{ anomaly_question_recipients : freezes
  users ||--o{ anomaly_question_recipients : answers
  anomaly_question_polls ||--o{ anomaly_unlock_notices : produces
  users ||--o{ anomaly_unlock_notices : receives
```

`app_documents.statuses` 与 `agency_agents` 不是两套可独立编辑的数据：

- `statuses.payload.agents` 保存完整特工卡并作为业务权威数据。
- `agency_agents` 保存可索引字段和同一特工 payload 镜像，用于绑定外键和审批。
- `putStatuses` 会调用 `syncAgentsFromStatuses`。
- `updateAgent`、`createAgent`、`deleteAgent` 都先修改 statuses，再同步镜像。

禁止直接 SQL 更新其中一边。

## 表说明

### `users`

登录账号和玩家绑定。

关键字段：

- `username`：唯一登录名。
- `password_hash`：bcrypt 哈希。
- `display_name`：界面显示名。
- `role`：`gm` 或 `player`。
- `agent_id`：玩家绑定的特工，唯一且外键指向 `agency_agents.id`。

删除特工时外键将绑定置空。总经理通常不绑定特工。

### `dice_rolls`

服务端权威机构骰子历史。

除当前用户外还保存 `username`、`display_name`、`role` 快照，因此用户删除后历史仍能显示发起人。

点数字段：

- `dice_values`：当前六个 D4 值，逗号分隔。
- `original_values`：首次结果。
- `previous_values`：最近一次干预前结果。
- `extra_dice`：本次额外 D4/D6/D8/D10/D12/D20 的面数与服务端权威点数 JSON；每种面数最多一颗。
- `original_extra_dice`、`previous_extra_dice`：额外骰子首次结果与最近一次干预前结果。
- `success_count`：基础六颗 D4 中值为 3 的数量；额外骰子不参与成功数。
- `is_triple_sublimation`：只允许未干预且恰好三个 3。
- `is_intervened`、`intervention_count`、`intervened_at`：干预审计。

### `app_documents`

低频、整体读取的 JSON 文档。

当前键：

- `statuses`：机构、总经理、动态和完整特工数组。
- `arc-reference`：异常、现实、职能参考目录；每个现实可带 `onboardingQuestions` 三问，作为职业生涯初始化和入职问卷的统一来源。
- `siphon`：Siphon 商店配置。

`schema_version` 用于未来 payload 迁移。

### `agency_agents`

完整特工数据的结构化镜像和外键目标。

关键字段：

- `id`：稳定 ASCII 特工 ID。
- `source_id`：旧 statuses ID 兼容字段。
- `name`、`aka`：常用查询字段。
- `lifecycle_status`：`active`、`resting`、`retired`、`dead`、`pending`、`contained`。
- `disabled`：旧兼容字段；`contained` 时为真。
- `manual_unlock_tags`：每名特工额外解锁手册标签。
- `payload`：完整特工 JSON 镜像。

### `agent_change_requests`

职业生涯待审批草稿。

- 每个 `agent_id` 最多一条，由唯一索引保证。
- `payload` 保存完整待审批候选数据。
- `requested_by_user_id` 保存提交玩家。
- 审批成功或拒绝后删除。

不要为无差异 payload、直接资源消耗或直接记录操作创建草稿。

### `agency_items`

机构申领物目录与受保护图片的权威表。

- 主键使用 `item-` 前缀 ASCII ID。
- `name`、`price`、`description` 为基础展示字段。
- `category`、`source_attribution`、`notes` 保存分类、必填来源归属和机构备注；分类与来源均可检索。
- `claim_condition_type` 取 `unrestricted`、`rank` 或 `controlled`；`required_rank` 保存最低职位序列；`claim_conditions` 是生成的兼容展示文字。
- `is_available` 控制是否上架。下架条目的目录与目录详情只对总经理可见；受鉴权图片仍可供既有库存显示，不影响特工已购买的完整快照。
- `image_alt` 与 `image_*` 保存替代文字、规范化 WebP 二进制、尺寸、字节数、SHA-256 和更新时间。图片仅由受鉴权 API 提供。
- `sort_order` 控制列表顺序。

服务端直接执行结构化条件和职位序列，不能解析自然语言授权。`controlled` 条目不可由玩家购买。特工实际持有的申领物仍属于完整特工 payload 的 `申领物` 数组；目录只保存当前定义，购买时写入来源、花费、条件、图片引用和备注快照。

### `agency_item_purchases`

特工使用嘉奖购买申领物的不可变审计流水。

- `request_token`：全局唯一客户端幂等标识，重复请求不会再次扣点或追加库存。
- `item_id`、`user_id`、`agent_id`：可空外键；关联对象删除后置空，历史快照保留。
- 用户名、显示名、特工名、物品名快照保证历史可读。
- `cost_snapshot`、`balance_before`、`balance_after` 保存购买时价格和余额变化。
- `item_snapshot` 保存购买时完整目录信息，目录后续改名、改价或删除不重写历史。

购买事务同时更新 `app_documents.statuses`、`agency_agents` 镜像和任何已有 `agent_change_requests` payload。购买本身不创建审批草稿；同步既有草稿用于防止将已扣除嘉奖或已获得物品回滚。

### `mission_reports`

任务报告结构化表。包含任务日期、异常状态、行为与目标、参与者、察看期、MVP、散逸端、可选目标、奖励和最终评级等字段。

字段定义以根目录 `任务报告.pdf` 为表单来源，接口归一化逻辑位于 `lib/mysql-data-store.js`。

### `agency_current_mission`

桌面标题栏、混沌掌控者和管理后台共享的当前任务单例，固定主键 `current`。

包括：

- 名称、代号、类型、计划日期和主要目标。
- 可选目标完成数、总数、奖励。
- 混沌、散逸端、现实变更失败。

### `mission_notes`

个人日程表中的任务笔记，支持标题、正文和时间戳。

### `inbox_emails`

机构邮件正文。邮件本身不存全局“已读”值。

### `inbox_email_reads`

邮件与用户的复合主键已读记录。没有对应行即未读。

### `schema_migrations`

记录已经应用的结构版本。迁移必须可重复执行，并在完成后写入稳定版本名。

### `attendance_settings`

打卡签到提醒策略单例，固定主键 `id=1`，同时作为每日基线和个人打卡事务的串行锁。

- `reminders_enabled`：是否启用自动提醒。
- `initial_prompt_delay_seconds`：特工桌面上线后的首次提醒延迟，默认 15 秒。
- `repeat_interval_seconds`：未打卡期间的重复提醒间隔，默认 60 秒。
- `updated_by_user_id`：最近修改设置的总经理用户外键。

### `attendance_sessions`

总经理上下班打卡划定的每日唯一考勤基线。

- `session_date`：服务端本地日期，受唯一索引约束。
- `started_at`：总经理当日第一次上班卡时间，也是最早工时边界。
- `ended_at`：总经理当日最近一次下班卡时间，也是最晚工时边界；可重复更新同一行。
- 开始/结束用户外键与用户名、显示名快照保证历史可读。
- 每日机构工时只从 `started_at` 到 `ended_at`，进行中统计以服务器当前时间临时计算。

### `attendance_records`

每名特工每日唯一的考勤记录，由 `(attendance_date,user_id)` 唯一索引保证；完整状态为：

- `prechecked`：总经理尚未设立当日基线时的提前上班卡，`session_id` 为空。
- `expected`：当日应打卡特工尚未登记。
- `present`：同日提前卡被基线接纳，或不晚于起始基线的正常出勤。
- `late`：起始基线后打卡，或结束基线后的同日补卡。
- `absent`：总经理首次记录结束基线时仍未打卡。

`check_in_at` 保存当日最早上班卡，`check_out_at` 保存当日最晚适用下班时间。`checkout_source` 区分特工主动打卡 `manual` 与总经理结束基线自动封顶 `baseline`；后续总经理下班卡不会覆盖已有的主动下班卡。`late_seconds` 相对起始基线计算，`work_seconds` 从最早上班到最晚适用下班计算并裁剪在总经理边界内。`user_id`、`agent_id` 可在关联对象删除后置空，用户名、显示名和特工名快照继续保留历史上下文。

### `anomaly_question_templates`

从规则书维护的异常能力问答模板。模板按异常名称、能力名称和兼容别名匹配，保存一个问题、两个答案、各自高墙文件标记、来源 PDF 页码与稳定排序。应用启动只补入缺失的内置模板，不覆盖总经理在发起窗口中的临时修改。

### `anomaly_question_polls`

总经理发起的问答主记录，快照保存目标特工、异常能力、编辑后的问题/答案/高墙标记、发起人及最终票数。状态为 `open`、`resolved`、`tied` 或 `cancelled`；选项与高墙标记的映射仅向总经理和结算逻辑公开。

### `anomaly_question_recipients`

问答发起瞬间冻结的收件人与一次性答案，复合主键为 `(poll_id,user_id)`。目标特工绑定账号被排除，其他特工与总经理均包含；角色和显示名采用快照，使去除总经理票的平票规则和历史仍可复现。

### `anomaly_unlock_notices`

某个“为人所知”分支第三格填满时，为目标特工绑定账号创建的持久解锁通知。`acknowledged_at` 为空的通知会在重新登录后继续弹出；高墙标记本身同步写入特工实际 payload、结构化镜像和现存审批草稿。

### `tldraw_campaigns`

行动白板的行动级状态。

- `id`：稳定 ASCII 行动 ID，由 `ACTION_BOARD_CAMPAIGN_ID` 选择当前行动。
- `active_room_id`：向同一行动全部在线用户广播的当前场景。
- 时间字段用于行动初始化和最近切换审计。

### `tldraw_rooms`

行动白板场景和 tldraw 持久化数据。

- `campaign_id`：所属 `tldraw_campaigns.id`，行动删除时级联删除场景。
- `snapshot_json`、`snapshot_version`：最新自动保存快照及递增版本。
- `checkpoint_json`、`checkpoint_updated_at`：总经理显式建立的手动检查点。
- `created_by_user_id`：可空外键，指向根 `users.id`。
- `created_by`：创建者显示名快照；账号删除后仍保留历史可读性。

总经理可以删除场景，但每个行动必须至少保留一个场景。删除当前场景时，删除该行与更新 `tldraw_campaigns.active_room_id` 在同一事务中完成；实时 `TLSocketRoom` 会先退役，防止延迟自动保存重新创建已删除场景。

### `tldraw_assets`

白板图片、视频与底图资源。

- `asset_blob`：受鉴权 API 提供的 `LONGBLOB`，不落地到公开文件目录。
- `content_type`、`byte_size`：响应类型和上传限制校验。
- `created_by_user_id` 与 `created_by`：根用户外键和显示名快照。

`tldraw_*` 表由 `action-board/src/server/mysqlRepository.ts` 在根服务启动时幂等维护。`action-board/db/schema.sql` 是同结构的部署参考，二者必须同步更新。

### `tldraw_catalog_items`

行动白板“机构工具库”的自定义素材目录。图片二进制仍由 `tldraw_assets` 统一保存，本表只保存可检索和可摆放的目录元数据。

- `campaign_id`：素材所属行动，不同白板行动互相隔离。
- `asset_id`：关联受鉴权保护的图片资源；资源删除时目录项级联删除。
- `category`：`tokens`、`indoor`、`outdoor`、`equipment` 或 `anomaly`。
- `source_width`、`source_height`：图片原始像素尺寸。
- `default_width`、`default_height`：从工具库放入画布时的默认尺寸。
- `created_by_user_id` 与 `created_by`：根用户外键和显示名快照。

从目录移除素材只删除本表行，不主动删除 `tldraw_assets`，以免破坏已经引用该资源的白板形状。

### `chat_channels`

三角特讯频道。`kind` 区分机构公共频道 `public` 与双人私聊 `direct`；私聊使用排序后的双用户 `direct_key` 保证同一对用户只有一条线路。`slug` 是稳定英文标识，`name` 和 `topic` 是显示内容，`sort_order` 控制顺序。公共频道使用 `is_archived` 软归档，服务端保证至少保留一个活动公共频道，只有总经理可创建、修改或归档。私聊由参与者发起，不能通过频道管理接口修改。

### `chat_channel_members`

频道与用户的复合主键成员及阅读状态。`last_read_message_id` 用于计算真实未读数量，`last_read_at` 记录最近阅读时间。公共频道会为登录用户初始化成员行；私聊严格只有两个成员，所有消息、附件、搜索、已读、输入状态、反应、撤回、震动、日志和 Socket 加入路径均校验成员关系，总经理没有旁观权限。

### `chat_messages`

MySQL 权威聊天消息：

- `client_nonce`：客户端重试幂等标识，全局唯一。
- `channel_id`：所属频道。
- `author_user_id`：可空用户外键；用户名、显示名和角色另存快照。
- `message_type`、`body`：内容类型与原始 Markdown。
- `attachment_id`：一条消息最多关联一张本地图片。
- `reply_to_message_id`：可空自关联回复目标。
- `mentions_everyone`：服务端确认的全体提及标记。
- `is_recalled`、`recalled_by_user_id`、`recalled_at`：撤回状态。

撤回不会删除原始行；普通用户只能在五分钟内撤回自己的消息，总经理可以撤回任意消息。读取 API 对已撤回消息隐藏正文与图片。

### `chat_attachments`

受鉴权保护的聊天图片二进制。保存验证后的 MIME、尺寸、字节数、SHA-256 和上传者。静态图片限制尺寸后转 WebP；动态 GIF 在尺寸校验后保留。未被消息引用且超过一天的上传会在启动时清理。

### `chat_message_mentions`

消息和被提及用户的复合主键关系，用于跨频道提醒。总经理的全体提及会展开成当前用户关系；玩家输入同样文本不会获得全体广播权限。

### `chat_message_reactions`

Discord 式消息反应。复合主键为消息、用户和 `reaction_key`，因此同一用户可对同一消息添加不同反应，但同一种只能添加一次。自定义反应键使用 `custom:表情ID`。

### `chat_custom_emojis`

用户自定义表情。`shortcode` 唯一，图片二进制在 MySQL 中，`created_by_user_id` 和创建者快照用于权限与历史。删除采用 `is_active=0` 软删除，保留旧消息和反应的可解释性；创建者可管理自己的表情，总经理可管理全部。

### `chat_audit_logs`

结构化通讯日志，保存动作、执行者快照、相关频道/消息/表情和 JSON 详情。记录消息发送、撤回、频道、表情与闪屏震动操作，不记录输入状态。界面通过分页 API 显示可视化日志，不显示原始 JSON。

### `music_tracks`

播放器曲库。`source_type` 区分服务器文件与远程 URL；`source_hash` 对来源类型和地址生成唯一 SHA-256，保证目录扫描和重复导入幂等。文件条目使用音乐目录内的 `storage_key`，不能保存或接受任意绝对路径；URL 条目使用 `source_url`。`duration_seconds` 保存客户端成功解码后回报的媒体时长；替换来源时清空并重新探测。`sort_order` 和 `is_active` 控制播放顺序与可用性，`discovered_automatically` 标记目录扫描条目。

### `music_playback_state`

固定 `id=1` 的全员权威播放状态：当前曲目、播放/暂停/停止、基准秒数、开始计时服务器时间、全局音量、全局静音、单调递增 `revision` 和最近操作总经理。每个控制命令在事务中 `FOR UPDATE` 锁定此行，浏览器不得自行写入最终状态。新获得的曲目时长若表明旧播放位置已经越界，仓储会把陈旧播放态归一为停止。

### `music_audit_logs`

曲库和公共播放控制审计，保存动作、执行者快照、可空曲目外键、结构化详情与时间。用户或曲目删除后外键置空，快照和 JSON 详情仍保留可读上下文。输入音量拖动只在防抖后的服务端命令落一条记录；玩家本地音量不落库。

## 特工 Payload

特工 payload 允许兼容旧数据，因此读取代码应提供默认值。主要区域包括：

- 身份：`id`、`name`、`aka`、`pronouns`、头衔、评级。
- 生命周期：`lifecycleStatus`、`disabled`。
- 评级：嘉奖、申诫、过载、MVP、察看期。
- QA：九项资质的上限、当前值与剩余点数。
- 三条 ARC：异常、现实、职能及各自条目。
- 现实：触发器、过载解除、割裂进度、对象源头、人际关系。
- 职能：首要指令、许可行为、初始申领物、库存；新购申领物包含目录 ID、购买流水 ID、价格、分类、条件、备注和获得时间快照，同时兼容只有名称与说明的旧数据。
- 平衡与记录。
- 入职问卷。
- `unlockedHighWallTags`：规范的额外手册权限数组；`agency_agents.manual_unlock_tags` 是其结构化镜像兼容列。

具体字段在历史数据中可能存在中文键、英文键或兼容别名。新增字段前应先检查归一化和三个前端的读取路径。

## 种子导入

| 种子 | 目标 |
| --- | --- |
| `data/users.seed.json` | `users` |
| `data/statuses.json` | `app_documents.statuses` + `agency_agents` |
| `data/arc-reference.json` | `app_documents.arc-reference` |
| `data/siphon.json` | `app_documents.siphon` |
| `data/items.json` | `agency_items` |
| `data/mission.json` | `mission_reports` |
| `data/inMail.json` | `inbox_emails` |
| `data/missionNotes.json` | `mission_notes` |

旧 `missionNotes/*.md` 仅作为任务笔记种子的最后兼容回退。

## 结构变更检查表

1. 使用 `ensureColumn` 或幂等建表。
2. 处理已有数据默认值。
3. 添加索引和外键前检查是否存在。
4. 添加表与字段备注。
5. 更新归一化和 API 序列化。
6. 更新工作台、GM Editor、Career 和审批 diff。
7. 更新本文档与 `CHANGELOG.md`。
8. 在已有数据库上启动验证。
