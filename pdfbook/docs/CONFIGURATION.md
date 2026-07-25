# `reader-config.json` 完整配置说明

本文档描述当前代码实际支持的所有配置项、页码规则、优先级和边界行为。配置文件位于项目根目录：`reader-config.json`。

## 1. 最重要的规则：统一使用 PDF 物理页

项目里存在三种容易混淆的页码：

| 页码类型 | 含义 | 能否用于配置 |
| --- | --- | --- |
| PDF 物理页 | PDF 文件内部从 1 开始的页序号；封面也是第 1 个物理页 | **是。** `initialPage`、目录组和受限页都使用它 |
| 界面显示页 | 阅读器下拉框、状态条、缩略图标签显示的页码 | 否，由 `pageNumberStart` 换算得到 |
| 书页印刷页码 | PDF 页面画面中原本印出来的数字 | 否，程序不会 OCR 或自动识别它 |

换算公式：

```text
界面显示数字 = pageNumberStart + PDF 物理页 - 1
```

当前配置为：

```json
"pageNumberStart": -3
```

对应关系如下：

| PDF 物理页 | 公式结果 | 界面标签 |
| ---: | ---: | --- |
| 1 | -3 | 前置页 A |
| 2 | -2 | 前置页 B |
| 3 | -1 | 前置页 C |
| 4 | 0 | 第 0 页 |
| 12 | 8 | 第 8 页 |
| 144 | 140 | 第 140 页 |

当换算结果小于 0 时，界面故意不显示负数，而显示“前置页 A/B/C…”；结果等于 0 时会显示“第 0 页”。配置目录或受限页时仍应写左侧的物理页，不要写换算后的数字。

## 2. 当前完整配置

```json
{
  "document": "./TriangleAgency.pdf",
  "title": "Triangle Agency",
  "initialPage": 1,
  "pageNumberStart": -3,
  "tableOfContentsGroups": [
    {
      "name": "外勤特工手册目录",
      "pages": [12, 13]
    },
    {
      "name": "总经理工具包目录",
      "pages": [144, 145]
    }
  ],
  "outlineInitiallyOpen": false,
  "enable3D": true,
  "restrictionDefaults": {
    "title": "禁止访问",
    "message": "此页内容仅向获得授权的档案人员开放。",
    "code": "CLEARANCE REQUIRED",
    "accent": "#ff3b4f",
    "warning": "#ffd84a"
  },
  "restrictedPages": [
    46,
    47,
    {
      "from": 52,
      "to": 64,
      "title": "机密档案",
      "message": "你的当前权限等级不足，无法读取这一段内容。",
      "code": "LEVEL Ω / ACCESS DENIED"
    }
  ]
}
```

JSON 不允许注释、尾随逗号或重复键。建议始终使用整数页码和双引号。

## 3. 顶层字段速查

| 字段 | 类型 | 必填 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `document` | string | 否（兼容） | `./TriangleAgency.pdf` | 阅读器兼容字段；集成运行时由根服务覆盖为受保护 API |
| `title` | string | 否 | `PDF 档案` | 页面标题和左侧品牌标题 |
| `initialPage` | integer | 否 | `1` | 首次打开的 PDF 物理页 |
| `pageNumberStart` | integer | 否 | `1` | PDF 物理页 1 对应的界面显示数字，可为负数或 0 |
| `tableOfContentsGroups` | array | 否 | 无 | 推荐的具名目录组配置；出现时优先于旧字段 |
| `tableOfContentsPages` | array/entry | 否 | `[]` | 旧版无名称目录页配置，仅用于兼容 |
| `outlineInitiallyOpen` | boolean | 否 | `true` | PDF 书签侧栏是否初始展开；当前应设为 `false` |
| `enable3D` | boolean | 否 | `true` | 是否启用 DearFlip WebGL 3D 翻页 |
| `restrictionDefaults` | object | 否 | 内置警示样式 | 所有受限页的公共文案和颜色 |
| `restrictedPages` | array | 否 | `[]` | 受限的 PDF 物理页及单项覆盖样式 |

