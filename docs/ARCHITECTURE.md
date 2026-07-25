# 系统架构

## 总览

AgencyOS 是单个 Node.js 进程承载的多前端应用。浏览器只连接根服务；MySQL 是唯一运行时数据源。

```mermaid
flowchart LR
  Browser["浏览器桌面外壳"] --> HTTP["Express HTTP/API"]
  Browser <--> WS["Socket.IO"]
  HTTP --> Auth["JWT + Cookie 鉴权"]
  HTTP --> Store["MysqlStore / MysqlDataStore"]
  WS --> Store
  Store --> DB[(MySQL)]
  HTTP --> GM["GM Editor 静态应用"]
  HTTP --> Career["Career React 构建产物"]
  HTTP --> Manual["DearFlip 手册阅读器"]
  Manual --> ManualAPI["个性化手册配置与 PDF API"]
  ManualAPI --> DB
  HTTP --> Board["tldraw 行动白板"]
  Browser <--> BoardWS["行动白板原生 WebSocket"]
  BoardWS --> DB
  HTTP --> Chat["三角特讯静态应用与 REST"]
  Browser <--> ChatWS["三角特讯 Socket.IO"]
  ChatWS --> DB
  HTTP --> Music["播放器 REST / Range 音频"]
  Browser <--> MusicWS["播放器 Socket.IO 广播"]
  Music --> MusicFiles[(服务器音乐目录)]
  MusicWS --> DB
  HTTP --> Requisitions["申领物库静态应用与 REST"]
  Requisitions --> DB
  Browser <--> RequisitionWS["申领物目录与购买通知"]
  RequisitionWS --> DB
  HTTP --> Attendance["打卡签到静态应用与 REST"]
  Browser <--> AttendanceWS["考勤状态与定时提醒"]
  Attendance --> DB
  AttendanceWS --> DB
  HTTP --> AnomalyQuestions["异常能力问答 REST"]
  Browser <--> AnomalyQuestionWS["强制问答与解锁通知"]
  AnomalyQuestions --> DB
  AnomalyQuestionWS --> DB
```

## 运行边界

### 根桌面与工作台

- 结构入口：`index.html`
- 桌面与认证：`assets/js/desktop-shell.js`
- 工作台与根内置应用：`assets/js/workbench-app.js`
- 在线机构骰子：`assets/js/agency-dice.js`
- 入口：`/`
- 职责：启动、登录、桌面窗口、工作台、机构骰子、邮件、总经理快捷应用。
- 入口样式已拆到 `assets/css/system-entry.css`。
- 桌面和工作台样式分别位于 `assets/css/desktop-shell.css` 与 `assets/css/workbench.css`。
- 启动与身份确认序列已拆到 `assets/js/system-sequence.js`。

`index.html` 只负责稳定 DOM 结构、导入映射和模块装配。新功能优先进入对应领域模块或独立桌面应用，不要重新引入大型内联状态。

### 主服务

- 文件：`server.js`
- 职责：
  - JWT 登录、Cookie、角色鉴权和特工绑定校验
  - REST API
  - Socket.IO 数据通知和在线机构骰子
  - 子应用鉴权与静态资源
  - 个性化规则手册生成、Range 请求和缓存
  - MySQL 初始化入口

公开静态资源采用白名单：

- `/`、`/index.html`
- `/assets/*`
- `/node_modules/three/*`
- `/node_modules/@dimforge/rapier3d-compat/*`
- Howler Core 与 Lucide 的两个精确 vendor 文件路由

受保护子应用 `/gm-editor/`、`/career/`、`/manual/`、`/action-board/`、`/triangle-chat/`、`/requisitions/` 与 `/attendance/` 在鉴权后由各自明确的静态目录提供，不属于公开根静态白名单。
未登录的 HTML 入口会跳回根登录页，并用白名单 `launch` 参数保留原应用；登录后仍按角色过滤 GM 专用窗口。

