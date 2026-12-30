# 备份与恢复

## 目标

数据丢失和无法恢复的损坏不可接受。

## PostgreSQL 备份

数据库镜像修补、跨镜像恢复矩阵及分步维护授权见
[PostgreSQL 镜像安全维护](postgres-image-maintenance.md)。

基线：

- pgBackRest
- 按配置执行 Full/Differential/Incremental Policy
- WAL Archival
- PITR Capability
- Retention Policy
- Integrity Verification

## Phase 13 Repository 决策

采用以下已实现 Flow：

```text
PostgreSQL
    |
 pgBackRest 2.59.1 encrypted local repository
    |
SHA-256 manifest + full read-back verification
    |
    \-> primary BACKUP_S3_* target (Production: AList)
              |
              \-> off-site BACKUP_OFFSITE_S3_* mirror (Production: Cloudflare R2)
```

Phase 11 的真实 AList 证据验证了 PUT/GET/HEAD/List/Overwrite/Metadata 等应用对象语义，但也记录了 ETag 缺失和 Cache-Control 规范化；这些证据不足以证明 pgBackRest 直接 Repository 所需的全部一致性语义。因此 Recovery Flow 使用 Local Repository + Verified Sync，不把任意 S3 Provider 当作 pgBackRest 原生 Repository。每个同步 Generation 包含完整 Repository、文件/符号链接类型、逐对象 SHA-256 和 Manifest SHA-256；Local 先以最多 8 路有界并发写入并完整读回 AList，只有 Primary Fresh 后才从 AList 读取同一 Generation 镜像到 R2 并再次完整验证。只有本地 pgBackRest/WAL 检查与 AList Primary、R2 Off-site 完整读回校验都通过，Backup 才标记为有效。

ADR 0018 定义两套远程存储连接：`ASSET_S3_*`/AList Primary `BACKUP_S3_*` 在 Production 指向同一 AList Bucket/Pair，Recovery Engine 只写固定 `backups/`；`BACKUP_OFFSITE_S3_*` 指向独立 R2。ADR 0019 进一步规定 Primary-first 顺序、每日调度和 Off-site-only Retry。Parser 拒绝 AList/R2 Credential 复用和 Production HTTP Endpoint。Local Repository 不是唯一恢复副本；Restore 优先从完整读回验证的 AList Generation 重建，失败时回退同一 R2 Generation。Adapter、CLI 与 Domain Type 不绑定 Provider。

AList v3 的 `ListObjectsV2` 可能为当前查询目录返回同名的虚拟目录标记。逐目录列举只跳过精确等于查询 Prefix、没有对象时间或 ETag 的零字节条目，并要求 `HeadObject` 确认该对象不存在。Replica Verification 仍兼容旧清单中精确等于 `.../repository/` 的外层 Prefix Marker，并要求远端 Key Set 与 Manifest 文件集合精确相等、逐对象读回 SHA-256 一致。实际存在的嵌套标记、未知对象、缺失对象或内容差异均会使核验失败。

对象清单使用 `ListObjectsV2` 的分隔符逐目录分页，并限制并发。AList 在递归请求中会先遍历整个子树再分页，较大的备份目录可能在返回第一页前触发网关超时。逐目录请求仍收集完整 Key Set；分页停滞直接使任务失败，避免使用不完整的核验或清理清单。

Retention 基线由 `ops/production/pgbackrest.conf` 固定：保留 2 个 Full、Differential Retention Count 4，以及对应 2 个 Full 范围内的 WAL。pgBackRest 在每次成功 Backup 后自动执行 Expire；没有独立的每日本地清理 Timer。Production Timer 安装后仍默认关闭，Owner 明确启用才会每天 03:05 Asia/Hong_Kong 创建幂等 Operation：周日 Full、其余日期 Differential。每次 Backup 后执行 pgBackRest `check` + `verify`，再按 AList Primary -> R2 Mirror 顺序验证副本。

## 统一每日 Protection（ADR 0026）

原 `tungchiahui-backup.timer`/service 保留名称和 03:05 调度。新调度只创建一个 host-local SQLite
`daily-protection` Operation，同日稳定 Key 为 `scheduled-daily-protection:production:YYYY-MM-DD`。
已有旧 Key 的当天 Operation 会阻止升级补跑；Persistent 补跑使用实际执行的 Hong Kong 日期。
安装/启用的现有授权边界不变；不会建立第二个 Timer。

