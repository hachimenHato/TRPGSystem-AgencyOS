# 开发指南

## 本地准备

### 根服务

```bash
npm install
```

复制 `.env.example` 为 `.env`，至少配置：

```env
PORT=3000
JWT_SECRET=<足够长且唯一的随机字符串>
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_USER=agencyos
MYSQL_PASSWORD=<数据库密码>
MYSQL_DATABASE=agencyos
AGENCY_MUSIC_DIR=storage/music
AGENCY_MUSIC_MAX_FILE_BYTES=268435456
```

MySQL 是固定且唯一的运行时存储，不再需要选择存储驱动。

### Career

```bash
npm --prefix triangle_soft install
npm run build:career
```

主服务直接托管 `triangle_soft/dist/`，修改 React 源码后必须重新构建。

### Action Board

```bash
npx --yes pnpm@11.7.0 --dir action-board install --frozen-lockfile
npm run build:board
```

行动白板客户端和服务端适配器都需要构建。它复用根服务的登录、HTTP Server 与 MySQL Pool，不能单独启动第二个后端。详细约束见 `action-board/AGENTS.md`。

生产构建还必须按 tldraw 的许可要求提供适用的 `VITE_TLDRAW_LICENSE_KEY`。密钥放在 `action-board/.env.local` 或构建环境中，不提交 Git。每个下游生产部署都需要自己的许可证。

### Triangle Chat

三角特讯是无需打包的受保护子应用：

- 前端：`triangle-chat/`
- 服务与仓储：`lib/chat/`
- 路由：`/triangle-chat/` 与 `/api/chat/*`

它使用根 `npm install` 安装的 `markdown-it` 和 `sanitize-html`，并复用已有 `sharp`、Socket.IO 与 MySQL。不要单独启动聊天服务。修改前阅读 `triangle-chat/AGENTS.md` 和 `docs/TRIANGLE_CHAT.md`。

### Agency Music

播放器无需单独构建或启动：

- 前端：`assets/js/desktop-music-player.js`
- 服务与仓储：`lib/music/`
- 样式：`assets/css/system-ui-polish.css`
- 路由：`/api/music/*` 与根 Socket.IO 的 `music:*`

根依赖提供 `howler`、`lucide` 和 `multer`。浏览器只通过 `server.js` 的精确白名单读取 Howler Core/Lucide 文件；音乐目录不允许静态暴露。修改前阅读 `lib/music/AGENTS.md` 和 `docs/MUSIC_PLAYER.md`。

### Requisition Catalog

申领物库是无需打包的受保护子应用：

- 前端：`requisitions/`
- 服务与仓储：`lib/requisitions/`
- 路由：`/requisitions/` 与 `/api/requisitions/*`

它复用根登录、Socket.IO 和 MySQL Pool。目录图片存入 MySQL 并通过鉴权 API 读取；玩家购买会跨 statuses、特工镜像、购买流水和既有审批草稿执行单事务更新。修改前阅读 `lib/requisitions/AGENTS.md` 和 `docs/REQUISITIONS.md`。

### Attendance

打卡签到是无需打包的受保护子应用：

- 前端：`attendance/`
- 服务与仓储：`lib/attendance/`
- 路由：`/attendance/`、`/api/attendance/*` 与 `attendance:*`

它复用根登录、Socket.IO 和 MySQL Pool。每日打卡基线与个人考勤写入 `attendance_*` 表，服务端桌面 Socket 负责在线状态和定时提醒。修改前阅读 `lib/attendance/AGENTS.md` 和 `docs/ATTENDANCE.md`。

## 启动与验证

```bash
npm start
```

浏览器入口：`http://localhost:3000`。

基础检查：

```bash
npm run check
```

服务运行时检查：

```bash
npm run check:live
```

完整验证：

```bash
npm run verify
```

`verify` 会构建 Career 与行动白板，执行根领域单测、行动白板测试和完整结构检查。它不会替代浏览器交互回归，完整矩阵见 `TESTING.md`。

## 项目检查器

`scripts/project-check.cjs` 当前检查：

- 必要源文件；构建产物和授权 PDF 缺失只给出部署提示。
- Node、浏览器 JavaScript 和 HTML 内联脚本语法。
- JSON 可解析性。
- 静态 HTML id 唯一性。
- Markdown 本地链接与手册区域配置。
- 已废弃独立服务、文件存储和模板残留。
- 默认 JWT 和公开种子密码风险。
- 根入口体积提醒。
- 可选健康、认证跳转、安全边界和 MySQL 备注在线检查。

新增重要入口、脚本或构建产物时，应更新检查器的必要文件列表。

## 开发流程

1. 阅读 `AGENTS.md` 和相关领域文档。
2. 运行 `npm run check`，确认基线。
3. 检查 MySQL 中的真实数据结构，不假设所有特工都是新格式。
4. 修改最小必要模块。
5. 运行静态检查和 Career 构建。
6. 使用总经理与特工账号分别回归。
7. 更新受影响的公开文档和维护约束。

