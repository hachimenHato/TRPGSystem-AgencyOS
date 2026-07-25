# 三角机构·职能手册

AgencyOS 的 DearFlip/PDF.js 拟真规则书应用。它由根服务挂载在 `/manual/`，没有独立服务器。

## 运行

将授权源文件配置为：

```text
pdfbook/TriangleAgency.pdf
```

然后在仓库根目录执行：

```bash
npm run verify
npm start
```

登录 AgencyOS 后从桌面打开“三角机构·职能手册”，或访问 <http://localhost:3000/manual/>。不能使用 `file://`，也不能直接访问源 PDF。

## 权限

- 总经理通过 `/api/manual/document` 获取完整源文档。
- 特工获取按绑定角色轨道标签和额外标签生成的个性化文档。
- GM 专用物理页 140-201 不会发送给特工。
- 高墙内容从物理页 202 开始按 `reader-config.json` 的矩形区域授权。
- 配置、元数据、页面图像和源 PDF 都不在公开静态目录中。

## 当前资料

- 源文档：308 个物理页。
- 显示偏移：`pageNumberStart = -3`，即显示页 = 物理页 - 4。
- PDF 书签默认隐藏。
- 链接与书签来自 `manual-metadata.json`。
- 轨道/高墙区域和全部可配置标签来自 `reader-config.json > manualAccess`。
- 同一标签可以有多个区域记录。

## 文档

- [AI 维护约束](AGENTS.md)
- [集成架构与排错](docs/DEVELOPMENT_AND_INTEGRATION.md)
- [阅读器配置](docs/CONFIGURATION.md)
- [手册访问配置](MANUAL_ACCESS_CONFIG.md)
- [高墙区域配置](HIGH-WALL-ACCESS.md)
- [根系统参考](../docs/SYSTEM_REFERENCE.md)

DearFlip 分发包和规则书资料均不进入 Git。部署者必须从合法来源取得 DearFlip，并遵守其[上游许可证](https://github.com/dearhive/dearflip-js-flipbook/blob/master/LICENSE)；同时独立确认源规则书、书签、页图和裁切内容的使用与分发权。完整发布边界见[第三方清单](../THIRD_PARTY_NOTICES.md)。
