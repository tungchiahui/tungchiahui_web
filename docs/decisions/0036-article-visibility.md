# ADR 0036 — Blog 和 Wiki 单篇访问控制

- 状态：Accepted
- 日期：2026-12-01
- 授权：站长要求 Blog 和 Wiki 的每个 Markdown 可以独立限制官网访问，现有文章全部公开。

Blog 和 Wiki 的可选 YAML Frontmatter `visibility` 接受 `public` 或 `private`。省略时按公开处理。
Wiki 目录首页和每篇章节分别读取自己的字段。GitHub 内容仓库继续公开，现有文章无需批量修改。
官网保留 URL、旧链接及四种语言。设为 `private` 后，访客打开原链接会看到站长登录提示。
GitHub 原文和公开 CDN 资源仍可通过各自链接访问。

内容 Worker 沿用 GitHub 到 PostgreSQL 的同步，把校验后的字段保存在 `raw_frontmatter`。
迁移 0017 对公开角色的正文、译文、别名和搜索结果使用行级访问策略。按文章路径读取受限内容的数据库
函数检查现有 `site_session` 对应的有效 Owner 会话、账号状态及密码版本。
站点无需帐号表直读权限或新增凭据。路径存在但会话无权读取时，该函数只返回登录提示所需的标记。
同步后的局部搜索刷新和全量重建均排除私有文章。

公开列表、首页、Wiki 导航及 Sitemap 在发送已缓存摘要前重新检查可见性。Blog 和 Wiki 详情每次请求查询
当前可见性，搜索请求实时查询 PGroonga。授权页面按请求渲染，HTML 与 RSC 使用禁止缓存的响应，
Metadata 使用通用标题及 `noindex`，省略公开分享元数据。修改可见性仍复用既有同步和失效事件。

首次上线保留全部文章公开。在首次提交 `visibility: private` 前，先确认公网 EdgeOne 尊重 HTML 和 RSC 的
`no-store`，并确认可回退槽也支持本文契约。确需恢复到旧版时，先停止并启动旧版保留槽，
清空它的 Next.js 内存和 tmpfs 缓存。保留迁移 0017，旧版数据库读取仍会过滤私有文章。
曾通过公网缓存的 URL 需同时清理边缘缓存。集成测试覆盖公开到私有再到公开、已缓存列表、
两类文章、Wiki 同目录独立性、别名、四种语言、HTML/RSC、搜索、Sitemap 及过期会话。
