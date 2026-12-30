# Blog / Wiki 阅读性能

2026-10-25 排查与修复。适用于列表、章节导航、文章渲染和代码块；没有数据库 Migration。

## 原因与证据

- 原列表查询返回同类文章的全部原文、译文。Wiki 首页与每篇 Wiki 的章节目录都通过该列表
  读取不需要的正文；缓存命中仍要反序列化和校验这些字符串。Blog 列表还反复解析正文以生成摘要。
- 数据缓存没有覆盖 Markdown → HTML；每次文章请求重新解析、转换、渲染公式并高亮代码。
  Shiki 默认初始化全部内置语言，即使文章只用一种语言。
- 密集章节目录的 Next Link 默认视口预取会产生大量候选请求。线上 C/C++ 文档有 92 个导航
  链接；展开目录时观察到多条章节 RSC 预取，与点击后的正文请求并存。
- Wiki 首页全部 19 个统计组件挂载即请求 `/api/traffic`。本次线上样本耗时约 0.9–7.0 秒，
  点击章节的正文 RSC 请求约 1.3 秒。这些是单次客户端观测，包含网络/代理影响，不能用于
  推断源站 CPU 耗时，也不代表部署后的性能承诺。
- 正文代码块实测 14px。Owner 本地复核后确认原字号合适，已撤回字号/行高调整，
  保留原来的 14px / 20px 排版、缩放能力、横向滚动、空白、主题和复制功能。
  此次最终改动只处理阅读性能。

## 实现边界

`PublicDocumentSummary` 从共享文档 Schema 派生，列表缓存不再保留原文/译文。
Wiki 列表 SQL 不返回正文字段；Blog 只在填充缓存时读取正文并计算既有摘要。
英文标题、分组译名、Canonical 排序和翻译状态仍沿用已有物化规则。
发布前已合入当前 main 的 ADR 0029 项目作品集：项目列表同样使用轻量摘要，
CV / 项目列表仍取当前 Locale 正文首段作为简介，完整项目详情继续读取单篇正文。
列表缓存使用新版本 Key，继续由 `content:list:*` Tag 失效；React cache 只做请求内去重。

`src/server/cached-markdown.ts` 使用已有 Next Data Cache。HTML 以 gzip/base64 存入现有缓存，目录元数据仍为普通 JSON，读取时还原 HTML；
不改变 HTTP 响应或缓存 Owner。生产缓存为 64MiB tmpfs，当前 321 篇 Wiki 单语言
渲染 JSON 约 19.1MB，未压缩的四语言结果会超过该容量。实测同一 Wiki 语料的压缩缓存表示约 3.17MB/语言
（含未压缩的目录元数据），为现有文档数据与搜索缓存保留空间；多版本缓存随 Slot 重建清空。
Key 包含渲染版本、Locale、
Canonical Route 与原文/译文的 SHA-256；不只依赖原文 Hash，因此纯英文记忆更新也不会
误用旧 HTML。沿用 `content:route:*` Tag，Content Sync 的既有失效路径继续生效。
修改渲染语义时应更新渲染版本 Key。缓存不包含身份或个人数据，也不改变翻译执行权限。

Shiki 使用 `langs: []` 与 `lazy: true`，只加载遇到的语法，保留语言别名与未知语言纯文本回退。
自定义别名在 Markdown AST 的 code.lang 上先规范化，避免 Shiki 把尚未加载的语法别名
提前视为可用而报错；代码内容不修改。真实当前 Wiki 321 篇已逐篇完成本地渲染验证。
文章数据读取与渲染并行；章节列表 memo 化，滚动高亮不重复渲染整份文档目录。

密集内容链接使用 `ContentLink`：默认不预取，指针停留 120ms 后、键盘聚焦或触摸时预取。
快速扫过链接会取消计时；保留原生链接、辅助键、新标签页和无 JavaScript 导航。
`useLinkStatus` 在等待时显示不占布局空间的下划线及本地化读屏提示。
没有向 catch-all 添加整页 Suspense/loading 边界：实验中这会改变无 JavaScript 公式展示、
流式 404 和快速导航时的 DOM 行为；链接反馈保留既有页面直出契约。

统计组件在进入视口后才请求，按路径内容而非数组引用决定重取；卸载取消请求，忽略过期响应。
统计失败仍不阻断阅读。没有更改统计 API、上游凭据、缓存期限或生产权限。

## 验证与回退

