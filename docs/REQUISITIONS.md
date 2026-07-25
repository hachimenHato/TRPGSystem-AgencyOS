# 申领物库

## 定位

“申领物库”是 AgencyOS 的独立桌面应用，统一承担：

- 全体登录用户浏览机构申领物目录。
- 展示物品图片、来源归属、花费、分类、效果说明、申领条件和机构备注。
- 特工查看当前嘉奖、库存和自己的申领流水，并花费嘉奖立即购买。
- 总经理创建、修改、下架、排序、上传图片和删除目录项，并查看全机构流水。

前端位于 `requisitions/`，受保护路由为 `/requisitions/`。服务与仓储位于 `lib/requisitions/`，复用根用户会话、Socket.IO 和 MySQL Pool。

## 权限

| 操作 | 特工 | 总经理 |
| --- | --- | --- |
| 浏览目录与详情 | 仅上架条目 | 是 |
| 读取图片 | 已登录；下架图片仍供既有库存展示 | 是 |
| 查看流水 | 仅本人 | 全机构 |
| 花费嘉奖购买 | 绑定可用特工后 | 否 |
| 新建、编辑、下架、排序 | 否 | 是 |
| 上传或移除图片 | 否 | 是 |
| 删除目录项 | 否 | 是 |

前端隐藏只负责界面表达。所有管理操作均通过 `requireGm` 再次校验，购买接口也会重新读取数据库中的用户角色与特工绑定。

## 目录字段

`agency_items` 保存目录权威数据：

- `name`：公开名称。
- `source_attribution`：必填来源归属，也是目录检索分类。
- `price`：每次申领花费的嘉奖点数，最小为 0。
- `description`：公开效果和功能说明。
- `category`：目录筛选分类。
- `claim_condition_type`：结构化申领条件，取值为 `unrestricted`、`rank` 或 `controlled`。
- `required_rank`：选择 `rank` 时的最低职位序列，使用服务端固定顺序。
- `claim_conditions`：由结构化字段生成的兼容展示文字，不能作为权限表达式解析。
- `notes`：面向特工展示的机构备注。
- `is_available`：是否上架。下架条目仅总经理可在申领物库目录与目录详情中查看。
- `image_*`：规范化 WebP 图片、尺寸、大小、摘要和缓存时间。
- `sort_order`：同状态目录排序。

服务端购买时执行结构化条件：`unrestricted` 无额外限制；`rank` 要求绑定特工达到 `requisition-model.js` 中的最低职位；`controlled` 永远不能由特工购买。浏览器显示与按钮禁用只是反馈，不能替代服务端授权。

下架不回收已购买物品。既有库存和购买流水依靠购买时快照继续显示图片引用、来源、花费、说明、条件与备注；目录后续修改或删除不会重写它们。

## 图片

总经理可上传 JPEG、PNG、WebP 或 GIF，输入上限为 8 MB。服务端使用 Sharp 校正方向、限制最长边 1600 像素并转为 WebP；浏览器声明的 MIME 不能替代实际解码验证。

图片替代文字 `image_alt` 供屏幕阅读器朗读，并在图片加载失败时作为替代内容；它不是物品说明，也不会在图片正常显示时作为正文出现。

图片二进制存在 MySQL，不在 `assets` 或可公开目录。规则书内置插图首次迁移时从受控种子写入对应目录项，后续总经理上传的自定义图片不会被种子迁移覆盖。下架只影响申领物库浏览，不撤销既有库存，因此图片接口保持登录鉴权但不按上架状态阻断。读取必须经过：

```text
GET /api/requisitions/items/:id/image
```

响应使用私有缓存和 SHA-256 ETag。未登录请求返回 401，不能通过静态 URL 绕过。

## 购买事务

购买入口：

```text
POST /api/requisitions/items/:id/purchase
Content-Type: application/json

{ "requestToken": "purchase:<UUID>" }
```