禁止恢复根目录整体静态暴露，否则会泄露源码、日志、种子和原始 PDF。

### 数据仓储

- `server.js` 中 `MysqlStore`：用户、登录、在线骰子。
- `lib/mysql-data-store.js` 中 `MysqlDataStore`：机构、特工、任务、邮件、审批和通用文档。
- `lib/requisitions/mysql-requisition-repository.js` 中 `MysqlRequisitionRepository`：目录详情、受保护图片、购买流水和跨特工数据表示的购买事务。
- `lib/attendance/mysql-attendance-repository.js` 中 `MysqlAttendanceRepository`：总经理每日基线、个人考勤、统计和提醒策略事务。
- `lib/anomaly-questions/mysql-anomaly-question-repository.js` 中 `MysqlAnomalyQuestionRepository`：规则模板、收件人冻结、投票结算、轨道推进和手册解锁事务。
- `lib/mysql-schema-utils.js`：字段、外键、表/字段备注的幂等迁移工具。

复杂低频配置仍以 JSON payload 存入 `app_documents`，结构化业务集合使用独立表。完整说明见 `DATA_MODEL.md`。

### GM Editor

- 源码：`gm-editor/public/`
- 路由：`/gm-editor/`
- 权限：总经理。
- 技术：原生 HTML/CSS/JavaScript。
- 任务笔记页面：`/gm-editor/missions.html`，通过“个人日程表”桌面应用进入。

管理后台没有独立服务、端口或数据库连接，只能由根服务挂载。

### Career

- 源码：`triangle_soft/`
- 构建：Vite + React。
- 样式：本地 Tailwind/PostCSS 编译，不依赖运行时 CDN。
- 输出：`triangle_soft/dist/`。
- 路由：`/career/`。

Career 读取“实际数据 + 待审批草稿”的有效视图。直接消耗/恢复和记录类操作按规则写入实际数据；其他编辑进入 `agent_change_requests`。

### Manual

- 源码：`pdfbook/`。
- 路由：`/manual/`。
- 阅读器：DearFlip Lite。
- 配置：`reader-config.json`、`manual-metadata.json`。

原始 PDF 不允许静态访问。阅读器先请求 `/api/manual/session`，再读取 `/api/manual/document`：

- 总经理：完整 PDF。
- 特工：按轨道和额外标签生成个性化 PDF。

详细规则见 `pdfbook/AGENTS.md` 和 `pdfbook/docs/`。

### Action Board

- 源码：`action-board/src/`。
- 客户端构建：`action-board/dist/`。
- 服务端适配构建：`action-board/server-dist/integrated.mjs`。
- 路由：`/action-board/`、`/api/action-board/*`。
- WebSocket：`/action-board/connect/:roomId`、`/action-board/control/:campaignId`。

行动白板没有独立服务或账号系统。根 `server.js` 动态导入 `createActionBoardService`，向其显式传入 Express 应用、HTTP Server、共享 MySQL Pool 和 AgencyOS 用户解析函数。总经理与特工均来自根 `users` 会话，已绑定玩家在白板中优先显示特工姓名。

场景实时编辑使用 tldraw `TLSocketRoom`；总经理的场景切换、视角同步、检查点、场景删除和工具库目录更新使用独立控制通道。删除场景时先让 `RoomManager` 退役对应实时房间，再在 MySQL 事务中删除快照并在必要时切换 `active_room_id`，行动始终至少保留一个场景。自定义素材二进制写入 `tldraw_assets`，分类目录写入 `tldraw_catalog_items`，目录变更会通知在线客户端局部刷新。关闭桌面窗口会卸载 iframe，从而释放对应 WebSocket；重新打开时重新鉴权并读取当前场景。

### Triangle Chat

- 前端：`triangle-chat/`
- 路由：`/triangle-chat/`
- 服务：`lib/chat/triangle-chat-service.js`
- 仓储：`lib/chat/mysql-chat-repository.js`
- 通信：根 Socket.IO 的 `chat:*` 事件

