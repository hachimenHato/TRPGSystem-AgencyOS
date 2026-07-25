# AgencyOS 系统参考

本文是面向新开发者和 AI 维护者的运行时全景图。它回答“系统有哪些功能、代码在哪里、谁拥有数据、如何同步、修改后要验证什么”。强制约束以根目录和领域目录的 `AGENTS.md` 为准，字段级结构以 [DATA_MODEL.md](DATA_MODEL.md) 为准。

## 一句话模型

AgencyOS 是一个单进程、多前端的机构桌面系统：根 `server.js` 提供唯一认证、HTTP、REST、Socket.IO、受保护静态资源和共享 MySQL Pool；各桌面应用只是同一会话下的不同窗口。

```mermaid
flowchart LR
  Browser["桌面外壳与子应用"] --> Root["server.js / Express"]
  Browser <--> Socket["Socket.IO"]
  Browser <--> BoardSocket["行动白板原生 WebSocket"]
  Root --> Auth["JWT Cookie / Bearer"]
  Root --> Store["领域服务与 MySQL 仓储"]
  Socket --> Store
  BoardSocket --> Store
  Store --> DB[(MySQL)]
  Root --> Protected["受保护应用、PDF、图片、音频"]
  Root --> Seed["data/*.json 仅首次导入"]
```

## 启动生命周期

1. `server.js` 加载 `.env`。
2. `assertRuntimeBuildArtifacts` 检查 Career 和行动白板产物；缺失时提示运行 `npm run build`。
3. 手册源 PDF 是可选部署文件；缺失只警告，不阻止其他功能。
4. `MysqlStore.init` 创建数据库连接池、幂等建表、补列、索引、外键和备注。
5. `MysqlDataStore` 在目标表为空时从 `data/*.json` 导入种子。
6. 行动白板服务适配器被动态导入，并复用根 HTTP Server 与 Pool。
7. 聊天、音乐、申领物、考勤和异常问答领域服务注册路由与 Socket 处理。
8. 根服务监听 `PORT`，默认 3000。

运行时没有文件存储后备分支，也没有第二个 GM Editor、手册、聊天或白板后端。

## 登录与身份

数据库角色只有：

| 值 | 界面名称 | 权限 |
| --- | --- | --- |
| `gm` | 总经理 | 全部通用应用和 GM 专用应用 |
| `player` | 特工 | 通用应用；只读取/修改自身允许的数据 |

认证成功后，服务设置 HttpOnly `agencyos_token` Cookie，并向桌面返回 JWT。Cookie 支持同源静态子应用、音频 Range 和图片请求；Bearer/JWT 支持根 API 与 Socket.IO 握手。

玩家绑定规则：

- `users.agent_id` 指向结构化特工镜像。
- 特工缺失、删除、收容或兼容字段 `disabled=true` 时，下一次会话会清除绑定。
- 未绑定玩家登录后会自动打开“职业生涯”，在那里完成特工初始化；不再有旧的登录页特工下拉绑定流程。
- 管理后台仍可由总经理维护用户绑定。

直接访问受保护应用时，未登录请求会跳到根登录页并携带受控 `launch` 参数。登录后只允许打开白名单窗口；`gmAdminWindow` 还会再次校验 `gm` 角色。

## 桌面外壳

根 [index.html](../index.html) 只保存稳定结构与模块装配。运行逻辑分为 [desktop-shell.js](../assets/js/desktop-shell.js)、[workbench-app.js](../assets/js/workbench-app.js) 和 [agency-dice.js](../assets/js/agency-dice.js)。关键函数：

| 行为 | 入口 |
| --- | --- |
| 窗口打开/刷新 | `openWindow` |
| 关闭、最小化与任务栏 | `closeWindow`、`setupWindows`、`renderTaskbar` |
| 登录界面 | `showLogin`、`handleLogin` |
| 登录后进入桌面 | `enterDesktop` |
| 工作台数据刷新 | `loadAll`、`refreshStatuses`、`handleDataChanged` |
| 邮件 | `refreshMail`、`renderMailApp`、`renderMailBadge` |
| 骰子 | `requestRoll`、`playPhysicalDice`、`renderHistory` |

启动/欢迎动画在 `assets/js/system-sequence.js`。入口、桌面和工作台样式分别位于 `assets/css/system-entry.css`、`assets/css/desktop-shell.css` 与 `assets/css/workbench.css`；`system-ui-polish.css` 仅保留跨模块兼容规则。

所有桌面应用必须同时拥有桌面启动图标、开始菜单项、窗口、任务栏状态和重新打开刷新行为。GM 应用还必须使用 `.gm-desktop-icon`、`data-gm-only="true"` 和服务端鉴权。

## 应用地图