`requestToken` 在 `agency_item_purchases` 中唯一，用于处理双击、超时重试或网络重放。同一用户重复提交同一标识时返回原流水，不再次扣点。

服务端在一个 MySQL 事务中：

1. 锁定并重新校验 `users` 账号与绑定。
2. 检查是否已有相同幂等标识。
3. 锁定 `agency_agents` 镜像与目录项。
4. 锁定 `app_documents.statuses` 权威文档。
5. 校验生命周期、上架状态、结构化申领条件、最低职位和实际嘉奖余额。
6. 写入带用户、特工、物品和余额快照的购买流水。
7. 扣除实际特工 `嘉奖`，向 `申领物` 数组追加目录快照。
8. 同步更新 `statuses` 和 `agency_agents`。
9. 如果存在职业生涯待审批稿，将新物品合并进草稿并同步嘉奖余额。
10. 提交后广播 `statuses` 变化与申领事件。

购买是明确的即时实际数据操作，不创建审批稿。合并已有草稿是为了防止日后审批用旧库存或旧嘉奖覆盖已完成购买。

## 库存与流水

特工实际持有物仍位于完整特工 payload 的 `申领物` 数组。新购买项追加以下兼容对象：

```json
{
  "catalogItemId": "item-example",
  "purchaseId": "42",
  "name": "申领物名称",
  "price": 3,
  "description": "购买时说明快照",
  "category": "常规装备",
  "sourceAttribution": "核心规则书",
  "claimConditionType": "rank",
  "requiredRank": "专员",
  "claimConditions": "需求职位序列：专员",
  "notes": "购买时备注快照",
  "imageUrl": "/api/requisitions/items/item-example/image",
  "imageAlt": "申领物名称的规则书插图",
  "acquiredAt": "ISO-8601"
}
```

旧库存只有 `name` 和 `description` 时仍可显示。目录项后续改名、改价或删除不会改写既有库存和 `agency_item_purchases` 快照。

## API

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/requisitions/bootstrap` | 登录 | 当前身份、绑定特工、余额、库存、权限和首屏流水 |
| GET | `/api/requisitions/catalog` | 登录 | 检索、分类、来源、总经理状态筛选和分页；玩家只收到上架条目 |
| GET | `/api/requisitions/items/:id` | 登录 | 单条目录详情；玩家不能读取下架条目 |
| GET | `/api/requisitions/items/:id/image` | 登录 | 私有图片；下架后仍供既有库存显示 |
| GET | `/api/requisitions/purchases` | 登录 | 玩家本人或总经理全机构分页流水 |
| POST | `/api/requisitions/items` | 总经理 | 新建目录项 |
| PATCH | `/api/requisitions/items/:id` | 总经理 | 修改目录项 |
| DELETE | `/api/requisitions/items/:id` | 总经理 | 删除目录项，保留流水快照 |
| PUT | `/api/requisitions/items/:id/image` | 总经理 | 上传或替换图片 |
| DELETE | `/api/requisitions/items/:id/image` | 总经理 | 移除图片 |
| POST | `/api/requisitions/items/:id/purchase` | 特工 | 幂等购买 |

## 实时刷新

- 目录改动广播 `requisition:catalogChanged` 和 `agencyData:changed(items)`。
- 成功购买广播最小化的 `requisition:purchased` 事件和 `agencyData:changed(statuses)`。
- 申领物库据此刷新目录、账户和流水；工作台通过既有 statuses 刷新链显示新的嘉奖与库存。
- 关闭并重新打开桌面窗口时，iframe 重新载入并读取当前数据。

## 维护检查

涉及字段、权限、路由或购买语义的改动，需要同步更新：

- `docs/DATA_MODEL.md`
- `docs/ARCHITECTURE.md`
- 根 `AGENTS.md` 与 `lib/requisitions/AGENTS.md`
- `scripts/project-check.cjs`

端到端测试产生的目录项、图片、流水和库存必须全部清理，恢复测试前的 statuses、镜像与草稿。