三角特讯复用根用户会话、HTTP Server、Socket.IO 和 MySQL Pool。公共频道、双人私聊、消息、图片、表情、阅读状态、反应和日志均为结构化 MySQL 数据。私聊的每条读写与实时广播都按成员校验，总经理没有隐式旁观权限。根桌面连接也执行 `chat:ready`，因此聊天窗口未打开时仍可维护在线状态、未读角标以及 @/私聊通知；闪屏震动会打开并聚焦聊天窗。完整协议见 `TRIANGLE_CHAT.md`。

### Agency Music

- 前端：`assets/js/desktop-music-player.js`
- 样式与外壳：`assets/css/system-ui-polish.css`、`index.html`
- 服务：`lib/music/agency-music-service.js`
- 仓储：`lib/music/mysql-music-repository.js`
- 路由：`/api/music/*`
- 通信：根 Socket.IO 的 `music:*` 事件
- 文件目录：`AGENCY_MUSIC_DIR`，默认 `storage/music`

“播放器”是右下角常驻组件，不加入可关闭桌面窗口栈。总经理通过鉴权 REST 命令和 MySQL 单例状态控制全员播放，Socket.IO 只分发提交后的权威状态；玩家只能临时调整本机音量和静音，总经理的音量/静音事件会强制覆盖本地值。服务端目录递归扫描和上传统一写入 `music_tracks`，客户端成功解码后回报真实时长，本地文件通过受鉴权 Range 路由传输，目录本身不静态公开。完整协议见 `MUSIC_PLAYER.md`。

### Requisition Catalog

- 前端：`requisitions/`
- 路由：`/requisitions/`
- 服务：`lib/requisitions/agency-requisition-service.js`
- 仓储：`lib/requisitions/mysql-requisition-repository.js`
- API：`/api/requisitions/*`

申领物库复用根用户会话、Socket.IO 和 MySQL Pool。总经理维护带来源、图片、结构化申领条件和上下架状态的目录；特工只浏览上架目录，并在服务端通过最低职位/管控校验后用绑定特工的实际嘉奖立即购买。购买在一个事务中写入不可变流水、扣除 `app_documents.statuses` 中的嘉奖、追加富库存快照、同步 `agency_agents` 镜像，并合并既有待审批草稿，避免后续审批覆盖已完成购买。图片二进制只通过受鉴权 API 提供。完整规则见 `REQUISITIONS.md`。

### Attendance

- 前端：`attendance/`
- 路由：`/attendance/`
- 服务：`lib/attendance/agency-attendance-service.js`
- 仓储：`lib/attendance/mysql-attendance-repository.js`
- API 与通信：`/api/attendance/*`、根 Socket.IO 的 `attendance:*` 事件

打卡签到复用根身份、用户/特工绑定、HTTP Server、Socket.IO 和 MySQL Pool。总经理上下班卡维护每天唯一的起止基线，每名特工每天也只有一条记录；重复下班卡更新同一日最晚时间，提前卡、迟到、旷工、补卡和工时裁剪均在仓储事务内计算。根桌面 Socket 即使在应用关闭时也保持提醒调度，服务端按 MySQL 策略在上线延迟后重复唤起未打卡特工。完整规则见 `ATTENDANCE.md`。

### Anomaly Questions

- 总经理入口：`gm-editor/public/`
- 特工与总经理答题/解锁提示：根桌面 `assets/js/desktop-anomaly-questions.js`
- 服务：`lib/anomaly-questions/agency-anomaly-question-service.js`
- 仓储：`lib/anomaly-questions/mysql-anomaly-question-repository.js`
- API 与通信：`/api/anomaly-questions/*`、根 Socket.IO 的 `anomalyQuestion:*` 事件

