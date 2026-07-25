# 手册开发与集成

本文描述手册在 AgencyOS 统一后端中的真实链路。页码和不可破坏约束先读 [../AGENTS.md](../AGENTS.md)，字段说明见 [CONFIGURATION.md](CONFIGURATION.md)。

## 架构

```mermaid
sequenceDiagram
  participant Reader as pdfbook/app.js
  participant Root as AgencyOS server.js
  participant Store as MysqlDataStore
  participant PDF as TriangleAgency.pdf / page-images
  Reader->>Root: GET /api/manual/config
  Root->>Store: 解析当前用户与绑定特工
  Root-->>Reader: 去除 server-only manualAccess 的个性化配置
  Reader->>Root: POST /api/manual/session
  Root-->>Reader: documentUrl=/api/manual/document
  Reader->>Root: GET /api/manual/document (Range + Cookie/Bearer)
  alt GM
    Root->>PDF: 读取完整源 PDF
  else Player
    Root->>Store: 读取轨道和额外解锁标签
    Root->>PDF: 生成/缓存个性化 PDF
  end
  Root-->>Reader: 200/206 application/pdf
```

浏览器不读取 `reader-config.json`、`manual-metadata.json` 或 `page-images/` 的原始静态路径。根服务读取它们，按身份返回安全子集或生成文档。

## 根服务职责

手册服务目前在 `server.js`，关键符号：

- `getManualConfig`
- `getPersonalizedManualConfig`
- `getPlayerManualDocument`
- `sendPdfBuffer`
- `/api/manual/config`
- `/api/manual/session`
- `/api/manual/document`

根服务固定读取：

```text
pdfbook/reader-config.json
pdfbook/manual-metadata.json
pdfbook/TriangleAgency.pdf
pdfbook/page-images/page-NNN.jpg
```

`reader-config.document` 是前端兼容字段，不允许把它变成任意文件读取入口。源 PDF 路径必须保持受控且位于 `pdfbook/`。

## API

### `GET /api/manual/config`

要求登录。返回阅读器标题、目录、页码、通用限制和当前用户可用文档地址。服务端删除 `manualAccess`，不把标签到页码/区域映射发给玩家。

### `POST /api/manual/session`

要求登录。返回当前会话的受保护 `documentUrl`。现有根 Cookie/Bearer 就是授权，不创建第二种读者 token。

### `GET|HEAD /api/manual/document`

要求登录，支持标准 `Range`、`Content-Range`、`Accept-Ranges` 和 206。GM 响应源文件；玩家响应生成的个性化文档。

不要把文档改成无 Range 的普通下载。PDF.js 会并发发起范围请求；音频/静态代理中的缓存中间件也不能删除 Range 头。

## 个性化文档

生成输入：

- 绑定特工的三条轨道状态。
- `manualAccess.trackTagSlots`。
- 特工 canonical `unlockedHighWallTags` 与 GM 额外标签。
- `manualAccess.gmOnlyDisplayPages`、`highWallDisplayPageStart`、`highWallSections`。
- `manual-metadata.json` 的链接和 outline。

生成规则：

1. 公共范围保留原 PDF 页。
2. GM 专用范围不进入玩家可读内容。
3. 高墙页只组合已解锁标签对应的受保护页面图像矩形。
4. 同页多个已解锁矩形合并到同一生成页，未授权矩形保持空白。
5. 内部链接目标重映射到生成后的物理页。
6. 外部链接只随被保留内容进入。
7. Outline 使用生成后的目标页并保留可用层级。

服务器缓存生成结果。缓存键必须至少覆盖用户/特工、解锁标签和配置版本；配置 mtime 或标签变化后不得返回旧文档。

## 页码换算

当前：

```text
pageNumberStart = -3
display = physical - 4
physical = display + 4
```

业务边界在配置中按显示页表达：

- `gmOnlyDisplayPages: 136..197` -> 物理页 140..201。
- `highWallDisplayPageStart: 198` -> 物理页 202。

`highWallSections[].physicalPage` 始终是物理页，不再次加偏移。

## 前端链路

`pdfbook/app.js` 的 `bootstrap` 顺序不能打乱：

