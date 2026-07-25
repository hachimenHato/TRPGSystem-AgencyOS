# 行动白板

“行动白板”是 AgencyOS 内置的多人协作桌面应用，基于 `tldraw` 5.2.5。它不是独立服务：浏览器、REST、WebSocket、账号、权限和 MySQL 连接都由根目录 `server.js` 统一提供。

## 运行边界

- 桌面入口：`/action-board/`
- REST：`/api/action-board/*`
- 白板同步：`/action-board/connect/:roomId`
- 行动控制：`/action-board/control/:campaignId`
- 鉴权：AgencyOS HttpOnly Cookie 或 Bearer JWT
- 数据库连接：根服务的共享 `mysql2` Pool
- 构建产物：`dist/` 与 `server-dist/integrated.mjs`

不要恢复独立登录页、查询参数身份、第二个 JWT 密钥、第二套用户表、独立数据库连接或单独监听端口。

## 权限

- 总经理：创建、切换与删除场景，同步玩家视角，建立/恢复检查点，编辑全部机构图层和维护自定义素材目录。
- 特工：进入当前场景并实时协作，只能修改权限模块允许的记录。
- 客户端隐藏控件只用于体验；REST 与 WebSocket 都必须执行服务端鉴权。

白板用户的姓名来自当前 AgencyOS 会话。已绑定玩家优先显示特工姓名；角色仍只使用 `gm` 与 `player`。

## 数据

- `tldraw_campaigns`：行动与当前全局场景。
- `tldraw_rooms`：场景元数据、自动快照与总经理手动检查点。
- `tldraw_assets`：图片、视频和底图二进制资源。
- `tldraw_catalog_items`：按行动和分类组织的机构工具库自定义图片元数据。

场景修改会持续自动保存到最新快照。“建立检查点”额外保存一个可恢复版本；“恢复检查点”会让全部在线用户重新进入该版本。当前每个场景保留一个手动检查点，没有伪装成版本历史列表。总经理删除场景时会同步切换在线用户；最后一个场景不可删除。

机构工具库内置 533 项 CC0 俯视素材，并允许总经理在 Token、室内平面、城市街区、外勤标记和异常体分类中上传 PNG、JPG、WebP 或 SVG 图片。自定义素材通过受鉴权 API 存入共享 MySQL，并实时通知在线用户刷新目录。

创建者同时保存 `users.id` 外键与显示名快照。删除用户时外键置空，历史显示名继续可读。完整结构见根目录 `docs/DATA_MODEL.md`。

## 开发

从根目录安装与构建：

```bash
pnpm --dir action-board install
npm run build:board
npm start
```

只开发前端时可运行：

```bash
pnpm --dir action-board dev
```

Vite 会把 API 和 WebSocket 代理到 `http://localhost:3000`，因此根服务仍需启动并负责登录。修改服务端集成代码后必须重新执行 `npm run build:board` 并重启根服务。

验证：

```bash
pnpm --dir action-board test
npm run verify
```

浏览器回归至少覆盖总经理与特工同时在线、场景切换和删除同步、隐藏后重新显示、图像 GM 角标、用户颜色同步、小地图、玩家越权拒绝、断线重连、关闭桌面窗口后连接释放，以及重新打开后读取最新数据。

## 配置

配置写在根 `.env`：

```env
ACTION_BOARD_CAMPAIGN_ID=operation-001
ACTION_BOARD_AUTOSAVE_DEBOUNCE_MS=1500
ACTION_BOARD_AUTOSAVE_INTERVAL_MS=30000
ACTION_BOARD_ROOM_IDLE_CLOSE_MS=15000
ACTION_BOARD_MAX_ASSET_BYTES=20971520
VITE_TLDRAW_LICENSE_KEY=
```

生产使用 tldraw SDK 时，每个部署者都必须从 tldraw 获取适用的试用、商业或 Hobby License 密钥。Hobby License 必须保留 “made with tldraw” 水印，不得通过 CSS 隐藏许可证提示。公开 AgencyOS 源码不会向下游转授 tldraw 许可证。

## 来源

核心画布由 [tldraw](https://github.com/tldraw/tldraw) 提供；内置俯视素材来自 [Kenney Top-down Shooter](https://kenney.nl/assets/top-down-shooter)。许可证、生产部署要求和素材来源见 [NOTICE.md](NOTICE.md) 与 [根第三方清单](../THIRD_PARTY_NOTICES.md)。
