# 高墙文件权限配置

`reader-config.json` 的 `manualAccess.highWallSections` 是服务器裁切手册内容时使用的唯一页面区域映射。每条记录包含：

- `tag`：高墙标签，例如 `T3`、`U2`。
- `physicalPage`：PDF 的物理页码，不是印刷页码。
- `region`：页面上的归一化矩形，`x`、`y`、`width`、`height` 的取值范围均为 `0` 到 `1`。

同一标签可以配置多条记录，以覆盖跨页内容。总经理在管理后台为特工添加的额外权限保存在特工卡字段 `unlockedHighWallTags`，并与轨道自动解锁权限合并。

当前配置从源 PDF 识别出 206 个标签，范围为 A1-A12、B1-B11、C1-C10、D1-D8、E1-E3、F1-F11、G1-G9、H1-H5、I1-I10、J1-J4、K1-K2、L1-L11、M1-M12、N1-N3、O1-O8、P1-P14、Q1-Q3、R1-R15、S1-S19、T1-T8、U1-U4、V1-V2、W1-W11、X1-X3、Y1-Y5、Z1-Z3。

源 PDF 更新后，可以重新生成映射：

```powershell
python scripts/build-manual-high-wall-sections.py
```

脚本只重建 `highWallSections` 和 `highWallTagCatalog`。需要人工修正某一页时，直接修改对应 `highWallSections` 记录即可；在再次运行生成脚本前，请保留这些人工调整。