总经理按异常能力读取规则书模板，可在发起前编辑问题、两个答案和对应高墙标记。服务端冻结除目标特工绑定账号外的全部当前用户，离线用户登录后仍会收到不可直接关闭的待答窗口。全部收件人提交后，仓储按总票数结算；平票时去除总经理票重算，仍平票则不推进。胜出分支推进一格，第三格原子更新实际特工、镜像和既有审批草稿，并向绑定账号持久投递解锁通知。完整规则见 `ANOMALY_QUESTIONS.md`。

## 鉴权模型

```mermaid
sequenceDiagram
  participant U as 浏览器
  participant S as Express
  participant D as MySQL
  U->>S: POST /api/auth/login
  S->>D: 查询用户 + bcrypt 校验
  S->>D: 校验绑定特工仍可用
  S-->>U: JWT + HttpOnly Cookie + publicUser
  U->>S: API Bearer 或 Cookie
  S->>D: 读取当前用户
  S-->>U: 按角色返回数据
```

前端隐藏不是授权。GM 操作必须同时使用服务端 `requireGm`。

玩家绑定的特工被删除、禁用或进入 `contained` 状态时，后续会话会清空绑定并要求重新选择。

## 实时更新

### 机构数据

服务端写入成功后调用 `emitAgencyDataChanged`，广播：

```json
{
  "file": "statuses.json",
  "resource": "statuses",
  "eventType": "change",
  "changedAt": "ISO-8601"
}
```

客户端 `handleAgencyDataChanged` 只刷新受影响资源。关闭窗口时设置 `refreshOnOpen`，再次打开会重新请求数据。

### 机构骰子

```mermaid
sequenceDiagram
  participant A as 发起客户端
  participant S as 服务端
  participant DB as dice_rolls
  participant B as 其他客户端
  A->>S: POST /api/agency-dice/roll + 可选额外骰面
  S->>S: 生成六个 D4 与所选额外骰结果
  S->>DB: 写入结果与用户快照
  S-->>A: 权威结果
  S-->>A: agencyDice:rolled
  S-->>B: agencyDice:rolled
  A->>A: 物理动画收敛到权威值
  B->>B: 使用同一值播放物理动画
```

客户端物理模拟只负责表现，不决定最终值。额外 D4/D6/D8/D10/D12/D20 由服务端生成、持久化并同步，允许总经理干预，但不参与基础成功数或三重升华判定。每种额外骰使用 Owlbear 对应面数的锐边模型、上游派生凸包碰撞体、同步种子和确定性自然落地求解；表面直接使用与基础 D4 相同的原生 UV 数字图集，保持全灰白字，点数 3 不使用基础骰的机构红角。稳定落面朝向按骰种缓存，Rapier 在动画开始前预计算并采样完整轨迹，渲染帧只插值播放轨迹，不再随额外骰数量增加而逐帧推进多个物理世界。

### 行动白板

```mermaid
sequenceDiagram
  participant G as 总经理
  participant P as 特工
  participant S as 根 HTTP/WebSocket 服务
  participant DB as tldraw_* 表
  G->>S: AgencyOS Cookie 建立 control/connect
  P->>S: AgencyOS Cookie 建立 control/connect
  G->>S: 切换当前场景
  S->>DB: 更新 active_room_id
  S-->>G: room-changed
  S-->>P: room-changed
  G->>S: tldraw 变更
  S->>S: 服务端权限校验
  S-->>P: 同步变更
  S->>DB: 防抖保存场景快照
```

### 三角特讯

```mermaid
sequenceDiagram
  participant A as 特工客户端
  participant S as 根 Socket.IO/REST
  participant DB as chat_* 表
  participant G as 总经理客户端
  A->>S: chat:ready + chat:join
  G->>S: chat:ready + chat:join
  A->>S: chat:message:send(clientNonce)
  S->>DB: 事务写入消息、提及与审计
  DB-->>S: 权威消息 ID 与内容
  S-->>A: chat:message:created
  S-->>G: chat:message:created
  G->>S: chat:reaction:toggle / recall
  S->>DB: 持久化反应或撤回状态
  S-->>A: 同步结果
```

### 播放器

