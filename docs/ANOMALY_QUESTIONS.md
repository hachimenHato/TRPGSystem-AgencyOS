# 异常能力问答

## 定位

“为人所知问答”把规则书异常能力旁的一个问题、两个答案及其高墙标记接入管理后台和桌面：

- 模板：`lib/anomaly-questions/question-templates.js`，首次启动写入 MySQL，运行时以数据库为权威。
- 仓储：`lib/anomaly-questions/mysql-anomaly-question-repository.js`。
- REST/Socket：`lib/anomaly-questions/agency-anomaly-question-service.js`。
- 总经理发起界面：`gm-editor/public/`。
- 全局必答与解锁提示：`assets/js/desktop-anomaly-questions.js`、`assets/css/system-ui-polish.css`。

模板来自用户提供的仅特工手册 PDF 物理页 65、67、69、71、73、75、77、79、81，共九类异常、二十七项能力。系统能力的旧译名通过 `ability_aliases` 匹配。

## 发起与收件人

1. 总经理在目标特工某项异常能力的“为人所知”行点击“问答发起”。
2. 服务端按目标异常类型和能力索引返回模板；问题、答案和两个高墙标记均可在发送前修改。
3. 发起时冻结当前 `users` 名单，排除所有绑定目标特工的用户，保留总经理及其他用户。
4. 每个目标特工/能力同时只允许一项开放问答。
5. 在线收件人通过用户专属 Socket 房间立即收到；离线收件人登录后由 `/api/anomaly-questions/pending` 补取。
6. 应答弹窗没有关闭按钮，不响应外部点击或 Esc；选择 A/B 并由服务端接受后才关闭。
7. 应答弹窗的目标框只显示“你认为{特工名字}对于下面的问题会怎么选？”，不展示异常名称、能力名称或发起者。

收件人只得到问题和两个答案，发起与结算广播均不返回 `tag_a`、`tag_b`。模板标记和发起时快照仅总经理接口及最终获权账号的解锁通知可见。

## 结算

- 每个收件人只能提交一次。
- 全部冻结收件人答复后结算；普通多数直接胜出。
- 总票数相同时，重新统计所有非 `gm` 票并排除总经理答案。
- 排除总经理后仍相等时，批次记为 `tied`，不推进任何轨道；不可让已完成批次永久保持开放。
- 胜出选项把目标能力 `wellKnown.a` 或 `wellKnown.b` 增加一格，上限为 3。
- 实际特工 payload、`agency_agents` 镜像和已有 `agent_change_requests` 草稿在同一事务同步，防止后续审批恢复旧进度。
- 达到第 3 格且标记尚未存在时，把对应标记加入 `unlockedHighWallTags`，并为当前绑定用户创建持久化解锁通知。
- 解锁后广播 `agencyData:changed(statuses)`，工作台、管理后台、职业生涯和手册下次读取同一实际数据。

## 表

- `anomaly_question_templates`：规则书模板与别名。
- `anomaly_question_polls`：发起内容快照、目标、票数与结算审计。
- `anomaly_question_recipients`：冻结收件人、角色快照与唯一答案。
- `anomaly_unlock_notices`：绑定用户未确认的手册解锁提示。

所有主键为稳定 ASCII ID 或自增整数，所有表和字段带中文备注。

## API

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/anomaly-questions/template` | 总经理 | 按 `agentId`、`abilityIndex` 读取匹配模板与开放状态 |
| POST | `/api/anomaly-questions/polls` | 总经理 | 冻结收件人并发起问答 |
| GET | `/api/anomaly-questions/pending` | 登录 | 当前用户待答问答和未确认解锁通知 |
| POST | `/api/anomaly-questions/polls/:id/respond` | 收件人 | 提交唯一答案并在全员完成时结算 |
| POST | `/api/anomaly-questions/unlock-notices/:id/acknowledge` | 通知所属用户 | 确认解锁提示 |

Socket 事件为 `anomalyQuestion:opened`、`anomalyQuestion:resolved`、`anomalyQuestion:unlocked`，只向对应用户房间发送。

## 回归

至少验证：模板别名、GM-only 发起、目标绑定用户排除、在线与离线补取、不可关闭弹窗、重复答案幂等、多数票、去除 GM 的平票、最终平票、每次只增一格、第三格解锁、通知确认、实际/镜像/草稿同步，以及目标特工无绑定用户的情况。测试后删除问答批次、通知并恢复特工 payload。
