# 管理后台

管理后台是 AgencyOS 的 GM 专用原生前端，由根服务挂载在 `/gm-editor/`。它没有独立 Node 服务、端口、登录、数据库连接或 JSON 运行时存储。

## 功能

- 机构状态、分部名、机构动态和总经理资料。
- 当前任务、任务参数、任务报告和任务笔记。
- 特工生命周期、完整角色卡、额外手册权限、异常问答和删除。
- 用户账号增删改查与特工绑定。
- 邮件创建、查看、编辑和删除。
- Career 审批的可视化字段差异、批准和拒绝。
- 从目录为特工分配申领物；目录本身在桌面“申领物库”维护。

## 文件

| 文件 | 职责 |
| --- | --- |
| `public/index.html` | 管理后台结构与弹窗 |
| `public/app.js` | 数据加载、表单序列化、审批和保存 |
| `public/styles.css` | 基础管理后台样式 |
| `public/ui-polish.css` | 与全局系统一致的最终控件/弹窗覆盖 |
| `public/missions.html` | “个人日程表”任务笔记页面 |

不要在本目录增加后端。所有读写通过根服务的已鉴权 API 进入 MySQL；权限必须同时在服务端校验。

## 数据一致性

- 特工更新必须维护 `app_documents.statuses` 和 `agency_agents` 镜像。
- 影响 Career 草稿的实际数据写入还要避免草稿恢复旧值。
- 成功保存后服务端发送窄化的 `agencyData:changed`，打开的工作台/Career 只刷新受影响资源。
- 关闭并重新打开管理后台窗口会重新加载页面和数据。

## 验证

在根目录运行：

```bash
npm run check
npm run verify
```

然后按 [测试矩阵](../docs/TESTING.md) 使用 GM 与特工分别验证页面权限、保存、审批、确认删除、实时刷新和窗口重新打开。

进一步阅读：

- [系统参考](../docs/SYSTEM_REFERENCE.md)
- [数据模型](../docs/DATA_MODEL.md)
- [界面规范](../docs/UI_SYSTEM.md)
- [根维护约束](../AGENTS.md)
