# 架构概览

## 系统上下文

```text
                 Users / GitHub Actions / ./site CLI
                              |
                              v
                   www.tungchiahui.cn
                              |
                           EdgeOne
                              |
                              v
                 ddns.tungchiahui.cn:8443
                    DNS-only/DDNS origin
                              |
                  Shared-host OpenResty
                       TLS termination
                              |
                  http://127.0.0.1:3100
                              |
                        V2 OpenResty
                    /          |          \
                   /           |           \
        Next.js Blue/Green   control-api   AList S3
                   |       /api/ops/*
                   |          /    \
                   |         v      v
                   | PostgreSQL    control-state SQLite
                   | app jobs      infra recovery ops
                   |      |              |
                   |      v              v
                   | content-worker  deploy-agent
                   |
                PgBouncer
                   |
             PostgreSQL 18
             + PGroonga
                   ^
                   |
           content-worker
                   ^
                   |
        GitHub zh-CN content repo
             read-only fetch


AList Asset S3
├─ images
└─ attachments/media/libs

Owner music management (ADR 0030) uses PostgreSQL `music` metadata, existing account sessions
and scoped `/api/ops/music/*` control-api writes. Audio preparation runs on the owner's workstation;
validated immutable music objects use the existing S3/CDN boundary. The public player remains native audio.

Local encrypted pgBackRest repository + WAL
          |
          v
AList Primary Backup via BACKUP_S3_*
          |
          v
Cloudflare R2 Off-site via BACKUP_OFFSITE_S3_*
```

## 网络身份

### 公共应用/控制入口

```text
https://www.tungchiahui.cn
```

控制操作位于：

```text
/api/ops/*
```

### 公共资源入口

```text
https://cdn.tungchiahui.cn
```

### 生产源站身份

```text
ddns.tungchiahui.cn
```

该名称由 DNS-only/DDNS 管理。

架构不会把正常的应用/CI/Operator 行为持久绑定到家庭公网数字 IP。

## 职责

### GitHub 内容仓库

Authoring Source of Truth。

保存：

- zh-CN Markdown
- 当前 Repository Directory Structure
- Minimal Frontmatter

不保存：

- 作为 Canonical Source 的生成英文 Markdown
- 上传图片
- Runtime Search Index
- Production DB State

同步是单向的：

```text
GitHub -> PostgreSQL
```

生产环境不会把内容回写到 GitHub。

### PostgreSQL

Runtime Structured Store。

保存：

- Source Markdown Text
- Parsed Metadata
- Stable Internal Identity
- Computed Route Path
- Content Hash
- Content Translation
- Translation-memory Segment
- Search-indexed Text
- Ingestion State
- Content/Translation/Search 等 Application Durable Job

### AList S3

Static/Binary Storage。

保存：

- Image
- Attachment
- Music
- Mirrored Static Asset

### Backup S3

加密 Recovery Artifact 位于现有 AList Bucket 的固定 `backups/` Namespace，AList 是 Primary，
Cloudflare R2 是整个 AList Bucket 的 Off-site Replica；两者接口均保持 S3-compatible，R2 使用
独立 Credential。AList v3 的 S3 Credential 是实例级，因此 Asset/Backup 以固定 Prefix、应用
只读接口和 Public Prefix Deny 隔离。Recovery Generation 必须先完整写入并验证 AList，再从 AList
镜像到 R2；Restore 优先 AList，并在 Primary 不可用或校验失败时回退 R2。
ADR 0039 的 `primary-only` 暂停模式只向 AList 写入新备份，也只从 AList 执行正常恢复。

### Next.js Blue/Green Application

职责：

- Locale-aware Routing
- UI Rendering
- Markdown Rendering
- Data Access
- Search API/UI
- Cache/Revalidation
- Health/Readiness/Version Endpoint

Next.js 不提供 Privileged `/api/ops/*` Control Plane，也不直接执行长时间 Translation/Deployment Work。

### control-api

OpenResty 直接把 `/api/ops/*` 路由到该独立内部服务。它负责 Authentication/Authorization、Zod Validation、Replay/Idempotency Protection、Job Control/Status 和必要 Recovery Control，不属于任何 Next.js Blue/Green Slot。

Application Job 使用 PostgreSQL；Deploy/Rollback/Restore/Recovery 使用 host-local SQLite 最小恢复状态，从而不把 Next.js 或健康的 Production PostgreSQL 当作基础恢复前置条件。`control-api` 不拥有任意 Host/Docker 权限。

### content-worker

内部、不对公网暴露的 Worker，用于：

- Content Ingestion
- GitHub Read-only Fetch
- Translation Memory
- Git JSON Translation Memory 增量导入（ADR 0028）
- OpenCC
- Search Refresh
- Revalidation

Revalidation 请求使用共享 Secret 签名，并通过只存在于 Docker Internal Network 的 OpenResty
Endpoint 进入当前 Active Slot；Worker 不直接绑定 Blue 或 Green。Public Listener 对全部
`/api/internal/*` 保持 404。

### deploy-agent

内部、不对公网暴露的 Operational Agent，用于：

- Blue/Green Deployment
- Migration Orchestration
- OpenResty Cutover
- Rollback
- PostgreSQL Restore/Recovery Orchestration

`deploy-agent` 通过受限的 Control-state Volume 保存 Active/Previous Slot、Deployment SHA、Operation Phase、Lock/Lease 与 Audit Record。只有它获得完成部署/恢复所需的最小 Docker/Host 权限。

ADR 0027 将部署执行边界扩展为服务器 systemd 托管的 TypeScript Host Adapter：
稳定 Supervisor 领取 Deploy/Rollback，并启动 SHA/Digest 绑定的 Coordinator 与一次性
deploy-agent worker。Worker 复用同一蓝绿 Engine，Host Adapter 收敛独立服务、固定配置、
定时器和工作执行代码。常驻 deploy-agent 容器继续处理 Backup/Restore/Recovery；正常生产
关闭它的 Deployment Polling。Core Schema 8 与同一 SQLite 内的 Host Component Journal 1
共同保存互斥租约、收敛快照与版本状态；这些状态进入既有加密备份与恢复验证。
日常 main 发布由 GitHub 与服务器完成，首次管理员接入见
[`server-release.md`](../operations/server-release.md)。

### OpenResty

职责：

- Production Reverse Proxy
- Active Blue/Green Upstream Selection
- 适用时的 TLS/Origin Behavior
- Safe Upstream Reload
- Host/Path Routing
- `/api/ops/*` 到独立 `control-api` 的直接 Routing

生产主机已有的 1Panel OpenResty 是共享公网入口，负责 `ddns.tungchiahui.cn:8443` 的 TLS
与静态反向代理。V2 自己的 OpenResty 仅发布到 `127.0.0.1:3100`，继续独立拥有
Blue/Green Upstream Selection 和 Path Ownership；外层代理不直接指向任一 Next.js Slot。

Host-local `.env` 是唯一人工配置源，但只供 Compose 插值。各容器的 Runtime Environment 必须
显式 Allowlist；普通 Blue/Green Adapter 只把 Web 所需的最小变量传入候选 Slot。服务器 TypeScript Host Adapter（ADR 0027）只提供
Bootstrap/Host Fact/动态 Release Identity，不得另存或覆盖 Owner-managed Production Policy；
`production doctor` 负责检查磁盘配置、派生文件和 Live Container 的收敛状态（ADR 0024）。

### PgBouncer

在重叠运行的 Blue/Green Application Slot 与 PostgreSQL 之间提供稳定的 PostgreSQL Connection Pooling。

PgBouncer 使用固定 Percona Base 的受控修补镜像，保留 1.25.2 与原连接/权限配置，修复
CVE-2026-114406 的证书包。CI 按 Dockerfile 最近变更 Commit SHA 发布/复用不可变制品；
其精确 Digest 写入同次 Recovery Image 的拓扑，继续由 ADR 0027 的同一 Host Adapter 应用。
ADR 0032 保留 Web Release SHA，Service/Recovery/PostgreSQL 使用各自经过验证的 Source
SHA/Digest。未变化组件复用已有镜像，Compose 保持对应容器身份。PgBouncer 配方未改变时
复用既有 Digest。Control-state 格式与 Supervisor Protocol 保持兼容。
详见 [`pgbouncer-image.md`](../development/pgbouncer-image.md)。

## 数据权威关系

```text
zh-CN Markdown authority  -> GitHub
Runtime content authority -> PostgreSQL materialized state
Static assets authority   -> AList S3
Production backup copy    -> local encrypted repository + AList Primary + R2 Off-site
Retention maintenance     -> audited plan hash -> deploy-agent exact AList/R2 + project-image delete
Application authority     -> Git repository + immutable image
Infrastructure recovery   -> host-local control-state SQLite + immutable artifacts
```

## 付费翻译权威

Content Ingestion 可以识别缺失翻译，但不得隐式消耗付费 AI Token。

只有开发机上显式授权、持久预算约束的本地 Translation Job 可以调用付费 AI Provider（ADR 0028）。服务器与 Actions 不持有 AI Key；Git JSON 是英文记忆权威，PostgreSQL 负责导入与物化。

## 有意排除

基线架构不包含：

- Kubernetes
- Service Mesh
- Kafka
- Microservice Decomposition
- Always-on Multi-node PostgreSQL HA
- Elasticsearch Cluster
- Production-to-GitHub Content Writeback

这些不是为了省事而省略；当前问题并不需要它们。

## Owner 身体测量

ADR 0031 将旧减重 JSONB、手动记录与 S400 导出统一到 PostgreSQL 测量表。实际数据只通过
独立 control-api 的 Owner 私有接口提供。个人计划也仅在 Owner 登录后展示，公共页面保留
标题、说明和登录入口。计划配置与四语言计划文案由受验证的私有快照提供。content-worker 复用
PostgreSQL Durable Job 导入隔离目录中的只读 JSON；蓝绿 Web Slot 没有文件挂载。
私有快照附带经校验的参考档案。指标参考按测量日期和个人参数计算，详情注明采用的国内
标准、通用参考、预测公式或个人历史基线。评级与比例使用显示计算。计划支持带日期的
中间节点及最终目标后的持续维持，旧快照的可选字段保持兼容。
生产接入、JSON 交换、迁移对账与恢复验证见 `../operations/body-measurements.md`。


### PostgreSQL 镜像定向维护

ADR 0033 将固定版本系统库修补纳入既有 Host Coordinator 的
`server-migration/postgres-image-upgrade` Operation。预检与切换使用同一 SQLite 排他租约、
Fence 和 Audit，绑定精确旧/新 Digest、候选 Source SHA、新鲜 Full Backup 与独立恢复报告。
OpenResty/Control API 维护态、Consumer 排空、干净停止、受限冷副本、定向 Compose 替换、
数据库/索引/权限/WAL 核验、Full 双副本和原状态恢复均有持久化阶段。
回退失败时显式授权交接既有 Restore Engine，并保持业务关闭直至重新验收。
生产真实备份隔离恢复与数据库切换分别授权，完整契约见
[ADR 0033](../decisions/0033-audited-postgres-image-maintenance.md)。


## 验证后发布与服务器拉取

ADR 0034 规定 CI 完成分级 Gate 后发布绑定精确 Digest 的 GitHub Deployment 元数据。
现有 Host Coordinator 校验 main 与成功 Run，创建幂等 SQLite Deploy Operation，调用同一
Host Adapter 和 Blue-Green Engine。Operator 通过审计操作启停默认关闭的自动拉取。
独立 Workflow 读取仅公开版本元数据的 `/api/ops/releases/status` 回执并回报生产状态。
业务数据库不可用时仍可查询该回执和原基础设施状态。
