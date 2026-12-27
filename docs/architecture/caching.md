# 缓存架构

## 目标

- 加快重复读取
- 可确定性地执行缓存失效
- 避免发布后仍读取到过期内容
- 避免内容发布与应用重新构建耦合

## 层级

可能的层级：

```text
Edge/CDN cache
      |
OpenResty
      |
Next.js application cache
      |
PostgreSQL / S3
```

## 内容

Content Ingestion 应尽量只使受影响的 Cache Key/Route 失效。

不要只依赖任意 TTL 来保证发布正确性。

### Phase 6 已实现契约

| Cache | Owner | Key / Tag | TTL | Invalidation |
| --- | --- | --- | --- | --- |
| Article | Next.js Web | Canonical Route；`content:route:<route>` | 无任意 TTL | Change 的当前/旧 Route Tag 与 prefixed/unprefixed Path |
| Rendered Article | Next.js Web | 渲染版本 + Locale + Canonical Route + 原文/译文 SHA-256；同一 Route Tag | 无任意 TTL | 同一内容失效 Hook；纯译文变化也使用新 Key |
| Blog/Wiki List | Next.js Web | Content Type；`content:list:<type>` | 无任意 TTL | 受影响 Content Type Tag 与 List Path |
| Sitemap XML | Next.js Web | Request-time XML；复用 Blog/Wiki List Tag | 无独立 Route TTL | 同一签名内容失效 Hook；新增、移动、删除无需 Rebuild |
| Homepage | Next.js Web | `/`、`/zh-cn` Route Cache | 无任意 TTL | 每次非空 Content Change 精确 Revalidate 两条 Home Path |
| Owner Dataset | Next.js Web | Dataset Key | 无 Data Cache；HTTP no-store | ADR 0021：每次请求读取 PostgreSQL，写后下一次公开读取即为最新版本 |
| Search Result | Next.js Web | Normalized Query + Locale + Limit；`search:locale:<locale>` | 无任意 TTL | Projection Transaction 成功后失效受影响 Locale Tag；Full Reindex 失效其请求 Locale |

文章 HTML 复用同一 Next Data Cache，以 gzip/base64 缓存、读取时还原；目录元数据仍为 JSON，
避免四 Locale 的高亮 HTML 挤满生产 64MiB tmpfs。列表缓存只保存共享 Schema 派生的摘要和
导航元数据，Wiki 查询不返回正文，Blog 摘要在填充缓存时计算。React cache 仅做请求内去重，
不另建跨请求/跨 Slot 的进程缓存。详见 [`reader-performance.md`](../development/reader-performance.md)。

Content Worker 对严格 Zod Payload 执行 HMAC-SHA256 签名后调用 `/api/internal/revalidate`。Secret 只存在 Server/Worker Environment，不进入 Client Bundle。Endpoint 使 Article/List Tag 和 Home/List/Article 的 zh-CN prefixed/unprefixed Path 失效，并输出不含 Secret 的结构化事件。

Materialization Transaction 与 Side-effect Delivery 之间发生故障时，既有 PostgreSQL `operational_jobs.progress` 保存精确 `side_effects` 输入。Worker Retry 只重放幂等 Hook，不重新 Fetch 或重写已提交正文。这样 Content Publish 不依赖 Next.js Rebuild，同时不会因同 Commit 再摄取成为 No-op 而漏失效。

Phase 10 Search API/Page 的 HTTP Response 对 Edge/OpenResty 使用 `no-store`。Next.js 内部 Search Result Cache 使用 Query/Locale/Limit 精确 Key 和 Locale Tag；Content/Translation 精确 Projection Refresh 或显式 Reindex 成功后才失效对应 Locale。Cache Correctness 不依赖任意 TTL，且不增加 Process-local Cache。

## 静态资源

带 Version/Hash 命名的 Asset 应使用长期 Immutable Cache。

使用稳定但可变 Key 的用户上传资源需要明确的 Cache Policy。

Phase 6 Local `/api/assets/**` Gateway 只接受经过 Validation 的 Object Key，并通过 S3Mock 验证 Content-Type 与读取行为。它不是 Phase 11 真实 S3-compatible Implementation Contract 的替代证据；当前 Production 选型仍需 AList 非生产 Evidence。

## UI/应用资源

Next.js 生成的 Hashed Asset 可以使用长期 Immutable Cache。

Public SEO、Canonical/Locale/Legacy URL、Sitemap 与日期事实的约定见
[`public-seo.md`](public-seo.md)。品牌 OG PNG 静态生成；XML 与 robots 从经过 Validation 的
Runtime `SITE_BASE_URL` 派生，禁止把 Build Host 或 Request Host 当作 Production Canonical。

## 缓存正确性

每一层 Cache 都必须明确：

- Owner
- Key Definition
- Invalidation Behavior
- TTL（如果有）
- Observability

不得增加未追踪的临时 In-memory Cache，从而造成 Multi-slot 不一致。

## 搜索缓存准入

当前实现只持久缓存固定常用词表、首屏和约定条数的组合，键还包含内容类型及内容可见性版本。
快捷输入、非首屏、任意查询和自定义条数直接通过同一 PostgreSQL 搜索服务读取，仍保持 HTTP no-store。
每次可见性版本变化会产生新键，继续观察容量；既有 locale 标签失效与权限校验不变。
渲染缓存保留 gzip 表示，压缩和解压改用异步 zlib。无数据库迁移，旧槽回滚无需转换缓存。

### 蓝绿槽位与内容发布

签名失效请求仍只发送到活动槽。内容、译文触发的搜索投影刷新及非空语言重建在同一
PostgreSQL 事务内推进已有 content_visibility_revision。两个槽在下一请求读取新的共享版本，
不依赖上一槽收到活动槽的失效事件。事务失败时版本随投影回滚，沿用原有 Hook 重放流程。
可见性变化仍在原文事务内立即更新。代价是每次刷新后文档、列表和热门搜索的旧版本键
均不再命中，需观察 64 MiB tmpfs 和首次读取延迟。渲染缓存沿用正文与译文哈希。
首次升级需要新版内容 Worker，回退 Worker 后恢复原先按标签失效的行为，无数据库迁移。

早于 0017 的引导数据库支持先重建索引。仅在版本表尚不存在时跳过版本推进，表已存在时
必须精确修改一行，否则回滚投影事务。旧结构由基础设施演练覆盖，当前结构由应用集成测试核对。