1. 请求个性化配置。
2. 建立阅读会话，获取受保护 document URL。
3. 安装 PDF.js 访问和受限页拦截。
4. 加载 PDF.js 文档、链接和书签。
5. 创建 DearFlip 阅读器。
6. 创建目录、书签、缩略图、页码和悬浮控制。

前端限制主要防止阅读器子层泄露文本/注释；真正的权限边界仍是服务端只发送已授权 PDF 内容。CSS 遮罩不能替代服务端个性化。

## 配置维护

### 修改目录或显示

编辑 `reader-config.json` 的通用字段，运行：

```bash
npm run check
```

刷新/重新打开手册窗口。配置由根服务按 mtime 重新读取，不需要独立手册服务重启；改动服务端代码时仍需重启根服务。

### 更新源 PDF 元数据

先备份手工配置，然后使用根脚本：

```bash
python scripts/extract-manual-metadata.py
python scripts/build-manual-high-wall-sections.py
npm run check
```

重新生成后必须审查：

- `physicalPageCount`。
- 目录页和页码偏移。
- 所有链接目标与书签层级。
- `highWallTagCatalog.sectionCount`。
- 跨页/同页多标签边界。
- 手工修正区域是否被覆盖。
- 每个引用页的 `page-NNN.jpg` 是否存在。

不要把生成脚本视为最终 OCR 真相。页边标签、跨栏和小区域仍要人工视觉核对。

## 静态安全边界

以下 URL 必须不可直接访问：

```text
/pdfbook/TriangleAgency.pdf
/manual/TriangleAgency.pdf
/manual/reader-config.json
/manual/manual-metadata.json
/manual/page-images/page-202.jpg
/server.js
```

源目录不能通过 `express.static(ROOT_DIR)` 或 `express.static(pdfbook)` 无条件暴露。`/manual/` 静态挂载前有私有资源阻断，并且文档只从鉴权 API 返回。

这不是 DRM：获准查看的浏览器会收到其个性化 PDF 字节。机密内容的保护依赖身份、服务端授权和不发送未授权内容。

## 排错

### 页面显示 HTML 或 `Unexpected token '<'`

通常是 API/构建路由错误：

1. 在 Network 面板确认失败 URL。
2. `/api/manual/*` 应返回 JSON/PDF，不应返回根 `index.html`。
3. 检查登录 Cookie 是否存在且未过期。
4. 运行 `npm run check:live` 验证未登录边界。

### 文档打不开或一直加载

- 检查 `pdfbook/TriangleAgency.pdf` 是否存在。
- 检查 `/api/manual/document` 的 200/206、`Content-Type: application/pdf` 和 Range 头。
- 检查 PDF.js worker 与 DearFlip 静态资源请求。
- GM 能开、玩家不能开时，检查特工绑定、标签和生成日志。

### 书签或链接消失

- 检查 `manual-metadata.json` 是否与当前 PDF 同版本。
- 检查目标物理页是否被生成文档保留/替换。
- 检查生成逻辑是否重映射内部 destination。
- 不要用全页栅格替换公共 PDF 页面。

### 高墙区域错误

- 用物理页定位 `page-NNN.jpg`。
- 检查 0..1 区域是否越界。
- 同一标签可以有多条记录，不要错误去重。
- 运行 `npm run check` 核对目录计数和图像。
- 用无标签和单标签特工比较生成 PDF，而不是只看 GM 原文。

### 修改配置后仍是旧内容

- 关闭并重新打开桌面窗口。
- 确认配置文件 mtime 已改变。
- 检查玩家缓存键是否包含当前标签和配置版本。
- 服务端实现变化后重启根服务。

## 验证矩阵

完整矩阵见 [../../docs/TESTING.md](../../docs/TESTING.md)。手册最少覆盖：

1. GM 完整文档。
2. 无标签玩家公共文档。
3. 仅轨道标签玩家。
4. 仅额外标签玩家。
5. 同页多个标签分别授权。
6. 内部链接、外部链接、书签和目录。
7. GET、HEAD、首段 Range、中段 Range 和未登录请求。
8. 桌面、窄屏、目录隐藏、悬浮工具栏、更多菜单和全屏。

测试结束后不要留下个性化 PDF、用户解锁改动、截图或临时脚本。