未知字段会被浏览器端忽略。`thumbnailRadius` 是早期“只显示当前页附近缩略图”实现遗留的旧字段；当前已经改为完整 308 页卡片 + 按视口懒加载，因此该字段已移除，写入也不会生效。

## 4. 文档与基础行为

### 4.1 `document`

```json
"document": "./TriangleAgency.pdf"
```

该字段只为前端配置格式兼容保留。AgencyOS 根服务固定从 `pdfbook/TriangleAgency.pdf` 读取授权源文件，并在返回浏览器配置时将文档地址覆盖为 `/api/manual/document`。修改此字段不会改变服务端文件路径，也不能用它读取远程 URL 或项目外文件。

替换授权源文件后应重启根服务，并重新生成/核对 `manual-metadata.json`、页面图像和高墙区域。只修改标题、目录、页码或访问策略时，关闭并重新打开手册窗口即可触发配置与个性化文档刷新。

### 4.2 `title`

```json
"title": "Triangle Agency"
```

用于：

- 浏览器标签标题：`<title> · 档案阅读器`；
- 桌面左侧竖排品牌文字；
- 加载提示文字。

它不会修改 PDF 内部元数据。

### 4.3 `initialPage`

```json
"initialPage": 1
```

- 使用 1-based PDF 物理页；
- 小于 1 或无效值会归一为 1；
- 大于 PDF 总页数时会在 PDF 加载后收敛到最后一页；
- 与 `pageNumberStart` 无关；
- 不允许用负值表示“倒数第几页”。

### 4.4 `pageNumberStart`

```json
"pageNumberStart": -3
```

表示 PDF 物理页 1 的显示数字。允许负数、0 和正数。它会统一影响：

- 页码下拉框；
- 当前页状态；
- 左侧 PDF 书签的页码；
- 具名目录菜单的页码范围；
- 缩略图标签。

它不会改变 DearFlip/PDF.js 的内部页索引，也不会改变受限页或目录组的配置语义。

受限警示画面右上角的页码也使用这套显示规则。例如当前配置下，受限物理页 46 会显示为 `PAGE 042`，而不是 `PAGE 046`；若受限页位于负数前置区间，则显示为 `FRONT A/B/C…`。受限页的 JSON 配置仍然必须填写物理页。

## 5. 具名目录组 `tableOfContentsGroups`

这是当前推荐格式。每个数组对象代表一个独立的业务目录组：

```json
"tableOfContentsGroups": [
  {
    "name": "外勤特工手册目录",
    "pages": [12, 13]
  },
  {
    "name": "总经理工具包目录",
    "pages": [144, 145]
  }
]
```

当只有一个有效组时，点击左侧黄色“目录页”按钮会直接跳到该组第一个物理页。当有两个或更多组时，按钮会打开带名称、显示页码范围和页数的菜单；点击某组跳到该组的第一个物理页。

### 5.1 目录组对象字段

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `name` | string | 推荐 | 菜单显示名称；空值时自动使用“目录 N” |
| `pages` | array | 三选一 | 一组物理页，可连续或不连续 |
| `page` | integer | 三选一 | 只有一个物理目录页时的简写 |
| `from` + `to` | integer | 三选一 | 包含首尾的连续物理页范围 |

三种页码写法示例：

```json
"tableOfContentsGroups": [
  {
    "name": "单页目录",
    "page": 12
  },
  {
    "name": "连续目录",
    "from": 30,
    "to": 32
  },
  {
    "name": "不连续目录",
    "pages": [50, 52, 53, { "from": 60, "to": 61 }]
  }
]
```

归一化行为：

- 页码会去重并升序排列；
- 小于 1、无法解析或超过 10,000 页的单个展开范围会被忽略；
- PDF 加载后，超过实际总页数的页码会被删除；
- 删除无效页后为空的组不会显示；
- 组内不连续页面仍属于同一具名组，菜单会显示多个范围；
- 不同具名组即使页码相邻，也不会自动合并；
- 同一个物理页可出现在多个组中；顶部总页数徽章按去重后的页数统计，而当前页可同时高亮多个组。

