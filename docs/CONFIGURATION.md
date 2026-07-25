# 配置指南

AgencyOS 的运行配置分为环境变量、本地授权资源和首次导入数据。不要把真实 `.env`、密码、许可证密钥、上传文件或数据库导出提交到 Git。

## 根环境变量

从根目录 `.env.example` 创建 `.env`。

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `PORT` | `3000` | 根 HTTP 服务监听端口 |
| `NODE_ENV` | `development` | 生产环境设为 `production` |
| `AGENCY_COOKIE_SECURE` | 按环境推导 | 是否只通过 HTTPS 发送登录 Cookie |
| `AGENCY_PUBLIC_SOURCE_URL` | 空 | 当前部署版本对应的公开源码地址 |
| `JWT_SECRET` | 无安全默认值 | 登录会话签名密钥，生产环境必须独立生成 |
| `MYSQL_HOST` | `127.0.0.1` | MySQL 主机或容器内部地址 |
| `MYSQL_PORT` | `3306` | MySQL 端口 |
| `MYSQL_USER` | `agencyos` | 应用专用数据库用户 |
| `MYSQL_PASSWORD` | 无 | 数据库密码 |
| `MYSQL_DATABASE` | `agencyos` | 数据库名称 |
| `AGENCY_BOOTSTRAP_GM_USERNAME` | 空 | 空 `users` 表首次创建的总经理用户名 |
| `AGENCY_BOOTSTRAP_GM_PASSWORD` | 空 | 首个总经理密码 |
| `AGENCY_BOOTSTRAP_GM_DISPLAY_NAME` | 空 | 首个总经理显示名 |
| `AGENCY_MUSIC_DIR` | `storage/music` | 自动扫描的本地音乐目录 |
| `AGENCY_MUSIC_MAX_FILE_BYTES` | `268435456` | 单个音乐文件最大字节数 |
| `ACTION_BOARD_CAMPAIGN_ID` | `operation-001` | 默认行动白板标识 |
| `ACTION_BOARD_AUTOSAVE_DEBOUNCE_MS` | `1500` | 白板变更自动保存防抖 |
| `ACTION_BOARD_AUTOSAVE_INTERVAL_MS` | `30000` | 白板周期保存间隔 |
| `ACTION_BOARD_ROOM_IDLE_CLOSE_MS` | `15000` | 空房间释放等待时间 |
| `ACTION_BOARD_MAX_ASSET_BYTES` | `20971520` | 单个白板上传素材最大字节数 |

生产示例：

```env
PORT=3000
NODE_ENV=production
AGENCY_COOKIE_SECURE=true
AGENCY_PUBLIC_SOURCE_URL=https://github.com/example/agencyos/tree/<部署提交>
JWT_SECRET=<至少 32 字节的随机值>

MYSQL_HOST=mysql.internal
MYSQL_PORT=3306
MYSQL_USER=agencyos
MYSQL_PASSWORD=<独立强密码>
MYSQL_DATABASE=agencyos
```

`AGENCY_PUBLIC_SOURCE_URL` 应指向实际部署提交或对应源码归档，而不是与部署内容可能漂移的无固定版本首页。

## 首个总经理

当 `users` 表为空时，服务读取三个 `AGENCY_BOOTSTRAP_GM_*` 变量并创建首个总经理。创建成功后：

1. 登录验证账号。
2. 从部署平台删除 `AGENCY_BOOTSTRAP_GM_PASSWORD`。
3. 重启服务，确认账号仍可正常登录。

也可以从 `data/users.seed.example.json` 创建本地 `data/users.seed.json`，但环境变量方式更适合生产部署。

## tldraw 构建配置

tldraw 密钥由 Vite 在行动白板构建时读取，不是根服务运行时变量。创建：

```text
action-board/.env.local
```

内容：

```env
VITE_TLDRAW_LICENSE_KEY=<该部署的许可证密钥>
```

然后执行：

```bash
npm run build:board
```

不要把 `.env.local` 提交到 Git。每个生产部署者必须根据 tldraw 当前许可条款取得自己的密钥。

## 首次导入数据

公开仓库中的 `data/*.example.json` 只提供结构示例。需要时复制并去掉 `.example`：

| 本地文件 | 用途 |
| --- | --- |
| `arc-reference.json` | 异常、现实和职能定义 |
| `career-reference.json` | 入职字段、资质名称和职能问卷 |
| `anomaly-question-templates.json` | 异常问答、答案和高墙标签 |
| `statuses.json` | 初始机构状态和特工 |
| `items.json` | 初始申领物目录 |
| `mission.json` | 初始任务 |
| `missionNotes.json` | 初始任务笔记 |
| `inMail.json` | 初始机构邮件 |
| `siphon.json` | 初始散逸端或相关列表 |
| `users.seed.json` | 初始用户，可由环境变量替代 |

这些文件只在对应数据库表为空时导入。导入完成后 MySQL 是唯一运行时数据源；修改 JSON 不会覆盖已有数据库内容。

若希望重新导入，请先备份数据库，再明确清理对应表。不要为了重导种子直接删除整个生产数据库。

## 职能手册资源

仓库保留阅读器集成代码，但不提供以下内容：

```text
pdfbook/TriangleAgency.pdf
pdfbook/page-images/page-NNN.jpg
pdfbook/vendor/dearflip/
```

- PDF 必须来自部署者有权使用的来源。
- `page-images/` 用于服务端生成按标签开放的局部页面。
- DearFlip 必须由部署者根据其独立许可证提供。
- `pdfbook/reader-config.json` 定义访问区域和标签，修改后运行 `npm run check`。

缺少这些资源不会阻止根服务启动，但手册应用无法提供完整功能。

## 音乐与上传文件

- `storage/music/`：服务会定期扫描的服务器音乐目录。
- `uploads/`：聊天和其他功能产生的运行时上传文件。
- 白板自定义素材和申领物图片主要保存在 MySQL。

确保运行 Node.js 的系统用户对所需目录具有读写权限。删除播放器中的本地曲目会实际删除服务器文件，因此必须将音乐目录纳入备份。

## 配置检查

```bash
npm run check
npm run security:scan
npm run check:live
```

`check:live` 需要服务和 MySQL 正在运行。它会检查健康接口、登录边界、受保护资源和数据库表字段备注。
