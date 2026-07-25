# 手册访问配置

访问规则位于 `reader-config.json > manualAccess`，由 AgencyOS 根服务读取。它不会原样发送给玩家。

## 页码边界

当前 `pageNumberStart = -3`：

```text
显示页 = 物理页 - 4
物理页 = 显示页 + 4
```

因此当前配置：

- `gmOnlyDisplayPages: { "from": 136, "to": 197 }` 对应物理页 140-201，仅总经理可见。
- `highWallDisplayPageStart: 198` 对应物理页 202，从这里开始按标签授权。
- `physicalPageCount: 308` 是源 PDF 实际页数。

边界字段使用显示页；`highWallSections[].physicalPage` 使用物理页。不要对区域页码重复加偏移。

## 轨道标签

`trackTagSlots` 把三条轨道从 0 开始的格子索引映射到高墙标签。例如：

```json
"职能": { "2": "A3" }
```

表示职能轨道第三格被标记后解锁 `A3`。根服务会把轨道标签与特工 `unlockedHighWallTags` 中的额外/问答解锁标签合并、校验和去重。

## 页面区域

```json
{
  "tag": "E2",
  "physicalPage": 220,
  "region": { "x": 0, "y": 0, "width": 1, "height": 0.55 }
}
```

- 坐标为 0..1，原点在页面左上角。
- 一个标签可有多条区域记录。
- `highWallTagCatalog[].sectionCount` 必须与该标签区域数一致。
- 每个区域页都要存在 `page-images/page-NNN.jpg`。
- 玩家 PDF 只组合已授权矩形，未授权内容不会发送到浏览器。

修改后在仓库根目录运行 `npm run check`，再用无标签、单标签和多标签特工做视觉验证。生成与人工修正流程见 [开发集成文档](docs/DEVELOPMENT_AND_INTEGRATION.md)。