Deploy-agent 顺序执行 Database → Control-state → Assets → Health JSON → Daily Manifest。数据库继续
pgBackRest/check/verify 和 AList/R2 逐对象完整验证。Control-state 继续 age Snapshot 双副本。
Assets 直接调用现有 Mirror Service，保留 R2-only 对象，无 DELETE；日常运行复用已验证 Manifest
与 Listing Metadata，只对新增/变化/缺失对象读取 Body，并在组件内定期写入可续传进度。健康数据导出使用
[ADR 0038](../decisions/0038-health-json-export-and-daily-backup.md)，age 密文写入两端
`backups/health/health-YYYY-MM-DD.json.age`。每日 Manifest 记录该对象的 Key 和完整 SHA-256。
最终 Manifest 写入两端
`backups/daily-manifests/<date>.json` 并 GET 校验 SHA-256；当前不自动清理这些小文件。

失败 Operation 的 `result` 保留已完成组件，`phase`/`failedComponent` 指明故障。Assets、Health JSON 或 Manifest
失败不会让已 verified 的数据库变成 invalid。再次调用同一天 Scheduler 会重新排队原失败
Operation；进程中断的 needs-attention 每日任务由 Agent 对同一 Operation 恢复。完成组件复用，
缺失组件重试；已完成的数据库不再执行 pgBackRest。Primary fresh 而 Offsite failed 时走现有
Offsite Retry；Primary 失败或写记录前中断，则从本地当天完成的 Label 重新验证/复制。

每日 Protection 不得无限期阻塞发布。Deploy-agent 优先领取 Deploy/Rollback；存在待执行部署时
不会开始新的 Recovery。运行中的 Protection 在每个组件边界和 Asset 进度检查点检查待执行部署，
命中后把同一 Operation 以 `resume-queued` 放回队列并保留 `result`，由下一次领取续跑；它不写
`failedComponent`。`release-pull` 只把真正冲突的 Operation 视为创建阻塞，因此即使当天的
Protection 仍在队列中，也能创建 Deploy Operation。Asset Deadline 到期会以可恢复失败结束并保留
`asset-backups/progress.json`，下一次同日恢复从进度继续。

恢复仍是 AList 优先、R2 fallback、pgBackRest/PITR；Tech V3 随数据库恢复，不增加专用 Handler。
Drill 验证层级、UUID 完整性、代表性 Task 标题/进度/备注/revision，以及两端健康 JSON 的解密与结构。数据库恢复后先保持 Owner
登录关闭并 rotate verifier，再启用登录。独立手动 Asset Backup/Database Backup 命令仍可用于
诊断和明确重试，不构成另一个定时调度入口。

## 手动 Backup Command

### 暂停 R2 时的生产备份

ADR 0039 支持在生产 `/etc/tungchiahui/.env` 设置 `BACKUP_REPLICA_POLICY=primary-only`。
发布支持该策略的镜像，并沿用生产 Host Reconcile 使 deploy-agent、Release Job 和
observability-agent 读取同一策略。备份结果必须记录 AList `fresh`、Off-site `pending`
和 `valid=true`，并保留 WAL 证据。每日任务继续验证 AList 中的 PostgreSQL、
Control-state、健康导出和清单，资产镜像阶段记录 `paused`。

暂停期间保留所有历史 R2 对象和原凭据，远程 Backup Generation 清理也暂停。
恢复双副本策略时设置 `BACKUP_REPLICA_POLICY=dual`，收敛服务并验证一份新鲜双副本。

### 执行命令

```bash
./site backup --environment production --type full --reason "scheduled full backup"
./site backup retry-offsite <backup-id> --environment production --reason "retry verified AList generation"
./site backup status
```

该命令必须：

- 识别 Production DB
- 安全运行/触发 Backup
- 验证完成状态
- 验证 WAL Archive Health
- 记录 Backup Metadata
- 报告 Replica Status

