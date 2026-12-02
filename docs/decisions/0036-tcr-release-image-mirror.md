# ADR 0036 — 腾讯云发布镜像副本

- Status Accepted
- Date 2026-12-02
- 补充 ADR 0034 的镜像分发决策

Main Release 从 GHCR 发布经过验证的不可变镜像与 GitHub Deployment。独立 TCR 工作流在其成功后复制 Web、Service、Recovery、PostgreSQL 与 PgBouncer，保持每个组件的 Source SHA、完整 OCI 清单与 Digest。TCR 同步的结果独立于 Main Release 和生产回执。

启用 TCR 后，服务器为新自动发布预留三分钟同步窗口，再优先准备 Web、Service、Recovery 和 PgBouncer 的完整镜像集合。以同一发布的固定 Digest 和 OCI Revision 校验每个镜像。TCR 获取失败时使用相同发布的 GHCR 镜像。数据库镜像变更由原 PostgreSQL 维护操作授权。

选定 TCR 的发布会将仍引用 GHCR 的独立组件切换到已验证的 TCR 引用，包括 Digest 相同的组件。
回退 GHCR 时保留 Digest 相同的运行中组件。PostgreSQL 的同 Digest 仓库切换通过 ADR 0033 的
预检及维护操作进行，普通发布继续保留 PostgreSQL 的实际运行引用。

公开香港 TCR 默认匿名拉取。管理员可以在现有部署环境中覆盖地域、配置独立拉取凭据或停用镜像副本。运维配置见 [服务器发布](../operations/server-release.md#腾讯云镜像副本)。