| 应用 | 窗口 ID | 静态入口 | API/实时 | 权限 |
| --- | --- | --- | --- | --- |
| 工作台 | `workbenchWindow` | 根 `index.html` | `/api/statuses`、任务/骰子 API、`agencyData:*`、`agencyDice:*` | 登录 |
| 管理后台 | `gmAdminWindow` | `gm-editor/public/` -> `/gm-editor/` | 根管理 API、审批、异常问答 | GM |
| 职业生涯 | `careerWindow` | `triangle_soft/` -> `/career/` | `/api/career/*`、`/api/agent-approvals` | 登录 |
| 紧急处理 | `mailWindow` | 根窗口 | 邮件 API、`agencyData:changed` | 登录 |
| 行动白板 | `actionBoardWindow` | `action-board/dist/` -> `/action-board/` | `/api/action-board/*`、两个原生 WS 通道 | 登录 |
| 三角特讯 | `triangleChatWindow` | `triangle-chat/` -> `/triangle-chat/` | `/api/chat/*`、`chat:*` | 登录 |
| 职能手册 | `manualWindow` | `pdfbook/` -> `/manual/` | `/api/manual/config|session|document` | 登录、个性化 |
| 申领物库 | `requisitionWindow` | `requisitions/` -> `/requisitions/` | `/api/requisitions/*`、`requisition:*` | 登录；维护为 GM |
| 打卡签到 | `attendanceWindow` | `attendance/` -> `/attendance/` | `/api/attendance/*`、`attendance:*` | 登录；组织视图为 GM |
| 三角特讯提醒 | 桌面服务 | 根脚本 + Chat | `chat:nudge`、未读/提及事件 | 登录 |
| 播放器 | 常驻控件 | `assets/js/desktop-music-player.js` | `/api/music/*`、`music:*` | 登录；公共控制为 GM |
| 嘉奖评级 | `commendationWindow` | 根窗口 | 特工更新 API | GM |
| 混沌掌控者 | `chaosWindow` | 根窗口 | 当前任务 API | GM |
| 个人日程表 | `scheduleWindow` | `gm-editor/public/missions.html` | 任务笔记 API | GM |

## 数据权威

### 机构与特工

- `app_documents` 的 `statuses` 行是完整机构文档和完整 `agents` 数组的权威表示。
- `agency_agents` 是结构化镜像，提供稳定主键、外键和查询；不能单独修改。
- 统一通过 `MysqlDataStore.putStatuses`、`updateAgent`、`createAgent` 或 `deleteAgent` 更新两种表示。
- `agent_change_requests` 每个特工最多一个活动审批草稿。

Career 读取顺序是“实际数据 + 可选活动草稿 = 有效显示数据”。普通编辑进入草稿；明确规定的消耗、恢复和记录操作直接写实际数据。无字段差异时不得创建草稿。审批通过先更新实际数据和镜像，再删除草稿；拒绝只删除草稿。

### 领域表

| 领域 | 权威表/文档 | 代码仓储 |
| --- | --- | --- |
| 用户与骰子 | `users`、`dice_rolls` | `server.js` 的 `MysqlStore` |
| 机构、任务、邮件、审批 | `app_documents`、`agency_*`、`mission_*`、`inbox_*`、`agent_change_requests` | `lib/mysql-data-store.js` |
| 行动白板 | `tldraw_*` | `action-board/src/server/mysqlRepository.ts` |
| 聊天 | `chat_*` | `lib/chat/mysql-chat-repository.js` |
| 播放器 | `music_*` | `lib/music/mysql-music-repository.js` |
| 申领物 | `agency_items`、`agency_item_purchases` | `lib/requisitions/mysql-requisition-repository.js` |
| 打卡 | `attendance_*` | `lib/attendance/mysql-attendance-repository.js` |
| 异常问答 | `anomaly_question_*`、`anomaly_unlock_notices` | `lib/anomaly-questions/mysql-anomaly-question-repository.js` |

全部表和字段必须有 MySQL `COMMENT`。详细字段、主键、外键、JSON payload 和兼容关系见 [DATA_MODEL.md](DATA_MODEL.md)。

## 写入与实时刷新

标准写入链路：

```mermaid
sequenceDiagram
  participant UI as 浏览器应用
  participant API as 已鉴权 API
  participant Repo as 领域仓储/事务
  participant DB as MySQL
  participant Socket as Socket.IO
  participant View as 其他打开窗口
  UI->>API: 校验后的命令
  API->>Repo: 领域操作
  Repo->>DB: 事务提交
  API->>Socket: 窄化资源变更事件
  Socket->>View: agencyData:changed 或领域事件
  View->>API: 只刷新受影响资源
```

规则：