若 AList 已 Fresh 而 R2 失败，`retry-offsite` 会重新完整验证已记录的 AList Manifest/对象并只重试
R2；它不创建新的 pgBackRest Backup，也不更新原 Backup 的数据完成时间。AList 失败时 R2 不会被
写入。每端结构化结果分别报告 Transfer、Verification 和 Total Seconds。

本地 pgBackRest Expire 不会删除 AList/R2 的 Immutable Generation。ADR 0025 在 Owner 明确批准后
增加独立的审计清理：只处理 `backups/database-backups/<generation>/`，保留 90 天且至少保留最新
4 条双副本已验证 Full Chain。普通 Asset、`asset-backups/`、Control-state Artifact 和未知 R2-only
对象不属于该删除路径。存在其他未完成 Restore/Recovery，或已验证 Full Chain 少于 4 条时，远端
删除 Fail Closed。

人工入口默认只产生精确对象和 Docker Image 清单：

```text
./site cleanup retention
./site cleanup retention --execute --confirm RETENTION-CLEANUP-PRODUCTION --reason "..."
```

Plan 固定 Evaluation Time，并以 SHA-256 绑定完整清单；Execute 会重新读取 AList、R2、Docker 与
Control-state，Digest 不一致即拒绝。两端 Generation 为空后只把 SQLite Recovery Record 标记为
Retired，保留原始测量与 Audit。每周日 06:30 Asia/Hong_Kong Timer 在 Full Backup Window 之后通过
同一 SQLite/Deploy-agent Engine 依次 Plan/Execute，不在 Backup 成功路径内传播删除。
同一周的重跑复用原 Plan 和评估时间。清理失败会保留 Operation 结果并退出，供操作员核对后重试。

`backup status` 从 host-local Control-state SQLite 读取 Backup ID/Type、WAL Max、Measured Bytes/Seconds、Manifest Hash 和两端 Replica Freshness，因此 Production PostgreSQL Down 时仍可查询。

## Restore

```bash
./site restore <backup-id> --environment production --confirm RESTORE-PRODUCTION --reason "approved recovery"
./site restore <ISO-8601-time> --environment production --confirm RESTORE-PRODUCTION --reason "approved PITR"
```

没有 CLI 中明确的 Environment/Confirmation Policy 时，绝不能对 Production 执行 Destructive Restore。

Restore Control Path 不得依赖健康的待恢复 Production PostgreSQL：

```text
./site restore
      |
      v
independent control-api
      |
      v
host-local control-state SQLite
      |
      v
deploy-agent -> pgBackRest restore/PITR
```

`control-api` 与 `deploy-agent` 的基础启动、Authentication/Authorization、Recovery Operation 创建/查询、Lock/Lease 和 Audit State 必须在 PostgreSQL 不可用时继续工作。Restore 完成并验证后，Application-level Job 才重新回到 PostgreSQL-backed System。

如果正常公网 Control Path 也不可用，授权 Operator 使用显式 Break-glass Mode，通过稳定 Inventory/SSH Host Alias 调用同一个 Recovery Engine 与 SQLite State。不得维护第二套 Restore Script，也不得用 Public Numeric IP 作为 Durable Target Identity。

```bash
./site restore <backup-id-or-ISO-time> \
  --environment production \
  --confirm RESTORE-PRODUCTION \
  --reason "control-api unavailable" \
  --break-glass \
  --inventory-host Debian
```

Break-glass 只在正常 Control API 不可用时使用。它通过稳定 SSH Alias 调用 `deploy-agent` 镜像中的授权入口，向同一个 SQLite Operation/Audit 写入请求；后续仍由同一个 Agent、Lease/Fencing 与 Recovery Engine 执行，不提供任意 Host Shell 或第二套 Restore 实现。

## 数据库镜像维护中的恢复交接

ADR 0033 的镜像维护在回退验证失败后保持维护态与排他窗口。Owner 单独批准精确 Backup/PITR
恢复点及写入影响后，既有 Restore 命令增加 `--maintenance-operation <held-operation-id>`。
Control API 在同一 SQLite Transaction 中审计交接，并由同一 deploy-agent/Recovery Engine
执行 Restore。原维护 Target、Result 和失败证据保留；业务入口继续关闭。

