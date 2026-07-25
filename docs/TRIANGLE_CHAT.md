# 三角特讯

## 边界

三角特讯是 AgencyOS 的受保护桌面子应用：

- 前端：`triangle-chat/`，路由 `/triangle-chat/`。
- 服务：`lib/chat/triangle-chat-service.js`。
- 仓储：`lib/chat/mysql-chat-repository.js`。
- Markdown：`lib/chat/markdown.js`。
- 身份、Cookie、JWT、HTTP Server、Socket.IO 与 MySQL Pool 全部复用根服务。
- 不创建第二套账号、端口、数据库连接或聊天专用密码。

玩家聊天显示名优先使用绑定特工名；总经理使用账号显示名。账号删除后，消息和日志依靠发送者快照继续可读。

## 数据流

1. 前端通过 `/api/chat/bootstrap` 读取当前身份、公共频道、当前用户私聊、人员、表情和未读数。
2. 前端连接根 Socket.IO，发送 `chat:ready`，再发送 `chat:join` 加入当前频道。
3. 消息使用 `clientNonce` 幂等提交；服务端校验正文、附件、回复与提及并写入 MySQL。
4. 服务端读取持久化后的消息并广播 `chat:message:created`；公共频道发往频道房间，私聊只发往两名成员的用户房间，客户端不自行决定最终消息 ID 或内容。
5. 断线重连后重新读取分页历史；输入状态只实时广播，不落库。

## REST API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/chat/bootstrap` | 身份、频道、人员、表情、权限与限制 |
| GET | `/api/chat/unread` | 当前用户总未读数 |
| GET | `/api/chat/channels/:id/messages` | `before` 游标分页消息 |
| GET | `/api/chat/channels/:id/search` | 当前频道正文检索 |
| POST | `/api/chat/direct/:userId` | 创建或取得与指定用户的双人私聊 |
| POST/PATCH/DELETE | `/api/chat/channels...` | 总经理创建、修改、归档频道 |
| GET | `/api/chat/logs` | 分页结构化通讯日志 |
| POST | `/api/chat/preview` | 安全 Markdown 预览 |
| POST/GET | `/api/chat/attachments...` | 图片上传与鉴权读取 |
| POST/PUT/DELETE/GET | `/api/chat/emojis...` | 自定义表情管理与图片读取 |

图片接受 PNG、JPEG、WebP、GIF 和 AVIF。普通静态图会自动旋转、限制到 1800 像素并转 WebP；自定义表情输入上限为 8 MB，静态表情最长边限制到 512 像素，动态 GIF 最长边限制到 640 像素并保留动画。所有二进制存入 MySQL，未登录请求不能读取。单独发送的自定义表情按贴图尺寸展示，正文内混排时使用紧凑尺寸。

## Socket.IO 事件

客户端发送：

- `chat:ready`
- `chat:join`
- `chat:message:send`
- `chat:message:recall`
- `chat:reaction:toggle`
- `chat:typing`
- `chat:read`
- `chat:nudge`

服务端广播：

- `chat:presence`
- `chat:message:created`
- `chat:message:recalled`
- `chat:reaction:changed`
- `chat:typing`
- `chat:nudge`
- `chat:channels:changed`
- `chat:emojis:changed`

事件回调统一返回 `{ ok: true, ... }` 或 `{ ok: false, error, code }`。发送端必须等待回调，不得在成功前清空草稿。

## 权限与规则

- 所有登录用户可读取和发送公共频道消息。
- 私聊固定由两名用户组成，同一对用户复用同一个 `direct_key` 频道。消息、附件、检索、已读、输入状态、反应、撤回、震动、日志和 Socket 加入均在服务端校验成员关系。
- 总经理不会自动获得其他用户私聊的查看权限；私聊事件只广播给成员用户房间。
- 只有总经理可创建、修改和归档频道；服务端必须再次校验角色。
- 发送者可在五分钟内撤回自己的消息；总经理可撤回任意消息。
- `@所有人`、`@全体` 和 `@all` 只有总经理会被解析为全体提及。
- 用户可修改或删除自己创建的自定义表情；总经理可管理全部表情。
- 闪屏震动只能发给其他在线用户，同一目标十秒限一次。
- 输入状态不写入数据库；消息、撤回、频道、表情与震动写入审计日志。

根桌面也维持聊天实时连接。聊天窗口关闭时，普通 `@` 与私聊消息仍会在右下角显示可点击通知；闪屏震动会直接打开并聚焦三角特讯，随后切换到事件所属线路。

## Markdown 安全

消息正文以原始 Markdown 存储。`markdown-it` 禁用原生 HTML，输出再由 `sanitize-html` 使用明确标签、属性和 URL 协议白名单净化。前端只装饰净化后的文本节点中的 `@用户名` 和 `:shortcode:`，不会处理 `code`、`pre` 或链接节点。

## 浏览器回归

至少使用总经理和特工两个独立浏览器上下文验证：

1. 在线名册和绑定特工显示名。
2. 输入状态、普通消息、Markdown、@ 提醒、私聊与未读数。
3. 回复、消息反应和撤回权限。
4. 本地图片与自定义表情的新增、修改、删除。
5. 关闭聊天窗口后的桌面 @/私聊通知，以及闪屏震动自动打开并定位线路。
6. 闪屏震动、通讯日志筛选与分页。
7. 桌面图标、任务栏、最小化、关闭重开刷新和窄窗布局。

测试结束后删除测试消息、附件、表情、频道、日志和截图。