- 先提交数据库，再广播。
- `agencyData:changed` 的 `resource` 应尽可能具体。
- 有专用同步协议的领域同时发送专用事件。
- 关闭的窗口不必后台渲染，但下一次 `openDesktopWindow` 必须拉取最新数据。
- 客户端动画、乐观显示和缓存都不能成为最终权威。

## REST 命名空间

| 前缀 | 领域 | 主要鉴权 |
| --- | --- | --- |
| `/api/auth/*` | 登录、会话、注销 | 登录接口公开，其余按会话 |
| `/api/users/*` | 用户和绑定 | 自身读取；管理为 GM |
| `/api/statuses` | 完整机构文档 | 登录读取；写入为 GM/受控操作 |
| `/api/current-mission`、`/api/missions/*` | 当前任务、报告与笔记 | 登录读取；维护为 GM |
| `/api/emails/*` | 邮件和已读 | 登录；创建维护为 GM |
| `/api/agency-dice/*` | 掷骰、历史、干预和清空 | 登录；干预/清空为 GM |
| `/api/career/*` | 玩家实际/草稿/直接操作/初始化 | 绑定玩家自身 |
| `/api/agent-approvals/*` | 审批列表、通过、拒绝 | GM |
| `/api/manual/*` | 个性化配置、会话与文档 | 登录 |
| `/api/action-board/*` | 场景、素材、受限书签解析与会话 | 登录；管理命令按角色 |
| `/api/chat/*` | 频道、消息、附件、表情、日志 | 登录；频道/日志管理为 GM |
| `/api/music/*` | 曲库、Range 流和播放状态 | 登录；公共控制/曲库为 GM |
| `/api/requisitions/*` | 目录、图片、购买和流水 | 登录；目录管理为 GM |
| `/api/attendance/*` | 当日状态、历史、统计和提醒 | 自身；组织/设置为 GM |
| `/api/anomaly-questions/*` | 模板、投票、待答和通知 | 回答为收件人；发起为 GM |

路由精确请求/响应以服务实现为准。新增大领域优先拆成 `lib/<domain>/...-service.js` 和仓储，不继续扩大 `server.js`。

可预期的客户端错误应携带 `statusCode` 并返回可读的 4xx JSON；未知错误和 5xx 响应只对客户端显示通用提示，详细堆栈保留在服务日志。

## 实时通道

根 Socket.IO 复用同一 JWT/Cookie 身份：

| 事件族 | 用途 |
| --- | --- |
| `agencyData:changed` | 机构、特工、任务、邮件等通用刷新提示 |
| `agencyDice:rolled|intervened|historyCleared` | 权威骰点与历史同步 |
| `chat:*` | 加入、消息、撤回、反应、输入、已读、在线、提醒、表情/频道变化 |
| `music:*` | 公共播放状态、曲库、控制和客户端就绪 |
| `requisition:*` | 目录变化与购买完成 |
| `attendance:*` | 状态变化、在线人员、提醒、设置与客户端就绪 |
| `anomalyQuestion:*` | 强制问答打开、解决和高墙解锁通知 |

行动白板不用 Socket.IO：

- `/action-board/connect/:roomId`：tldraw 文档同步。
- `/action-board/control/:campaignId`：活动场景、视角、检查点、在线用户和目录控制。

每个 Socket/WS 命令都必须在服务端重新判断角色、成员关系或对象所有权。

## 关键业务约束

### 骰子

- 服务端生成六个基础 D4 和可选 D4/D6/D8/D10/D12/D20 的最终值。
- 可选骰不参与成功数或三重升华。
- 三重升华只在未干预且六个基础骰中恰好三个值为 3 时成立。
- 任意有效干预都会取消三重升华；无变化干预不留下标记。
- 各客户端根据服务端结果运行相同目标动画，物理模拟不得改写结果。
- `index.html` 中的 `AGENCY_D4_REST_LIMITS` 是当前 Owlbear/Three.js/Rapier 求解器的共享稳定性约束，不属于已删除的旧渲染器；缺失时会触发 Canvas 降级。
- 管理后台的 D4/D6/D8/D10/D12/D20 私骰是本机 UI 工具，只保留最后结果，不调用机构骰子 API、不写 `dice_rolls`、不通过 Socket.IO 广播。

### 手册

- 原始 `pdfbook/TriangleAgency.pdf` 永远不能静态公开。
- GM 通过鉴权文档路由读取完整源文件。
- 玩家文档按绑定特工轨道标签和 `unlockedHighWallTags`/额外标签生成。
- 访问配置在 `pdfbook/reader-config.json`；链接和书签在 `manual-metadata.json`。
- 修改页码、裁切、书签或链接前必须读 `pdfbook/AGENTS.md`。

### 申领物

- 目录权威为 `agency_items`，已拥有库存仍在完整特工 payload。
- 图片存 MySQL，只通过鉴权路由提供。
- 购买使用幂等 token，并在一个事务中更新流水、嘉奖、库存、镜像和已有审批草稿。
- 下架只影响目录可见性，不破坏已拥有物品的详情/图片。