恢复完成后按本文件轮换 Session Verifier，核对业务摘要/测量/备注/计划与幂等重放，生成新鲜
Full Backup 和隔离恢复证据，再由新的已授权预检/维护完成运行状态恢复。详细命令、状态与
独立生产授权清单见 [数据库镜像维护方案](postgres-image-maintenance.md)。

## Control-state Backup/Recovery

Control-state SQLite 不是业务 Database，但它保存 Active/Previous Slot、Deployment SHA 和进行中的 Recovery Phase，因此必须：

- 位于权限受限的 Host-local Durable Volume
- 使用 Transaction、WAL、适合持久性的同步与明确 Checkpoint Policy
- 在一致性 Checkpoint/Snapshot 后纳入加密的 Infrastructure-state Backup
- 在 Restore Drill 中验证 SQLite Integrity、Schema Version 与 Audit Continuity
- 能够在 State 缺失/损坏时通过 Immutable Image、OpenResty Config 与受控人工对账进行明确重建

一致性 Snapshot 使用 WAL `TRUNCATE` Checkpoint + SQLite `VACUUM INTO`，记录 Integrity、Foreign-key、Schema Version、Environment、Active/Previous Slot、Current/Last SHA、Operation/Audit Count 与 Audit Digest。Snapshot 经 age Recipient 加密后先写入并验证 AList Primary，再从 Primary 镜像到 R2，同时保存 immutable manifest 和经读回验证的 Environment-scoped `latest.json`；本地 SQLite 全损时可优先从 AList、失败时从 R2 发现最新 Artifact。Restore 前验证 Ciphertext SHA-256、解密后的 SQLite Integrity、Environment 和 Audit Digest。

不得把 Control-state Backup 与待恢复 PostgreSQL 放在同一个唯一故障点中。

## Restore Drill

按计划执行：

```text
select real backup
      |
disposable PostgreSQL
      |
restore
      |
migration/version check
      |
integrity queries
      |
representative application read checks
      |
control-state/recovery audit verification
      |
destroy disposable environment
```

只有成功完成 Recovery Test 的 Backup 才可信。

## Asset Object Backup

网站 Asset 与 PostgreSQL Recovery 共处 AList 的不同 Namespace。Asset Mirror 只处理普通 Asset，
向 R2 `BACKUP_OFFSITE_S3_*` 执行 Copy/Add/Update；`backups/` 中的 PostgreSQL Repository、
Control-state 与 Health Artifact 由 Recovery Engine 独立复制，Asset Mirror 必须排除该 Namespace。
若把 `backups/` 当成 Asset，会把整个数据库备份仓库重复读入并复制到 R2，且 AList 对深层
`backups/` 的递归列举会超时。

默认先执行只读 Hash Audit：

```bash
./site storage backup assets --env-file /etc/tungchiahui/.env
```

Owner 单独批准写入后执行：

```bash
./site storage backup assets --env-file /etc/tungchiahui/.env \
  --execute --confirm ASSET-BACKUP-PRESERVE-R2-ONLY
```

命令读取 Host-local 生产 `.env` 中的 AList/R2 配置。日常增量验证复用上一份
`asset-backups/latest.json` 中记录的 Source Size/ETag/Last-Modified 与每个 Asset 的 SHA-256：
Source Listing 元数据未变化时不再下载 Source Body；Target 侧用 HEAD 读取写入时记录的
`source-sha256` Metadata，一致时也不再下载 Target Body。只有新增、元数据变化或 Target 缺失的
对象才重新计算 SHA-256，并对每次写入做 R2 Read-back Hash Verification。首次运行或旧 Manifest
（schema v1）没有元数据时仍会完整校验一次。

运行中的进度写入 `asset-backups/progress.json`（仅当 Source Listing Revision 未变化时用于
续传），成功写入不可变的 `asset-backups/manifests/<timestamp>-<sha256>.json` 和经读回验证的
`asset-backups/latest.json` 后删除进度文件。单次请求有超时；Daily Protection 的 Asset 阶段默认
30 分钟 Deadline（`TUNGCHIAHUI_DAILY_PROTECTION_ASSET_DEADLINE_SECONDS`），到期会保留进度并以
可恢复的失败结束，不会无限期占用 Host Capability。

