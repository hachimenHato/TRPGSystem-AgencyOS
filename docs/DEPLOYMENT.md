# 部署指南

AgencyOS 由一个 Node.js 根服务和一个 MySQL 8 数据库组成。职业生涯与行动白板需要预先构建，其他应用由根服务直接提供。

## 部署前检查

1. 使用 Node.js 20.19 或更高版本，推荐 Node.js 22。
2. 创建独立 MySQL 数据库和最小权限账号。
3. 从 `.env.example` 创建 `.env`。
4. 设置生产 `JWT_SECRET`、数据库连接和首个总经理。
5. 如需行动白板，在构建前设置 tldraw 许可证密钥。
6. 安装依赖并运行 `npm run verify`。

## 标准 Linux 部署

```bash
git clone https://github.com/hachimenHato/TRPGSystem-AgencyOS.git
cd TRPGSystem-AgencyOS

npm ci
npm --prefix triangle_soft ci
npx --yes pnpm@11.7.0 --dir action-board install --frozen-lockfile
npm run verify
```

创建 `.env` 后启动：

```bash
npm start
```

生产环境建议使用 systemd、PM2 或托管面板保持进程运行。无论使用哪种进程管理器，工作目录都必须是仓库根目录，启动命令必须最终执行 `node server.js`。

## 1Panel 部署

### 1. 数据库

在 1Panel 中安装 MySQL 8，创建：

- 数据库：`agencyos`
- 专用用户：`agencyos`
- 字符集：`utf8mb4`

记录面板给出的内部连接地址。Node.js 运行在容器中时，`MYSQL_HOST=127.0.0.1` 通常指向 Node 容器自身，应改为 MySQL 服务的容器名或内部地址。

### 2. Node.js 运行环境

1. 将仓库克隆或上传到项目目录。
2. 创建 Node.js 22 运行环境。
3. 项目目录和工作目录都选择仓库根目录。
4. 开启根目录 `node_modules` 安装。
5. 映射容器端口 `3000`。
6. 配置 `.env` 或在面板环境变量中填写同名变量。

1Panel 的自动依赖安装通常只处理根 `package.json`。职业生涯和行动白板仍需单独安装、构建。

### 3. 首次构建

如果运行环境必须先启动才能进入终端，可以临时使用自定义启动命令：

```bash
tail -f /dev/null
```

进入运行环境终端，确认当前目录是仓库根目录，然后执行：

```bash
npm ci
npm --prefix triangle_soft ci --include=optional
npx --yes pnpm@11.7.0 --dir action-board install --frozen-lockfile
npm run verify
```

确认存在：

```text
triangle_soft/dist/index.html
action-board/dist/index.html
action-board/server-dist/integrated.mjs
```

停止临时运行环境，将启动命令改为：

```bash
npm start
```

如果面板支持自定义完整命令，也可以在首次部署时执行：

```bash
sh -lc 'npm ci && npm --prefix triangle_soft ci --include=optional && npx --yes pnpm@11.7.0 --dir action-board install --frozen-lockfile && npm run verify && exec node server.js'
```

构建完成后建议恢复为单纯的 `npm start`，避免每次重启都重新下载依赖。

## HTTPS 与 Cookie

公网部署配置：

```env
NODE_ENV=production
AGENCY_COOKIE_SECURE=true
```

生产模式下登录 Cookie 使用 Secure 属性，因此必须通过 HTTPS 访问。若直接使用 HTTP，可能出现登录成功后立即返回登录页的现象。

只有可信局域网确实无法使用 HTTPS 时，才设置：

```env
AGENCY_COOKIE_SECURE=false
```

## 反向代理与 WebSocket

建议使用独立域名并代理到 `127.0.0.1:3000`。当前前端使用根路径 `/api`、`/assets` 和多个 WebSocket 地址，不建议直接部署在 `/agencyos/` 子路径下。

Nginx 代理至少应保留：

```nginx
proxy_http_version 1.1;
proxy_set_header Upgrade $http_upgrade;
proxy_set_header Connection "upgrade";
proxy_set_header Host $host;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_read_timeout 3600s;
proxy_send_timeout 3600s;
client_max_body_size 2g;
proxy_buffering off;
```

不要为 API、Socket.IO、行动白板同步或受保护手册响应启用反向代理缓存。

## 端口与网络

- 对公网只开放 `80/443`。
- Node.js 的 `3000` 端口只供反向代理或可信内网访问。
- MySQL 的 `3306` 不应直接暴露到公网。
- 若使用容器网络，只允许应用容器访问数据库服务。

## AGPL 源码入口

公开提供修改后的 AgencyOS 服务时，将：

```env
AGENCY_PUBLIC_SOURCE_URL=https://github.com/<账号>/<仓库>/tree/<部署提交>
```

指向与运行版本一致的源码。配置后，开始菜单会显示源码入口。每次更新部署版本时同步更新该地址。

## 更新

更新前先备份，再执行：

```bash
git pull --ff-only
npm ci
npm --prefix triangle_soft ci
npx --yes pnpm@11.7.0 --dir action-board install --frozen-lockfile
npm run verify
```

验证通过后重启 Node.js 服务。数据库结构会在启动时幂等升级。

如果安装了新的 tldraw 密钥或修改了 `action-board/.env.local`，必须重新执行 `npm run build:board`。

## 备份

至少备份：

- MySQL `agencyos` 数据库；
- `.env`，并限制访问权限；
- `storage/music/`；
- `uploads/`；
- 部署者自行提供的手册、页面图和 DearFlip；
- 其他挂载到运行环境中的授权资源。

不需要备份：

- `node_modules/`；
- `triangle_soft/dist/`；
- `action-board/dist/`；
- `action-board/server-dist/`；
- 日志、缓存和临时测试产物。

定期验证数据库备份可以恢复。不要只保留同一块存储设备上的单一备份。

## 健康检查与日志

服务健康接口：

```text
GET /api/health
```

常见日志位置取决于进程管理器：

- 1Panel：网站或运行环境的“日志”页面；
- PM2：`pm2 logs`；
- systemd：`journalctl -u <服务名> -f`；
- 直接启动：当前终端标准输出。

部署后运行：

```bash
npm run check:live
```

该命令会检查 MySQL、认证跳转、静态资源边界、受保护路由和数据库备注。