合成样例为 20 个 TypeScript 代码块，每块 20 行。独立 Node 24.19.0 进程比较旧/新渲染器：
冷渲染约 5,336ms → 236ms，随后五次平均约 150ms → 68ms，HTML 均为 180,828 bytes。
这是本机合成样例，只验证渲染工作缩减；线上收益仍需发布后在相同文章/网络下复测。

回归入口：`cached-markdown.test.ts`、`reader-performance.test.tsx`、
`reader-performance.spec.ts`、语言别名/未知语法回归，以及原有 Markdown/公式、四 Locale、章节/锚点、复制、
手机导航、SEO、Content Sync 失效与隔离 PostgreSQL/S3Mock 集成测试。

发布仍走 main 的既有质量门禁和蓝绿流程；回退使用保留的上一 SHA 镜像及同一部署引擎。
没有内容重写、Schema/备份恢复格式变更或付费翻译。生产效果必须以发布后复测为准。

原基线本地验证：361 Unit / 59 Files、39 Browser E2E、隔离 Integration/S3Mock 7-case、
12 Migration，以及 Format/Lint、Typecheck、Source/Workflow/Drizzle Policy、Build 和 Security Gate。
发布前合入 main（a0d53b6a）后再次通过 369 Unit / 60 Files、49 Browser E2E、
完整隔离 Integration / S3Mock / 项目与翻译生命周期，以及 Static / Type / Build / Security；
集成环境应用全部 13 条 Migration。独立迁移和生产基础设施/恢复门禁由同一 main Release 验证。

上述完整 Gate 验证后，按 Owner 要求撤回字号/行高改动；`globals.css` 已与原版本一致，
更新了字号断言，并在真实内容预览页核对 14px / 20px 和代码复制按钮。