```mermaid
sequenceDiagram
  participant P as 特工客户端
  participant G as 总经理客户端
  participant S as 根 Socket.IO/REST
  participant DB as music_* 表
  G->>S: POST /api/music/control
  S->>DB: 锁定并更新单例权威状态
  DB-->>S: 新 revision 与服务器时间基准
  S-->>G: music:state
  S-->>P: music:state
  P->>S: 鉴权 Range 音频请求
  S-->>P: 206 Partial Content
  P->>S: 回报已解码媒体时长
  S->>DB: 更新 duration_seconds
```

### 申领物购买

```mermaid
sequenceDiagram
  participant P as 特工客户端
  participant S as 根 REST 服务
  participant DB as MySQL
  participant G as 总经理客户端
  P->>S: POST /api/requisitions/items/:id/purchase + requestToken
  S->>DB: 锁定账号、特工、目录和 statuses
  S->>DB: 校验余额并原子写入流水、库存、嘉奖、镜像及既有草稿
  DB-->>S: 权威购买结果
  S-->>P: 新余额、库存快照与流水
  S-->>P: requisition:purchased / agencyData:changed
  S-->>G: requisition:purchased / agencyData:changed
```

### 打卡签到

```mermaid
sequenceDiagram
  participant P as 特工桌面
  participant G as 总经理
  participant S as 根 REST/Socket.IO
  participant DB as attendance_* 表
  P->>S: attendance:ready(desktop)
  G->>S: POST /api/attendance/check-in
  S->>DB: 创建当日唯一基线并接纳同日提前卡
  S-->>P: attendance:changed
  S-->>P: 延迟 attendance:prompt（未打卡时）
  P->>S: POST /api/attendance/check-in
  S->>DB: 记录正常/迟到并停止提醒
  G->>S: POST /api/attendance/check-out
  S->>DB: 更新当日结束基线、封顶工时、结算旷工
```

### 异常能力问答

```mermaid
sequenceDiagram
  participant G as 总经理
  participant S as 根 REST/Socket.IO
  participant DB as anomaly_question_* 表
  participant U as 非目标收件人
  participant T as 目标特工绑定账号
  G->>S: POST /api/anomaly-questions/polls
  S->>DB: 快照问答并冻结收件人
  S-->>U: anomalyQuestion:opened（不含高墙标记）
  U->>S: POST polls/:id/respond
  S->>DB: 保存一次性答案
  S->>DB: 全员完成后结算并推进胜出分支
  alt 第三格首次填满
    S->>DB: 更新 statuses、agent mirror、现存 draft 与解锁通知
    S-->>T: anomalyQuestion:unlocked
  end
```

## 静态种子与迁移

启动顺序：

1. 检查 Career 与行动白板构建产物；缺失时明确要求执行 `npm run build`。
2. 检查可选授权 PDF；缺失只关闭手册内容，不阻止其他应用。
3. 连接或创建 MySQL 数据库。
4. 创建表与缺失字段。
5. 目标数据为空时导入 `data/*.json`。
6. 规范化 `statuses` 并同步 `agency_agents` 镜像。
7. 添加表和字段备注。
8. 注册领域服务并启动 HTTP、Socket.IO 和行动白板 WebSocket。

种子修改不会覆盖已有数据库。

## 错误边界

- API 错误返回 JSON。
- 未授权 HTML 子应用访问重定向到根登录页。
- GM 页面由 `requireGm` 返回 403。
- 未知 API 返回 JSON 404；未知静态路径返回文本 404。
- 全局错误处理中不向客户端泄露数据库或堆栈信息。

## 演进方向

当前最适合继续拆分的边界：

1. 将 `server.js` 的 auth、manual、career、dice、content 路由移动到独立 router。
2. 将 `index.html` 的工作台、邮件和骰子逻辑移动到独立浏览器脚本。
3. 为仓储规范化和审批 diff 增加单元测试。

拆分时保持现有 URL、Socket 事件和数据库行为兼容。