## 前端入口

### 桌面与工作台

`index.html` 是遗留大型入口。维护规则：

- 启动、欢迎、登录样式放在 `assets/css/system-entry.css`。
- 启动与欢迎动画放在 `assets/js/system-sequence.js`。
- 独立功能优先做成桌面窗口或子应用。
- 只有需要共享现有闭包状态的代码才继续放进内联主脚本。
- 查找函数名，不使用文档中的固定行号。

### GM Editor

原生前端，无单独打包：

- `gm-editor/public/index.html`
- `gm-editor/public/styles.css`
- `gm-editor/public/app.js`
- `gm-editor/public/missions.html`

修改后刷新或关闭并重新打开“管理后台”窗口即可加载新文件。

### Career

React/Vite 源码：

- `triangle_soft/App.tsx`
- `triangle_soft/components/`
- `triangle_soft/constants.ts`
- `triangle_soft/types.ts`

不要直接编辑 `triangle_soft/dist/assets/*`。

### Manual

先阅读：

- `pdfbook/AGENTS.md`
- `pdfbook/docs/CONFIGURATION.md`
- `pdfbook/docs/DEVELOPMENT_AND_INTEGRATION.md`

手册本体约 54 MB。无头浏览器的 DearFlip 初始化可能明显慢于普通浏览器；视觉回归应设置合理超时，并分别验证登录总经理和绑定特工。

### Triangle Chat

- `triangle-chat/index.html`
- `triangle-chat/styles.css`
- `triangle-chat/app.js`
- `lib/chat/triangle-chat-service.js`
- `lib/chat/mysql-chat-repository.js`

使用两个独立浏览器上下文分别登录总经理和特工，验证消息、输入状态、@、反应、撤回、图片、表情、震动、日志、未读与桌面窗体。测试结束后删除带测试标记的数据和截图。

### Agency Music

- `assets/js/desktop-music-player.js`
- `assets/css/system-ui-polish.css`
- `lib/music/agency-music-service.js`
- `lib/music/mysql-music-repository.js`

使用两个独立浏览器上下文登录总经理和特工，并让浏览器上下文保留登录返回的 HttpOnly Cookie；Howler 的 HTML5 音频 Range 请求依靠同源 Cookie 鉴权。验证公共播放同步、玩家本地音量、总经理音量/静音覆盖、刷新重置、上传、URL/JSON 导入、扫描、分页、受保护 Range 响应和物理删除。测试后清空新增曲目、文件、播放状态、审计记录与截图。

### Requisition Catalog

- `requisitions/index.html`
- `requisitions/styles.css`
- `requisitions/app.js`
- `lib/requisitions/agency-requisition-service.js`
- `lib/requisitions/mysql-requisition-repository.js`

使用总经理验证目录增删改、上下架、排序和图片；使用绑定特工验证分页浏览、条件与备注、余额不足、成功购买和幂等重放。购买后比较 `app_documents.statuses`、`agency_agents.payload` 与既有审批草稿，并清理测试流水、目录、图片和库存快照。

### Attendance

- `attendance/index.html`
- `attendance/styles.css`
- `attendance/app.js`
- `lib/attendance/agency-attendance-service.js`
- `lib/attendance/mysql-attendance-repository.js`

使用总经理和至少两个特工验证提前打卡、迟到、结束结算、旷工补卡、个人下班卡、月历/历史/统计权限、在线亮灭、手动提醒和可配置自动提醒。测试结束后删除测试基线与记录，并恢复提醒配置。

### Action Board

- 前端：`action-board/src/client/`
- 共享 schema：`action-board/src/shared/`
- 根服务适配：`action-board/src/server/integrated.ts`
- 数据仓储：`action-board/src/server/mysqlRepository.ts`

不要直接编辑 `action-board/dist/` 或 `action-board/server-dist/`。前端 `pnpm --dir action-board dev` 只代理到已运行的根服务，不提供独立身份。

## API 调试

认证成功后，服务同时返回 JWT 并设置 HttpOnly Cookie。浏览器主页面还在 localStorage 保存 JWT，用于 Socket.IO 和 Bearer 请求。

常用检查：

