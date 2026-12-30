# 内容流水线

## 目标

Markdown 内容更新必须能够在不重新构建 Next.js 应用、也不自动消耗 AI 翻译 Token 的情况下生效。

Blog 和 Wiki 的容器语法在同步、翻译、搜索及服务端渲染中共享。图表围栏在数据库和翻译记忆中保留源码，
由阅读器按需在同源 Worker 中渲染。文章缓存存储带源码的服务端 HTML。参见
[扩展维护指南](../development/markdown-extensions.md)和[作者手册](../development/markdown-authoring.md)。

## 流程

```text
Local Markdown edit
        |
      git push
        |
GitHub content repository
        |
trigger /api/ops/content/sync
        |
independent control-api
        |
durable content-sync job
        |
content-worker
        |
read target Git commit/files
        |
parse + validate
        |
compute legacy-compatible route
        |
transactional PostgreSQL upsert
        |
translation block diff
        |
   +----+-------------------+
   |                        |
hash hit                 hash miss/change
   |                        |
reuse EN                 mark pending
   |                        |
   +-----------+------------+
               |
      publish/revalidate zh-CN
               |
        content sync complete
```

Push Workflow **不会**等待人工翻译。

`/api/ops/content/sync` 由独立 `control-api` 提供，但 Content-sync Job 本身继续保存在 PostgreSQL 并由 `content-worker` 执行。Content Repository Push 不构建 Next.js Image，也不触发 Blue-Green Deployment。

## Source of Truth 规则

GitHub 中的 zh-CN 内容是权威内容。

数据库必须能够通过该仓库的中文 Markdown 与已提交翻译记忆免费重建。

同步是单向的：

```text
GitHub -> PostgreSQL
```

生产网站/Worker 不得向 GitHub Commit、Push、创建 PR 或编辑 Canonical GitHub Content。

## GitHub 访问

Content Worker 可以 Fetch/Read 触发请求所引用的精确 Commit 或文件。

优先使用 Read-only Access。

Trigger 应标识 Source Commit，使 Ingestion 能证明哪个 Git State 生成了当前 Runtime State。

## 幂等性

在 Source Commit 和 Configuration 相同的情况下，Ingestion 不得创建重复内容或重复翻译。

重复导入同一个 Commit 时，除了安全验证外应当是 No-op。

## 变更文件处理

Pipeline 必须区分：

- 新增
- 修改
- 删除
- 移动/重命名

当能够安全判断 Identity 时，Move 应保持 Runtime Continuity。

## Frontmatter

继续接受当前 Minimal Frontmatter Convention。

Blog 与 Wiki 可以在 YAML Frontmatter 设置 `visibility: public` 或 `visibility: private`。
缺省为公开。私密文章的站内正文和目录需要已登录的现有账号，公开搜索与 Sitemap 只显示公开内容。
首页与 Blog、Wiki 的默认列表在顶部展示带锁条目的标题、日期和登录提示。Wiki 按文档分组，展开后可查看章节标题。登录后，首页和列表按文章日期合并显示可读条目。
公开列表通过 ADR 0037 定义的标题视图读取，现有 RLS 继续保护正文、摘要、私有路由和搜索数据。
该字段控制网站访问，GitHub 中的源码、翻译记忆和 CDN 附件按各自的公开策略提供。
公开数据库角色通过行级权限过滤文章、翻译和搜索结果。可见性变更在同一事务更新公开缓存版本。
首次批量标记前，先确认当前与可回滚 Web 槽位都读取该缓存版本，以免旧槽位的跨请求缓存
在切回时提供之前的公开响应。生产边缘缓存应遵守动态页面的 private/no-store 策略。


不要强迫作者填写可以由 Ingestion Pipeline 可靠推导的 Metadata。

## 翻译检测

对 Markdown 进行结构化解析。

按 Semantic Block 维护 Translation State。

保护：

- Code Block
- Inline Code
- URL
- Identifier
- Markdown Syntax
- 未被明确标记为可翻译的 Frontmatter Field

