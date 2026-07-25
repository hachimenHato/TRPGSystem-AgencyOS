# AgencyOS

面向 **Triangle Agency** TRPG 的自托管多人在线机构系统。AgencyOS 将特工档案、总经理管理、任务资料、同步掷骰、职业生涯、行动白板、内部通讯、申领物、打卡、邮件、规则手册和同步播放器整合为一个复古桌面环境。

> 本项目是非官方爱好者工具，与 Triangle Agency 的出版方或权利人没有隶属、认可或合作关系。仓库不提供规则书 PDF、规则书图片、受限制的规则文本或第三方商业许可证。

## 功能概览

| 模块 | 主要功能 |
| --- | --- |
| 工作台 | 机构状态、特工卡片、任务档案、同步 3D 骰子、轨道和入职问卷 |
| 管理后台 | 用户、特工、任务、报告、邮件、审批、权限和机构数据管理 |
| 职业生涯 | 特工初始化、角色卡调整、审批草稿、资源与记录 |
| 行动白板 | 基于 tldraw 的多人场景、图层权限、素材库和检查点 |
| 三角特讯 | 频道、私聊、Markdown、图片、表情、反应、撤回和通知 |
| 申领物库 | 目录检索、图片、申领条件、购买与库存同步 |
| 打卡签到 | 上下班打卡、月历、工时统计、状态与提醒 |
| 紧急处理 | 机构邮件、未读状态、分页和详情 |
| 播放器 | 总经理同步控制曲库，特工保留本地音量设置 |
| 职能手册 | 鉴权阅读器、书签、链接和按权限生成的个性化文档 |

所有应用共用同一套登录会话、角色权限、MySQL 数据和 Socket.IO 连接。总经理专用功能同时受前端入口与服务端权限保护。

## 快速开始

### 1. 准备环境

需要：

