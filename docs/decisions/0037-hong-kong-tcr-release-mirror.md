# ADR 0037 — 香港 TCR 发布镜像

- 状态：Accepted
- 日期：2026-12-01
- 授权：站长要求将发布镜像同步到香港 TCR 的 `tungchiahui` 命名空间，并将生产拉取默认切换到 TCR。
- 补充：ADR 0022、ADR 0027、ADR 0032、ADR 0033 和 ADR 0034。

GHCR 继续接收 CI 构建与组件复用的不可变镜像。在发布 GitHub Deployment 之前，CI 按摘要复制
Web、Service、Recovery、PostgreSQL、PgBouncer 到 `hkccr.ccs.tencentyun.com/tungchiahui`，
并读取目标 SHA 标签核对完整 OCI Manifest 的 SHA-256。使用各组件的 Source SHA，已有相同摘要时可重试。
香港 TCR 的上传沿用分块、限流和 HTTP/1.1 的做法，以同一个批准摘要供生产拉取。

新部署配置和人工发布客户端默认使用香港 TCR。生产仍通过单一 root-only `.env` 选择仓库。
生产镜像只读身份与 GitHub 发布元数据只读身份分别配置。GHCR 主机保留原认证方式以完成兼容发布。
恢复镜像内已固定的 PgBouncer 摘要可在批准的两个仓库之间映射，仍执行仓库、摘要和 OCI Revision 校验。
普通发布继续保留正在运行的 PostgreSQL 容器。PostgreSQL 镜像替换仍走独立维护流程。

现有主机切换需先通过仍使用 GHCR 的发布安装兼容执行器，并保留一个支持 TCR 的回退版本。
切换前确认香港 TCR 已有当前和保留版本的镜像，使用生产只读身份按摘要拉取验证。具体配置及回退见
[服务器发布](../operations/server-release.md#香港-tcr-镜像拉取)。