### 5.2 禁用目录快捷入口

显式配置空数组：

```json
"tableOfContentsGroups": []
```

黄色目录按钮会禁用。只要 `tableOfContentsGroups` 字段存在且是数组，它就优先于旧字段；即使数组为空，也不会回退到 `tableOfContentsPages`。

### 5.3 旧字段 `tableOfContentsPages`

为了兼容旧配置，在完全没有 `tableOfContentsGroups` 字段时仍支持：

```json
"tableOfContentsPages": [12, 13, 144, 145, 225]
```

旧字段没有名称。程序会把连续页自动分组，上例得到“目录 1”（12–13）、“目录 2”（144–145）和“目录 3”（225）。它也接受：

```json
"tableOfContentsPages": [
  12,
  { "page": 20 },
  { "pages": [30, 31] },
  { "from": 40, "to": 42 }
]
```

新项目应使用具名组，不建议继续添加旧格式。

## 6. PDF 书签面板 `outlineInitiallyOpen`

```json
"outlineInitiallyOpen": false
```

这是左侧“书签”按钮控制的 PDF Outline 面板，与黄色“目录页”快捷入口不是同一个概念：

- PDF 书签来自 `pdfDocument.getOutline()`；
- 具名目录组来自本配置文件；
- PDF 无书签时，程序会生成完整的按页目录；
- 书签面板以覆盖层展开，不挤压中央书本。

只有严格的 JSON 布尔值 `false` 会让面板初始关闭；省略或设为其他值时默认打开。当前产品要求初始关闭，因此请保留 `false`。

## 7. 3D 模式 `enable3D`

```json
"enable3D": true
```

- `true` 或省略：使用 DearFlip WebGL 拟真书本；
- `false`：关闭 WebGL，DearFlip 使用非 3D 路径；
- 默认阅读模式仍由代码固定为双页，不由此字段控制。

如果要把“默认单/双页模式”也做成配置，需要同时扩展 `normalizeConfig()` 和 `createDearFlipReader()`，当前没有对应 JSON 字段。

## 8. 受限页公共样式 `restrictionDefaults`

```json
"restrictionDefaults": {
  "title": "禁止访问",
  "message": "此页内容仅向获得授权的档案人员开放。",
  "code": "CLEARANCE REQUIRED",
  "accent": "#ff3b4f",
  "warning": "#ffd84a"
}
```

| 字段 | 类型 | 内置默认值 | 用途 |
| --- | --- | --- | --- |
| `title` | string | `禁止访问` | 中央大标题 |
| `message` | string | `此页内容仅向获得授权的档案人员开放。` | 最多绘制三行的说明文字 |
| `code` | string | `CLEARANCE REQUIRED` | 高对比警示代码 |
| `accent` | CSS color string | `#ff3b4f` | 边框、光晕、锁形标记主色 |
| `warning` | CSS color string | `#ffd84a` | 危险条纹和代码辅助色 |

颜色最终交给 Canvas 2D 使用。推荐十六进制、`rgb()`、`rgba()`、`hsl()` 等合法 CSS 颜色。文案过长时标题会自动缩小，说明会换行并截到三行；仍应保持简短，以兼顾窄缩略图。

## 9. 受限页 `restrictedPages`

所有页码均为 1-based PDF 物理页。支持四种写法，可混用。

### 9.1 单个页码

```json
"restrictedPages": [46, 47]
```

使用 `restrictionDefaults` 的全部样式。

### 9.2 单页对象

```json
"restrictedPages": [
  {
    "page": 9,
    "message": "这一页需要额外授权。"
  }
]
```

### 9.3 离散页数组

```json
"restrictedPages": [
  {
    "pages": [20, 23, 28],
    "code": "TEAM LEAD ONLY"
  }
]
```

`pages` 中应放数字或数字字符串，不支持在这里嵌套范围对象。

### 9.4 连续范围

```json
"restrictedPages": [
  {
    "from": 30,
    "to": 35,
    "title": "机密档案"
  }
]
```

