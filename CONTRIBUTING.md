# Contributing

感谢你愿意改进 AgencyOS。提交代码、文档或问题前，请先确认内容可以公开分发。

## 开发环境

```bash
npm ci
npm --prefix triangle_soft ci
npx --yes pnpm@11.7.0 --dir action-board install --frozen-lockfile
npm run verify
```

从 `.env.example` 创建本地 `.env`，并连接一个只用于开发的 MySQL 数据库。不要使用真实部署数据库进行测试。

## 提交原则

- 保持根 Node.js 服务作为唯一认证、API、Socket.IO 和数据库入口。
- 所有运行数据写入 MySQL，不要恢复 JSON 运行时存储。
- 前端隐藏不是权限控制；总经理操作必须由服务端再次鉴权。
- 保持工作台、管理后台和职业生涯使用同一份正式特工数据。
- 遵循现有 Windows 98、机构终端和硬边控件视觉规范。
- 不提交构建产物、运行数据、密码、密钥、PDF、规则书页面或上传文件。
- 不提交来源不明、没有再分发许可或仅限个人使用的素材。

具体架构和数据约束见：

- [系统架构](docs/ARCHITECTURE.md)
- [数据模型](docs/DATA_MODEL.md)
- [开发指南](docs/DEVELOPMENT.md)
- [测试指南](docs/TESTING.md)
- [界面规范](docs/UI_SYSTEM.md)
- [AI 维护指南](AGENTS.md)

## 验证

提交前至少运行：

```bash
npm run verify
```

涉及登录、实时同步、权限或数据库结构时，还应启动本地服务并运行：

```bash
npm run check:live
```

界面改动需要同时检查常见桌面和移动视口，以及总经理与特工两种角色。

## 问题与安全报告

普通缺陷和功能建议可以使用 GitHub Issues。请提供复现步骤、预期结果、实际结果和浏览器环境。

不要在公开 Issue 中附上：

- 登录凭据或 `.env`；
- 数据库导出；
- 私聊、任务或用户数据；
- 规则书页面和受限制文本；
- 可直接利用的安全漏洞细节。

安全问题请按照 [SECURITY.md](SECURITY.md) 使用 GitHub 私密漏洞报告。

## 许可证

提交代码即表示你有权提供该内容，并同意其在项目适用范围内按 GNU AGPL-3.0-only 分发。第三方内容仍需保留其原许可证和来源声明。