该命令明确采用 `copy-add-update-preserve-target-only` 语义：AList 删除或暂时不可读的对象不会从
R2 删除，R2-only 对象会保留并计入报告。任何孤儿清理都是独立 Destructive Operation，必须另行
获得 Owner 对精确对象集合的批准；当前整桶 Backup 没有删除路径。`asset-backups/` 只属于 R2
Mirror Manifest；若 AList Source 出现该 Prefix 则 Fail Closed，避免递归镜像自身 Manifest。
`backups/` 不在 Asset Mirror 的 Source 或 Target 集合中。

自动 Gate：

```bash
pnpm test:recovery
```

该 Gate 只使用 Disposable PostgreSQL 与一套隔离 S3Mock，不访问 Production/AList/R2。它执行真实 Full/Differential/Incremental、WAL Archive、从 Off-site Replica 重建 Repository、指定时间 PITR、PostgreSQL 18/Schema/应用读取验证，以及 age 加密 Control-state Restore。

## RPO/RTO

Phase 13 已收集一次 Disposable 小数据集 Measurement，用于证明可测量性和发现数量级，不作为 Production SLA。Production RPO/RTO 仍为未定义，直到 Production-like 数据量、网络、WAL 速率和多次演练形成足够样本；不得把 Disposable 数值外推为承诺。

## Owner browser sessions after restore

ADR 0021 personal-tracker data and `owner_auth.sessions` are included in PostgreSQL recovery. A PITR/restore may resurrect a session revoked after the chosen recovery point. Keep `OWNER_PASSWORD_HASH` absent during restore activation and rotate to a new verifier through `/etc/tungchiahui/.env` before enabling owner login. This invalidates restored sessions without resetting tracker data. Owner login is never a prerequisite for Operator/OIDC/SQLite recovery. Validate tracker row counts and representative progress/weight values, then verify old session rejection and new login/save/logout on an isolated restore target. Do not run this drill destructively against production.

## 2026-11-13 真实备份隔离恢复记录

数据库镜像维护使用 Full `20261113-112533F` 的真实不可变 Generation，3,244 项对象与
R2 代际 Manifest 逐项校验后，经同一 Recovery Engine 在隔离数据目录恢复。旧镜像、新
镜像和同目录旧镜像回退的 23 表、迁移、角色与四语言索引核对通过，包含 amcheck。
有效报告与 Hash、镜像身份和执行前清单见 PostgreSQL 镜像维护方案。直接远端 R2 Fallback
的额外恢复尚未形成通过证据。真实文件与私有内容始终保持在授权的受限主机目录。

2026-11-14 数据库镜像维护后，Full `20261113-162904F` 已完成真实双副本完整读回。
Generation 为 `20261113-162904F-76ddc3bc-5648-45b8-8a83-96eba290f107`，Manifest SHA-256 为
`79edfefa5a5ff342714deaf188c8269f157feffa537586fa825219d1b6d87c4c`，两端均 fresh/valid。
实际维护、排空时数据摘要、冷副本及资源清理证据见数据库镜像维护方案。

### 仅清理网站 Docker 镜像

`./site cleanup retention --docker-only` 创建审计预览。核对当前、上一版、Pending、
清单中的镜像引用和空的备份删除列表。明确批准后使用
`./site cleanup retention --docker-only --execute --confirm RETENTION-CLEANUP-PRODUCTION --reason "<incident>"`。
执行仍会先生成计划，再按同一时刻和范围复算哈希。此范围不枚举或删除远端备份对象。
原定时清理的副本策略不变。

Docker 清理仅处理批准仓库中的 Web、Service 和 Recovery。支持 GHCR、香港与广州 TCR
的固定引用，按 RepoDigests 和 OCI Revision 识别仅用 Digest 拉取的版本，兼容 Docker
将 Digest 写入 RepoTags 的情况。保护所有容器、最新五个已识别 Web 版本、当前/上一版/
Pending 和保留 Web 的组件 Digest 与源码版本。未知身份、多仓库别名、冲突引用、数据库
及连接池镜像不删除。保留的清单不完整时暂停组件清理。先清理 Web 再清理独立组件，
禁止强制删除。见到 `retention_no_eligible_images` 时对照计划及磁盘监控检查积压。
回退到旧 Agent 后仅 Digest 引用可能再次被跳过，须继续检查磁盘与清理产出。