## 英文翻译缺失行为

新修改且没有可复用英文翻译的 Block 标记为 Pending。

在显式翻译完成前：

```text
/en-us/... renders canonical zh-CN for that block
```

已经翻译的 Block 继续显示英文。

Translation Miss 不得阻塞 zh-CN 发布。

## 付费 AI 翻译

Content Sync 永远不会自动调用付费 AI 翻译。

付费翻译由 `docs/operations/translation-operations.md` 中记录的显式 Translation Job 执行。

Phase 9 的执行路径只选择 Current `document_translation_segments`：`pending`/`changed`/`article`/`all` 不会建立 Whole-document Provider Path。每个成功 Segment 先在 PostgreSQL Transaction 内记录 Translation 与 Usage、重新物化引用它的 Current Document，并将精确 Revalidation Input 写入 Durable Progress；随后才调用 Revalidation Hook。若 Hook 失败，Retry 先完成该精确 Revalidation，再继续剩余 Segment，不重复已记录的 Provider Request。预算不足时不发出下一请求，已完成内容保留，未覆盖 Segment 继续 Pending/Fallback。

## 失败行为

可选 Translation 失败时不得破坏已有 Published Translation。

使用 Staged/Transactional Update。

在可行情况下，Content Sync 失败必须保留受影响内容此前有效的 Runtime Version。

## 缓存失效

尽可能只使受影响的 Document/List/Search Cache 失效。

内容发布不得要求 Application Blue-Green Deployment。

## Phase 5 executable baseline

Phase 5 将上述 Pipeline 实现为以下边界：

- `GitHubContentSource` 只有 `fetchSnapshot(commit)` 能力，只对 GitHub Tree/Blob API 发出 `GET`；Tree 被截断、Blob SHA 不一致或 Commit/Input 不合法时拒绝继续，避免把不完整 Snapshot 当作删除。
- Markdown 使用 unified + remark-parse + remark-frontmatter + remark-rehype 建立并校验 AST；YAML Frontmatter 使用安全 Schema 解析并由 Zod 校验各内容类型允许的字段，包括 Blog/Wiki 的可选 `visibility`。
- Blog 显式 `path` 原样优先；Wiki 与 Blog Fallback 使用 Phase 0 固定的 `pinyin-pro` Contract。完整候选 Route 和 7 条批准 Alias 在任何写入前检查冲突。
- Snapshot Apply 在单个 PostgreSQL Transaction 中完成。Source Path 优先保持 Identity；相同 Public Route 或唯一 Source Hash 可证明的 Rename/Move 复用 Document ID；歧义 Hash 不静默合并。
- 删除使用可审计 Soft-delete；同 Path/Route 的恢复复用原 Identity。相同 Commit/Content 重放不更新 Document、Translation 或 Hook Side Effect。
- `content-worker` 使用 `FOR UPDATE SKIP LOCKED` Claim、Lease Expiry Recovery、Attempt Limit、`retry_wait`、Progress 和有界 Error Summary。Application Job 与 `ingestion_runs` 仍只位于 PostgreSQL。
- Translation Diff、Public Revalidation 与 Search Refresh 是明确 Typed Hook。Phase 6 已替换 Public Revalidation，Phase 8 已在同一 Ingestion Transaction 内替换 Translation Diff/Materialization，Phase 10 已替换 Search Refresh：只重建受影响 Document/Locale 的 PGroonga Projection，并在成功后精确失效 Locale Search Tag。没有隐式 AI Provider、Image Build、Deploy 或 GitHub Write Path。

## Phase 8 Translation Memory baseline