首次 main 发布的镜像安全扫描发现既有 Next.js 16.3.8 命中
[GHSA-2464-fhr4-w9xw](https://github.com/advisories/GHSA-2464-fhr4-w9xw) 和
[GHSA-673q-mjm6-r5xr](https://github.com/advisories/GHSA-673q-mjm6-r5xr)，生产尚未切换。
发布修复将 Next.js 固定到官方已修复的稳定版本 16.4.1，同步锁文件与精确版本的
minimum-release-age 例外，不降低镜像扫描门禁；该依赖更新需要重跑完整 Main Release。
修复版本本地再次通过完整 `site:check`（含 Typecheck、Build 和源码/Bundle 安全检查）及
60 File / 369 Unit Test；完整镜像漏洞扫描、隔离集成/E2E、迁移和基础设施/恢复继续由 CI 验证。

第二次发布通过 Next.js 扫描后，旧 PgBouncer 镜像的 ca-certificates 命中
CVE-2026-114406。PgBouncer 应用版本保持 1.25.2，官方镜像修订升级为 `1.25.2-9` 并固定
Digest；Dev、Production、测试 Policy 与扫描清单保持一致。不改变连接配置、持久化数据或
Backup 格式。Recovery Validation Plan 继续为现有隔离基础设施/恢复门禁的真实双副本备份、
Restore/PITR、连接与蓝绿/回退测试；不对生产执行恢复测试，不降低 Critical 扫描阈值。

`1.25.2-9` 经本地 RPM 查询及后续 CI 扫描确认仍是旧证书，因此未放行。
最终修复采用同一 Vendor Base 的受控证书修补 Image，配方 SHA/Digest 随 Recovery 拓扑绑定，
兼容既有 Host Protocol、回退和最小权限拉取；详见 [`pgbouncer-image.md`](pgbouncer-image.md)。

## 章节改名与受限文章统计

Blog 列表和首页博客各按需发送一次统计请求。Wiki 每组发送一次，目录和总量共享结果。
每个章节只计算本页，整本包含概览和当前可读章节。访问次数为各路径访问次数之和，
同一会话跨页时会多次计入。详情页按总访问次数计算平均时间与跳出率。零值沿用原有隐藏规则。

列表的 `includePrivate` 只表示请求范围。服务端按当前账号会话向 control-api 查询可读文档，
匿名或过期会话只使用公开目录。详情的 `paths` 也与可读目录的精确路径取交集。
只有上游 Umami 路径数据共用 60 秒缓存，用户结果按请求聚合，返回 `private, no-store`。
该权限边界适用于本站文章统计，独立的 Umami 分享页仍遵循其自身访问设置。

登录后，首页博客、博客默认列表和正文的上一篇、下一篇共用可读文章顺序。
文章日期降序排列，同日先按来源更新时间降序，再按源路径升序。
访客正文导航仅使用公开列表的顺序，带锁标题不加入导航。搜索保留服务端相关性排序，
Wiki 的上下章继续按文档内章节顺序排列。

### 维护流程

在 Web 仓库运行只读命令，参数依次为内容仓库目录、旧提交和新提交。例如复现 C++ 的 46 个 R100 改名：

```sh
pnpm exec tsx tools/content/rename-candidates.ts ../tungchiahui_content 27fe5af4b0 9af6ccc1c9
```

工具按 Git 相似度给出候选，使用既有拼音、Wiki index 与 Blog 显式 path 规则。
只在本地复核输出。确认同一篇文章、公开性、目标仍存在且旧路径未复用后，
将批准的公开别名及审批依据加入 `src/content/legacy-aliases.ts`。不要提交私有路径。
多次改名依次登记，加载时解析到最终路由，重复来源和环路会报错。

Web 和 content-worker 均发布成功后，如当前内容提交已同步，使用新版本 CLI 执行
`./site content sync <当前内容仓库完整提交号> --refresh-aliases`。
该选项仍走普通 Content Sync，额外用别名清单摘要区分幂等键。先确认任务完成，
再检查旧链接返回 200、canonical 指向新地址，核对无前缀和四个 Locale 的合并统计。
数据库仅物化目标存在的别名。站点不修改 Umami 历史记录，也不触发付费翻译。
回退 Web 时可保留兼容别名。若需撤销错误指向，修正清单、发布并重新同步，
核查已物化的映射。单纯删除代码中的条目不会清理已写入的历史别名。

## 2026-12 技术文档升级实测

技术足迹和健康中心在各自页面动态加载，导航沿用 ContentLink 的意图预取。普通文章不导入布局库。
图表交互模块只在正文存在图表时导入，布局 Worker 仅在图表接近视口时启动。
详见[维护指南](markdown-extensions.md)。

以下为本地生产构建、一次性测试内容、Chromium 新页面的观测。按成功请求的同源脚本 URL 去重，
对构建文件分别 gzip 后求和，单位为字节。排除 HTML、RSC、字体、图片、接口和第三方请求。
数值用于比较制品体积，实际 HTTP 传输量还受压缩协商和缓存影响。

| 页面 | Next 脚本数 | Next 脚本 gzip | Worker 及其模块 gzip |
| --- | ---: | ---: | ---: |
| 优化前搜索页 | — | 849454 | 0 |
| 优化后搜索页，四种语言一致 | 16 | 278789 | 0 |
| 普通 Blog 或更多页 | 16 | 278789 | 0 |
| 健康页 | 17 | 326129 | 0 |
| 仅含 Mermaid 流程图的 Wiki | 18 | 294940 | 187861 |
| 混合文章，切换标签并滚动到全部四种图表 | 18 | 294940 | 1099828 |

同口径搜索页减少约 67.2%。最后一行是展开并滚动后的累计值。浏览器请求中，普通页面没有
`/markdown-workers/` 资源，流程图页仅启动 `mermaid.mjs`。复测用例为
`tests/e2e/markdown-extensions.spec.ts`。验收时清空缓存并记录 Network 中的模块请求，
注意区分四个入口和它们共享或动态导入的 `lib-*.mjs`。

## 阅读工具与加载范围

列表、文章和搜索分别在 content-list、article-page、search-page 服务端模块。健康、起始页、
音乐管理等交互功能由 deferred-content 按需加载。保留正文直出、首页布局和原有锁定条目规则。
阅读进度基于正文范围。公开博客与 Wiki 可复制章节链接，稍后读按类型和语言各保存最近 40 个公开 ID，
列表从当前页面已有的文档链接解析标题和路由。浏览器禁用存储时不阻断阅读。
图谱支持类型筛选、按书展开、点击相邻主题计数查看交集，仍排除私有文章和项目预览。

验证需覆盖四语言、浏览器返回、复制失败、禁用存储、锚点、无 JS 正文、旧链接与已登录列表。
回滚沿用上一槽，无数据迁移或额外服务。

### Wiki 可见统计

公开目录按 24 ms 窗口合并，每批最多 12 个唯一的 Wiki 摘要键。只在同一请求内分组公开文档，
不跨请求保存结果。含受限章节的目录继续逐组按会话校验。列表滑动与触摸取消会撤销尚未触发
的 120 ms 意图预取。回归覆盖触摸、键盘、无障碍目录、匿名及登录切换与返回定位。