- [Node.js](https://nodejs.org/) 20.19 或更高版本，推荐 Node.js 22；
- MySQL 8.x；
- Git；
- Chrome、Edge 或其他现代 Chromium 浏览器。

不需要全局安装 pnpm，也不需要运行 `corepack enable`。

### 2. 下载源码

```bash
git clone https://github.com/hachimenHato/TRPGSystem-AgencyOS.git
cd TRPGSystem-AgencyOS
```

### 3. 创建数据库

使用 MySQL 管理账号执行：

```sql
CREATE DATABASE agencyos
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

CREATE USER 'agencyos'@'%' IDENTIFIED BY '请替换为独立强密码';
GRANT ALL PRIVILEGES ON agencyos.* TO 'agencyos'@'%';
FLUSH PRIVILEGES;
```

如果数据库和应用在同一台机器，可以按实际安全策略将 `%` 改为 `localhost`。不要让应用使用 MySQL 的 `root` 账号。

### 4. 安装与构建

```bash
npm ci
npm --prefix triangle_soft ci
npx --yes pnpm@11.7.0 --dir action-board install --frozen-lockfile
npm run build
```

首次安装需要从 npm 下载依赖。以后只有源码或依赖发生变化时才需要重新构建。

### 5. 创建配置

复制示例文件：

```bash
# Linux / macOS
cp .env.example .env

# Windows PowerShell
Copy-Item .env.example .env
```

至少修改以下值：

```env
PORT=3000
NODE_ENV=development
AGENCY_COOKIE_SECURE=false

JWT_SECRET=<独立随机密钥>

MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_USER=agencyos
MYSQL_PASSWORD=<上一步创建的数据库密码>
MYSQL_DATABASE=agencyos

AGENCY_BOOTSTRAP_GM_USERNAME=<首个总经理用户名>
AGENCY_BOOTSTRAP_GM_PASSWORD=<首个总经理强密码>
AGENCY_BOOTSTRAP_GM_DISPLAY_NAME=<显示名称>
```

可以用 Node.js 生成 `JWT_SECRET`：

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

三个 `AGENCY_BOOTSTRAP_GM_*` 值只在 `users` 表为空时使用。首个总经理创建成功后，应从部署环境中移除总经理明文密码。

### 6. 启动

```bash
npm start
```

打开 <http://localhost:3000>。应用会在首次启动时自动创建并升级数据库表。使用刚才配置的总经理账号登录，然后在“管理后台”中创建特工和其他用户。

## 第一次使用

建议总经理按以下顺序初始化系统：

1. 登录并确认可以打开“管理后台”。
2. 创建或完善特工档案。
3. 在用户管理中创建玩家账号。
4. 设置当前任务、机构状态、任务档案和申领物。
5. 让玩家登录并绑定可用特工。
6. 根据需要配置邮件、音乐、行动白板和手册资源。

玩家首次登录后需要绑定一名状态允许使用的特工。特工被收容、删除或失效后，绑定会在下次刷新或登录时清除。

完整操作说明见 [使用指南](docs/USER_GUIDE.md)。

## 必须自行配置的内容

公开仓库只提供程序和中性示例数据。以下内容不会随 Git 下载：

| 内容 | 是否必需 | 配置位置 |
| --- | --- | --- |
| MySQL 数据库和专用账号 | 必需 | `.env` 中的 `MYSQL_*` |
| `JWT_SECRET` | 必需 | `.env` |
| 首个总经理账号 | 新数据库必需 | `AGENCY_BOOTSTRAP_GM_*` |
| tldraw 生产许可证 | 生产使用行动白板时必需 | `action-board/.env.local` |
| ARC 与职业生涯定义 | 使用完整角色初始化时需要 | 从 `data/*.example.json` 创建本地 JSON |
| 异常问答模板 | 使用异常问答时需要 | `data/anomaly-question-templates.json` |
| 规则手册 PDF 和页面图 | 使用职能手册时需要 | `pdfbook/` 下的本地资源 |
| DearFlip 阅读器 | 使用拟真翻页界面时需要 | `pdfbook/vendor/dearflip/` |
| 申领物图片、音乐和上传素材 | 可选 | 管理后台或对应运行目录 |

`data/*.example.json` 只描述数据结构，不包含完整规则内容。复制时去掉 `.example`，填入你有权使用的数据，然后启动空数据库完成首次导入。导入后 MySQL 是唯一运行时数据源，JSON 不再参与日常保存。

详细文件清单与环境变量说明见 [配置指南](docs/CONFIGURATION.md)。

## 行动白板许可证

行动白板使用 tldraw SDK。开发环境可以在没有密钥的情况下调试；生产部署必须根据 [tldraw 官方许可说明](https://tldraw.dev/community/license) 取得适用于该部署的 Trial、Commercial 或 Hobby License。

将密钥写入不会提交的文件：

```env
# action-board/.env.local
VITE_TLDRAW_LICENSE_KEY=<该部署获得的密钥>
```

设置密钥后重新执行 `npm run build:board`。Hobby License 使用者必须遵守其水印和部署条件。仓库不会附带或转授任何 tldraw 密钥。

## 生产部署

生产环境至少需要：

- `NODE_ENV=production`；
- 高强度且唯一的 `JWT_SECRET`；
- HTTPS 反向代理；
- `AGENCY_COOKIE_SECURE=true`；
- 指向当前部署源码版本的 `AGENCY_PUBLIC_SOURCE_URL`；
- 不对公网直接开放 MySQL 端口；
- 对 MySQL、上传文件、音乐和本地授权资源进行备份。

NAS、1Panel、反向代理、WebSocket、更新和备份步骤见 [部署指南](docs/DEPLOYMENT.md)。

## 常用命令

```bash
npm start               # 启动根服务
npm run build           # 构建职业生涯和行动白板
npm test                # 运行根领域测试
npm run check           # 检查源码、配置、文档和手册区域
npm run verify          # 完整构建、测试、静态检查和安全扫描
npm run check:live      # 检查正在运行的服务与数据库结构
npm run security:scan   # 扫描准备公开的文件和高置信度秘密
```

开发说明见 [开发指南](docs/DEVELOPMENT.md)，贡献代码前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 项目结构

```text
.
├── index.html             # 桌面与工作台入口
├── server.js              # HTTP、认证、API 和 Socket.IO 根服务
├── lib/                   # MySQL 仓储和领域服务
├── assets/                # 全局样式、桌面脚本、图标与骰子资源
├── gm-editor/public/      # 管理后台
├── triangle_soft/         # 职业生涯 React/Vite 源码
├── action-board/          # tldraw 行动白板
├── triangle-chat/         # 三角特讯
├── requisitions/          # 申领物库
├── attendance/            # 打卡签到
├── pdfbook/               # 手册集成代码与权限配置
├── data/                  # 中性示例和本地首次导入文件
├── scripts/               # 检查与维护工具
└── docs/                  # 使用、部署、架构和开发文档
```

`triangle_soft/dist/`、`action-board/dist/` 和 `action-board/server-dist/` 是构建产物，不应手工修改。

## 文档

- [使用指南](docs/USER_GUIDE.md)
- [部署指南](docs/DEPLOYMENT.md)
- [配置指南](docs/CONFIGURATION.md)
- [系统参考](docs/SYSTEM_REFERENCE.md)
- [系统架构](docs/ARCHITECTURE.md)
- [数据模型](docs/DATA_MODEL.md)
- [开发指南](docs/DEVELOPMENT.md)
- [测试与回归](docs/TESTING.md)
- [界面规范](docs/UI_SYSTEM.md)
- [安全策略](SECURITY.md)
- [第三方来源与许可证](THIRD_PARTY_NOTICES.md)

## 许可证与第三方内容

第一方 AgencyOS 源码使用 [GNU AGPL-3.0-only](LICENSE)。通过网络向用户提供修改后的版本时，需要同时向这些用户提供相应版本的完整源码。

第三方代码和素材继续适用各自的许可证，详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。本许可证不授予 Triangle Agency 规则书文字、页面、插图、商标或其他游戏内容的权利；部署者必须自行确认其提供内容的使用与分发权限。