### 聊天

- 消息发送使用 client nonce 幂等。
- Markdown 只在服务端渲染并清洗。
- 私聊严格只有两个成员，GM 不能隐式查看他人的私聊。
- 撤回隐藏正常内容但保留 GM 审计记录。

### 打卡

- 每个服务器本地日期只有一个 GM 基线和每位玩家一条记录。
- GM 第一次上班卡是最早开始；可多次下班，最晚结束更新同一日基线。
- 玩家工时被限制在 GM 基线内；明确下班卡不会被后续基线覆盖。
- 自动提醒来自服务端计时器和在线 Socket，不依赖浏览器自行判定。

### 异常问答

- 发起时冻结除目标特工绑定用户外的当前用户集合，GM 也在收件人中。
- 普通收件人永远看不到答案到高墙标签的映射。
- 全部冻结收件人答完才结算；平票先移除所有 GM 票，仍平票则不推进。
- 获胜分支最多三格，第三格只解锁一次对应标签，并同步实际、镜像和活动草稿。

## 构建产物和本地文件

| 路径 | 来源 | Git |
| --- | --- | --- |
| `triangle_soft/dist/` | `npm run build:career` | 忽略，可重建 |
| `action-board/dist/` | `npm run build:board` | 忽略，可重建 |
| `action-board/server-dist/` | `npm run build:board` | 忽略，可重建 |
| `pdfbook/TriangleAgency.pdf` | 授权部署文件 | 忽略，不可公开 |
| `pdfbook/vendor/dearflip/` | 部署者按 DearFlip 独立许可提供 | 忽略，不随源码分发 |
| `pdfbook/page-images/` | 授权手册的高墙生成输入 | 忽略，不可公开 |
| `storage/music/*` | 运行时上传/扫描 | 忽略，`.gitkeep` 保留目录 |
| `data/*.json` | 私有首次导入种子 | 忽略；只提交 `*.example.json` |
| `data/requisition-images/` | 授权申领物首次图片迁移 | 忽略，不可公开 |

## 修改落点

| 目标 | 首选文件 |
| --- | --- |
| 启动/登录动画 | `assets/js/system-sequence.js`、`assets/css/system-entry.css` |
| 桌面/工作台/通用弹窗/骰子视觉 | `index.html`、`assets/css/system-ui-polish.css` |
| 管理后台 | `gm-editor/public/app.js`、`ui-polish.css` |
| Career | `triangle_soft/App.tsx`、`components/`、`constants.ts` |
| 白板 | `action-board/src/client/`、`src/server/`、`src/shared/` |
| 聊天 | `triangle-chat/`、`lib/chat/` |
| 播放器 | `assets/js/desktop-music-player.js`、`lib/music/` |
| 申领物 | `requisitions/`、`lib/requisitions/` |
| 打卡 | `attendance/`、`lib/attendance/` |
| 异常问答 | `gm-editor/public/`、`assets/js/desktop-anomaly-questions.js`、`lib/anomaly-questions/` |
| 数据规范化/机构文档 | `lib/mysql-data-store.js` |
| 表迁移与备注 | 各仓储 `init` + `lib/mysql-schema-utils.js` |

## 已移除的旧架构

以下内容故意不存在，不应恢复：

- JSON 运行时 `FileStore` 和 `data/runtime-state.json`。
- `gm-editor/server.js` 与 3001 兼容服务。
- `pdfbook/server.mjs` 与 4173 独立阅读器服务。
- Career 的 AI Studio/Gemini 密钥注入、运行时 React import map 和 Tailwind CDN。
- 一次性的外部行动白板数据库迁移脚本。
- 旧 Three.js 骰子渲染器和未引用的研究贴图/模型。

## 当前热点

- `index.html` 仍是约 350 KB 的遗留单文件，只有必须共享闭包状态的代码才应继续放入。
- `server.js` 仍集中了基础路由和部分旧领域；新大功能应使用独立服务模块。
- `gm-editor/public/app.js` 体积大，新增逻辑应优先提取小型纯函数或领域脚本。
- 根领域测试目前覆盖安全 Markdown、申领条件、日期和问答模板；涉及事务的行为仍需 MySQL 集成与浏览器双角色回归。
- 授权 PDF 和本地音乐不在仓库中，CI/新克隆应把它们视为部署资源。

## 阅读顺序

1. [根维护约束](../AGENTS.md)
2. 本文
3. [数据模型](DATA_MODEL.md)
4. [架构](ARCHITECTURE.md) 与 [开发指南](DEVELOPMENT.md)
5. 要修改领域最近的 `AGENTS.md` 和对应领域文档
6. [测试与回归](TESTING.md)
