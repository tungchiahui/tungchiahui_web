# ADR 0038 — 完整健康 JSON 与每日加密副本

- 状态：Accepted
- 日期：2026-12-04
- 补充 ADR 0026、0031 和 0035。

健康中心通过现有站主会话从独立 control-api 下载 V2 JSON。导出读取 PostgreSQL 的同一个只读
Repeatable Read 快照，覆盖既有的身体测量、同步状态、原始逐条心率、运动、步数、能量、
睡眠分期、实际餐次和固定餐变更历史，并附上当前的目标、饮食计划、参考配置和计算结果。
导出不受界面 90 天查询窗口限制。原有 V1 身体测量导出和带预览导入继续受支持。

每天 03:05 的既有 daily-protection Operation 在资产同步后、发布每日 Manifest 前执行健康
备份。Deploy-agent 通过现有 pgBackRest PostgreSQL socket 连接，同样在使用
`site_control_api` 行级访问策略的只读事务中导出。进程内直接向 age 传入 JSON，复用
恢复备份的 age recipient。明文不写工作
目录，也不进入日志、Operation 或对象存储。私有参考档案是 control-api 专属的主机配置，
随站主手动导出提供，其备份由现有主机配置流程负责。

AList 主副本位于 `backups/health/health-YYYY-MM-DD.json.age`。写入后完整读回并核对
SHA-256，再将同一密文镜像至 R2 并校验。中断重试复用同日已验证的 AList 密文，双端成功
后才记录健康组件和每日 Manifest。健康备份失败不改变已完成数据库备份的有效性。
历史每日 Manifest 和 SQLite Operation 可继续读取。

恢复演练用非生产副本从两端取回、校验和解密 V2，并验证代表性测量以及目标。生产数据库
恢复继续走 pgBackRest/PITR；V2 JSON 可供离线检查和数据迁移。应用回退不需要迁移数据库
或删除已保存密文。