- `GET /api/auth/session`
- `GET /api/health`
- `GET /api/statuses`
- `GET /api/current-mission`
- `GET /api/career/me`
- `GET /api/agency-dice/history`
- `GET /api/action-board/session`
- `GET /api/action-board/campaigns/:campaignId/rooms`
- `GET /api/action-board/campaigns/:campaignId/catalog`
- `GET /api/chat/bootstrap`
- `GET /api/chat/unread`
- `GET /api/chat/channels/:id/messages`
- `GET /api/chat/logs`
- `GET /api/music/bootstrap`
- `GET /api/music/state`
- `GET /api/music/tracks/:id/stream`
- `GET /api/requisitions/bootstrap`
- `GET /api/requisitions/catalog`
- `GET /api/requisitions/purchases`
- `GET /api/requisitions/items/:id/image`
- `GET /api/attendance/bootstrap`
- `GET /api/attendance/history`
- `POST /api/action-board/campaigns/:campaignId/catalog`（总经理）
- `DELETE /api/action-board/campaigns/:campaignId/catalog/:id`（总经理）
- `POST /api/music/tracks/upload`（总经理）
- `POST /api/music/tracks/import`（总经理）
- `POST /api/requisitions/items`（总经理）
- `POST /api/requisitions/items/:id/purchase`（特工）
- `POST /api/attendance/remind`（总经理）
- `PUT /api/attendance/settings`（总经理）

不要把 JWT、密码、`.env` 内容或个性化 PDF 写入日志和测试快照。

## WebSocket 调试

事件：

- `agencyData:changed`
- `agencyDice:rolled`
- `agencyDice:intervened`
- `agencyDice:historyCleared`
- `chat:presence`
- `chat:message:created`
- `chat:message:recalled`
- `chat:reaction:changed`
- `chat:typing`
- `chat:nudge`
- `music:state`
- `music:library:changed`

如果页面未实时刷新：

1. 检查写入 API 是否在成功后发出事件。
2. 检查 `resource` 是否与客户端处理分支一致。
3. 检查窗口是否打开；关闭窗口应在下次打开时强制刷新。
4. 检查 Socket.IO 是否使用当前 JWT 或 Cookie 建立连接。

## 数据库开发

- 不手工删除用户数据来验证迁移。
- 在数据库已有旧字段和旧特工 payload 时启动服务。
- 表结构变更使用幂等工具。
- 所有表和字段必须有备注。
- 保持 `utf8mb4_unicode_ci`。
- 不将中文名称作为新主键。

数据库结构见 `DATA_MODEL.md`。

## 浏览器回归矩阵

### 登录前

- 1600x1000、1366x768、390x844。
- 启动窗口没有横向溢出。
- 代码区域自动滚动，进度格稳定。
- 登录字段和错误信息不改变窗体宽度。

### 总经理

- 12 个授权应用可见，包括申领物库、打卡签到、行动白板和三角特讯。
- 管理后台、嘉奖评级、混沌掌控者和个人日程表可打开。
- 当前任务保存后工作台实时更新。
- 骰子干预同步且不会触发三重升华。

### 特工

- GM 应用完全不可见且服务端拒绝访问。
- 无绑定时进入初始化/绑定流程。
- 有绑定时 Career 显示实际或待审批数据。
- 收容或删除绑定特工后要求重新绑定。

### 数据应用

- 邮件未读数与列表一致，零时无角标。
- 列表分页不丢失当前选择。
- 手册超链接、书签和访问遮挡有效。
- 行动白板两种角色显示正确；场景切换同步；玩家创建场景返回 403。
- 三角特讯双角色在线；输入、消息、@、反应、撤回、图片、表情、震动、日志与未读同步；玩家管理频道返回 403。
- 播放器双角色在线；玩家无曲库控制，总经理传输控制同步，玩家本地音量不广播，总经理音量/静音覆盖，文件 Range 与实际删除有效。
- 申领物库双角色权限正确；目录分页、图片、上下架与详情可用；玩家购买只扣一次嘉奖并立即同步库存、流水和工作台。
- 打卡签到双角色权限正确；每日基线、提前卡、迟到/旷工、工时封顶、月历统计和桌面提醒均以服务端状态同步。
- 关闭窗口后再打开会刷新。

## 临时文件

浏览器截图放在 `artifacts/`，临时转换放在 `tmp/`；完成任务后清理。不要提交：

- `.env`
- `logs/`
- 临时浏览器自动化脚本和截图
- 个性化玩家 PDF
- 测试产生的邮件、骰子记录、审批草稿或用户
- 测试音乐、`music_audit_logs`、播放状态和 `storage/music` 中的临时文件
- 测试申领物、图片、`agency_item_purchases` 流水和特工库存改动
- 测试打卡基线、个人记录和对 `attendance_settings` 的临时修改

## 发布前

1. 更换默认用户密码。
2. 使用唯一 `JWT_SECRET`。
3. 以 `NODE_ENV=production` 运行 HTTPS 反向代理，并保持 `AGENCY_COOKIE_SECURE=true`。
4. 仅在可信局域网必须直接使用 HTTP 时设置 `AGENCY_COOKIE_SECURE=false`，并确认用户理解明文传输风险。
5. 备份 MySQL。
6. 运行 `npm run verify`。
7. 使用总经理和特工账号执行浏览器回归。
8. 确认 `/server.js`、`/data/statuses.json`、`/pdfbook/TriangleAgency.pdf` 返回 404。
