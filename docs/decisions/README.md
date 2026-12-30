# 架构决策记录

Architecture Decision Record（ADR）用于记录重要决策及其理由。

ADR 是不可变的历史记录。

如果决策发生变化：

1. 创建新的 ADR
2. 将之前的 ADR 标记为 Superseded
3. 链接两份记录

不要为了让历史看起来更整洁而重写旧的 Decision Rationale。

## Status 值

- Proposed
- Accepted
- Superseded
- Rejected

## 当前 ADR

- `0001-new-nextjs-v2-repository.md`
- `0002-postgresql-runtime-content-store.md`
- `0003-s3-for-static-assets-and-backups.md`
- `0004-blue-green-application-deployment.md`
- `0005-typescript-only-application-source.md`
- `0006-github-zh-cn-content-source-of-truth.md`
- `0007-hermetic-local-infrastructure.md`
- `0008-expand-contract-database-migrations.md`
- `0009-near-zero-downtime-planned-db-migration.md`
- `0010-explicit-budgeted-ai-translation.md`
- `0011-domain-addressed-control-plane-and-ddns-origin.md`
- `0012-one-way-github-content-synchronization.md`
- `0013-separate-content-worker-and-deploy-agent.md`
- `0014-decouple-control-api-from-nextjs-slots.md`
- `0015-postgresql-independent-control-plane-recovery-state.md`
- `0016-shared-host-loopback-ingress.md`
- `0017-single-offsite-s3-backup-target.md`
- `0018-alist-primary-r2-offsite-backup.md`
- `0019-primary-first-daily-recovery-mirror.md`
- `0020-no-time-based-deployment-block.md`
- `0021-owner-browser-sessions.md`
- `0022-single-host-production-env.md`
- `0023-scoped-production-runtime-configuration.md`
- `0024-production-config-convergence-and-parallel-release.md`
- `0025-audited-retention-cleanup.md`

- `0026-roadmap-v3-and-unified-daily-protection.md`
- `0027-server-managed-release-and-bootstrap.md`
- `0028-git-translation-memory-and-local-execution.md`
- `0029-multilingual-project-portfolio.md`

- [0031 — Owner-only unified body measurements](0031-private-body-measurements.md)
- [0032 — 分级发布验证与组件镜像复用](0032-graded-release-validation-and-component-reuse.md)

- [ADR 0033 — 受审计的 PostgreSQL 镜像定向维护](0033-audited-postgres-image-maintenance.md)

健康中心的活动、饮食记录和浏览器会话见 [ADR 0035](0035-health-activity-food-log-and-browser-session.md)。

- `0036-tcr-release-image-mirror.md`
- [ADR 0037 — 公开展示带锁的文章标题](0037-public-locked-article-titles.md)
- [ADR 0038 — 完整健康 JSON 与每日加密副本](0038-health-json-export-and-daily-backup.md)
- [ADR 0039 — 暂停生产 R2 备份](0039-temporary-primary-only-production-backups.md)
- [ADR 0040 — 技术文章的本地图表与渐进增强](0040-markdown-diagram-workers.md)
