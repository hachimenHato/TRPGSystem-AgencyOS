# 播放器

## 边界

“播放器”是桌面右下角常驻组件，不是可关闭的普通桌面窗口：

- DOM 外壳：`index.html`。
- 前端逻辑：`assets/js/desktop-music-player.js`。
- 最终样式：`assets/css/system-ui-polish.css`。
- 服务：`lib/music/agency-music-service.js`。
- 仓储：`lib/music/mysql-music-repository.js`。
- 音乐目录：`AGENCY_MUSIC_DIR`，默认 `storage/music`。
- 身份、Cookie/JWT、HTTP Server、Socket.IO、MySQL Pool 和用户表全部复用根服务。

前端通过根服务白名单读取 Howler Core 和 Lucide UMD 文件。Howler 使用 HTML5 音频模式，以便大文件按 Range 流式播放；最终曲目、状态、时间基准、全局音量和静音都由服务端决定。

## 权限与优先级

- 所有登录用户可查看当前曲名、播放状态，并调整本机音量和静音。
- 只有总经理可管理曲库和发送公共播放控制。
- 玩家音量与静音仅存在于当前页面内，刷新后从服务端全局值重新初始化。
- 总经理发送音量或静音时，事件携带 `forceAudioSettings`，立即覆盖所有玩家当前的本地设置。
- 玩家在覆盖后仍可再次进行本地调整，直到下一次总经理覆盖。
- 总经理播放、暂停、停止、上一曲、下一曲、跳转、音量和静音均写入 MySQL 并广播。

## 数据流

1. 登录后桌面调用 `/api/music/bootstrap`，读取曲库、权威播放状态、权限和上传限制。
2. 页面使用同一根 Socket.IO 连接发送 `music:ready`，加入 `agency-music:clients` 房间。
3. 总经理通过 `POST /api/music/control` 发送命令；仓储在事务中锁定单例播放状态并计算新状态。
4. 服务端提交后广播 `music:state`；客户端让 Howler 对齐服务器曲目和时间基准。
5. 曲库变化广播 `music:library:changed`，打开的总经理曲库局部刷新。
6. 客户端每 15 秒请求一次权威状态；播放时间偏差超过阈值时才校正 seek，避免连续抖动。
7. Howler 成功解码后通过元数据接口回报真实时长；服务端保存 `duration_seconds`，并把已经越过新时长的陈旧播放态归一为停止。

## REST API

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/music/bootstrap` | 登录用户 | 曲库、状态、权限和限制 |
| GET | `/api/music/state` | 登录用户 | 当前权威播放状态 |
| POST | `/api/music/control` | 总经理 | 播放、暂停、停止、切曲、跳转及全局音量/静音 |
| POST | `/api/music/tracks/:id/metadata` | 登录用户 | 回报客户端已解码的媒体时长 |
| POST | `/api/music/tracks/url` | 总经理 | 新增 URL 音乐 |
| POST | `/api/music/tracks/import` | 总经理 | 批量导入 URL 音乐 |
| POST | `/api/music/tracks/upload` | 总经理 | 最多 64 个本地音乐文件 |
| PATCH | `/api/music/tracks/:id` | 总经理 | 修改名称、排序和 URL |
| DELETE | `/api/music/tracks/:id` | 总经理 | 删除条目；文件来源同时删除物理文件 |
| POST | `/api/music/scan` | 总经理 | 立即扫描服务器目录 |
| GET | `/api/music/tracks/:id/stream` | 登录用户 | 受保护的音频 Range 流或 URL 重定向 |

批量 URL JSON 可以直接是数组，也可以是 `{ "tracks": [...] }`。每项格式：

```json
{
  "title": "任务简报背景",
  "url": "https://example.invalid/audio/briefing.mp3",
  "sortOrder": 20
}
```

URL 仅允许 HTTP/HTTPS 且不能包含内嵌用户名或密码。支持 MP3、MPEG、OGG/OGA、WAV、M4A、AAC、FLAC、WebM 和 Opus 文件。

## Socket.IO

客户端发送：

- `music:ready`
- `music:control`（旧客户端兼容路径；当前桌面控制使用 REST）

`music:control.command` 可为 `play`、`pause`、`stop`、`previous`、`next`、`seek`、`volume`、`mute` 或播放器结束时使用的 `ended`。服务端再次校验总经理角色。

服务端广播：

- `music:state`
- `music:library:changed`

浏览器物理时钟和 Howler 状态都不是权威数据。媒体时长回报只更新曲目元数据，不赋予客户端播放控制权。断线重连、刷新或新登录必须以服务端状态重建。

## 文件目录与删除

- 服务启动时创建音乐目录并执行递归扫描，之后每 30 秒扫描一次。
- 扫描只接收受支持扩展名，最多读取 5000 个文件。
- `storage_key` 始终是音乐目录内的相对路径；解析、播放和删除前都验证绝对路径仍在目录中。
- 上传文件使用随机服务器名，原始文件名另存于表中。
- 来源摘要保证同一路径或 URL 幂等，不因重复扫描产生副本。
- 自动发现后从目录消失的条目标记为不可用；显式删除会同时删除数据库条目和本地文件。
- `storage/music` 内容不提交版本库，也不通过 Express 静态目录公开。

## 浏览器回归

至少使用两个独立浏览器上下文登录总经理和特工，验证：

1. 玩家看不到播放控制和曲库管理，总经理可见。
2. 曲目、播放/暂停/停止、上一曲和下一曲在两端一致。
3. 音频 Range 请求成功，Howler 能发声，时长与进度持续更新，最终播放曲目与服务端状态一致。
4. 玩家本地音量不广播；总经理音量/静音立即覆盖；玩家刷新后恢复全局值。
5. URL 新增、JSON 导入、批量上传、编辑、分页、扫描和确认删除。
6. 删除文件曲目后物理文件确实不存在，路径越界请求被拒绝。
7. 折叠状态、窄视口、长曲名、空曲库和错误提示不遮挡任务栏。

测试结束后清除测试曲目、物理文件、播放状态、音乐审计记录和截图。
