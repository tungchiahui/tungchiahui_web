# ADR 0039 — 暂停生产 R2 备份

- Status: Accepted
- Date: 2026-12-13
- Authorization: Owner 批准暂停新增 R2 备份，并由 AList 的验证结果决定备份是否可用。
- Partially supersedes: ADR 0018、0019、0025、0026、0038 中的双副本和镜像执行要求，仅适用于暂停期间。

## 决策

- 通过生产部署根目录的 `BACKUP_REPLICA_POLICY=primary-only` 暂停 R2；省略配置或设为 `dual`
  时沿用双副本策略。单一配置同时进入 deploy-agent、一次性 release job 和 observability-agent。
- 保留本地加密 pgBackRest、WAL、AList 完整清单与逐对象读回校验。新备份在这些检查通过后
  标记有效，Off-site 状态保留为 `pending`。已有失败记录保留原状态。
- 高风险迁移门禁继续要求在原有效期内存在有效备份。暂停期间只要求 AList 可验证；数据库
  维护和恢复仍使用原有 Engine 验证备份身份与实际字节。
- 每日任务继续生成 PostgreSQL、Control-state 和健康 JSON 的 AList 备份和经读回验证的每日清单。
  AList 资产到 R2 的镜像记为暂停，手动 Off-site Retry 与资产镜像同样停止。暂停两端远程
  Backup Generation 清理，保留历史对象和审计。
- 暂停期间正常恢复只读 AList。既有 R2 配置及历史制品保留，以便恢复双副本后按原流程使用。

## 风险与验收

暂停期间，新备份只有 AList 作为远端恢复源。AList 和生产主机同时不可用时，只能使用既有
历史副本；现行每日调度不能保证这类事故的异地 RPO。

在隔离环境让 R2 Endpoint 不可达，执行备份、每日任务和从 AList 恢复的演练。验证
Primary-only 模式接受新鲜的 AList-only 证据，过期、无效和 AList 校验失败的证据仍被拒绝。
切回双副本后须重新获得新鲜双副本证据，只有 AList 的备份不满足该门禁。

发布支持该配置的镜像后，使用现有主机配置收敛入口激活策略。通过一次新的受审计备份确认
AList 为 fresh、Off-site 为 pending、备份有效，并确认下一次调度仍启用。完整回滚到不支持
该配置的 Recovery 镜像会恢复原先的双副本行为，运维人员须在回滚记录中注明。