- unified/remark 顶层 mdast Node 形成稳定 Semantic Block；Normalization Version、Source Hash 与 AST/受保护值 Context Fingerprint 形成全局 Memory Identity，Ordinal 只负责当前文档拼装。
- Blog/Wiki 的公式语法由共享 `remarkContentMath` 解析，包含 `$`、`$$`、`\(`、`\[` 分隔符；OpenCC 不修改公式值，Semantic Translation 保留 TeX/AST，独立公式不付费翻译。服务端渲染/安全/编写说明见 `../development/markdown-math.md`。
- 受保护 Frontmatter、Code、HTML、URL、Identifier 与 Markdown Shape 在复用前重新验证；不安全 Target 回到 Pending/当前 zh-CN Fallback。
- `document_translation_segments` 保存当前 Mapping 和可选 Previous Segment，支持 old zh-CN + old en-US + new zh-CN Targeted Patch Context。
- Hash Hit 复用 reviewed/translated Block；Miss 创建 Pending；被替换且不再 Current 的 Pending 变 Stale。单个 Block 改变不会使其他 Translation 失效。
- `document_translations.source_hash` 证明 Mixed Materialization 对应当前 Canonical Document。旧/未 Backfill 行不会被 Public DAL 当成有效英文。
- Content Sync 只执行纯数据 Diff/Reuse/Pending/Fallback，结构上不导入 Provider；同 Snapshot 重放不重复 Segment/Mapping/Hook。

Local/Test Compose 默认让外部 GitHub Polling 处于 Idle，避免本地启动产生网络调用；Disposable Integration 以同一个 Worker/Repository 实现和内存只读 Snapshot 验证完整执行路径。配置明确的 Repository 后，Service 可启用 Polling；私有 Repository 的可选 Token 必须只有读取权限。

## ADR 0028 Git Memory 与增量导入

付费 AI 由开发机执行，服务器只消费版本化 Manifest/Shard。现有 Phase 9 生产付费位置由
ADR 0028 替代。Cache Table 保存已验证 Blob 与 Parser Version；JSON-only 更新跳过无关
下载、Markdown/OpenCC 处理，并按关联集合每篇英文只拼装一次。身份/译文验证失败不导入，
中文仍发布，Job 明确报告失败。删除/新 Git Revert Commit/重复提交均有自动化验证。

## 项目作品集（ADR 0029）

`content/projects/<stable-ascii-slug>.md` 是新增的 Canonical 项目来源，复用现有事务、删除/移动、
幂等同步、翻译、搜索与缓存流程。`project` Frontmatter 只保存少量展示控制与 HTTPS 资源；
简介来自第一个正文段落。`/cv`、`/projects` 列表和详情共用一份数据，简历将精选项目排在前面。
项目变更还会刷新四语言 CV，英文记忆单独更新仍只刷新英文。
维护与上线顺序见 `../development/project-portfolio.md`。

## 博客与 Wiki 的阅读信息

旧文章可以保持原样。支持以下可选 YAML 字段，示例中的版本、日期和路径请按实际情况填写。

```yaml
---
title: ROS 2 导航环境搭建
reading:
  environment: ["Ubuntu 24.04", "ROS 2 Jazzy", "GCC 13"]
  verified: "2026-11-20"
  topics: ["ROS2", "Nav2"]
  related: ["/wiki/2026-11-20-nav2"]
---
```

- `environment` 为适用版本和平台，`verified` 仅填写实际验证日期。技术文章距验证日期超过一年时提示复核。没有验证日期时用文档日期判断，且不显示验证日期。
- `topics` 补充自动识别的技术主题。每个列表最多 12 项，每个标签最多 60 字符。
- `related` 使用无语言前缀的站内规范路径。公开文章页同时展示手动关联、反向关联和按共同主题推荐的条目。只有公开索引中可访问的条目才生成链接。
- 搜索页的 `?view=graph` 和 `?view=timeline` 支持按 `topic` 筛选。图谱连线旁的数字代表同时包含两个主题的公开条目数。项目按开始月份排序。
- 博客订阅地址为 `/rss.xml?locale=zh-cn`，支持四种站点语言，仅收录最近 30 篇公开博客。

在支持这些字段的应用及内容同步服务发布后再在内容仓库使用 `reading`。旧版严格校验会拒绝该字段。回滚到旧版前应从待同步的文章中移除它。已有内容无须数据库迁移。