`from`、`to` 都包含在内。请勿写不合理的大范围，因为浏览器初始化时会逐页展开策略。

### 9.5 单项覆盖和冲突优先级

每个对象都可覆盖 `title`、`message`、`code`、`accent`、`warning`：

```json
"restrictedPages": [
  6,
  {
    "from": 10,
    "to": 12,
    "title": "总经理专用",
    "message": "当前角色无权读取。",
    "code": "GM CLEARANCE REQUIRED",
    "accent": "#7c5cff",
    "warning": "#63f5a6"
  }
]
```

同一物理页被多次配置时，数组中**最后一个匹配条目覆盖之前条目**。后一个条目会重新从 `restrictionDefaults` 合并，而不是继承前一个条目的局部覆盖。例如先给第 10 页设置自定义标题、后面又只给第 10 页设置自定义颜色，最终标题会回到公共默认值。

无效或小于 1 的页码会被忽略；超过 PDF 实际总页数的策略在 PDF 加载后删除。

## 10. 配置生效位置

| 配置变化 | 只刷新浏览器 | 必须重启服务器 |
| --- | ---: | ---: |
| `title` | 是 | 否 |
| `initialPage` | 是 | 否 |
| `pageNumberStart` | 是 | 否 |
| 目录组 | 是 | 否 |
| `outlineInitiallyOpen` | 是 | 否 |
| `enable3D` | 是 | 否 |
| 受限页和警示样式 | 是 | 否 |
| `document` | 无运行时效果 | 否 |

根服务会读取配置 mtime 并清理个性化文档缓存；`document` 例外，因为集成服务固定使用受保护的 `pdfbook/TriangleAgency.pdf`。

## 11. 常用完整示例

### 11.1 无受限页、单个具名目录

```json
{
  "document": "./manual.pdf",
  "title": "产品手册",
  "initialPage": 1,
  "pageNumberStart": 1,
  "tableOfContentsGroups": [
    {
      "name": "产品手册目录",
      "from": 2,
      "to": 3
    }
  ],
  "outlineInitiallyOpen": false,
  "enable3D": true,
  "restrictedPages": []
}
```

### 11.2 多个不连续目录组和分级受限页

```json
{
  "document": "./documents/archive.pdf",
  "title": "内部档案",
  "initialPage": 1,
  "pageNumberStart": -2,
  "tableOfContentsGroups": [
    {
      "name": "第一卷目录",
      "pages": [8, 9]
    },
    {
      "name": "管理工具目录",
      "pages": [105, 106, 110]
    },
    {
      "name": "附录索引",
      "page": 220
    }
  ],
  "outlineInitiallyOpen": false,
  "enable3D": true,
  "restrictionDefaults": {
    "title": "禁止访问",
    "message": "请联系档案管理员申请权限。",
    "code": "ACCESS DENIED",
    "accent": "#ff3156",
    "warning": "#ffe04d"
  },
  "restrictedPages": [
    18,
    {
      "pages": [42, 47, 51],
      "code": "LEVEL 2 REQUIRED"
    },
    {
      "from": 120,
      "to": 140,
      "title": "管理层专用",
      "message": "当前账号不具备管理层权限。",
      "code": "LEVEL 4 REQUIRED",
      "accent": "#a65cff"
    }
  ]
}
```

## 12. 修改后的检查清单

1. 用下列命令确认 JSON 可解析：

   ```powershell
   node -e "JSON.parse(require('node:fs').readFileSync('reader-config.json','utf8')); console.log('JSON OK')"
   ```

2. 在仓库根目录运行 `npm run check`。
3. 关闭并重新打开桌面手册窗口；替换源 PDF 时重启根服务。
4. 分别用总经理和特工确认目录名称、页数、显示页码和目标页。
5. 使用无标签与单标签特工检查普通页、GM 专用页和高墙区域。
6. 确认一个内部链接、一个外部链接和一个 PDF 书签正常工作。

如果新增或改变任何配置字段，应同步修改 `normalizeConfig()`、本文件、`AGENTS.md` 的约束摘要和浏览器回归测试。
