# Markdown 扩展维护指南

[写作手册](markdown-authoring.md) · [数学公式](markdown-math.md) · [架构决策](../decisions/0040-markdown-diagram-workers.md) · [阅读性能](reader-performance.md)

## 解析、同步与缓存

1. `src/content/remark-containers.ts` 为 micromark 注册独立行标记，保留 mdast 文本和源偏移。围栏和公式仍由原解析器消费。`src/content/markdown.ts`、`src/i18n/content-markdown.ts`、`src/translation/segmentation.ts` 和 `src/web/markdown.ts` 使用同一语法。增加标记时一并更新 `extensionText`、受保护的字面量及翻译测试。文章摘要和搜索保留可阅读文字，去掉控制符，代码示例保持原样。
2. OpenCC 仅转换正文文本。英文语义分块可翻译面板和折叠标题，标记及组名受保护。代码、URL 和公式仍走原保护规则。内容同步只导入 Git 记忆，缺失时回退原文。没有新增同步任务、数据库迁移或在线翻译请求。结构改变的段落在下次内容物化时重新校验，旧搜索投影可通过现有 reindex 作业重建。
3. `src/web/article-markdown.ts` 负责选择文章语言和锚点来源。服务端先执行 GFM、数学、语种转换和 remark-rehype，丢弃作者 HTML。rehype-sanitize 仅增加内部 `md-marker`。GFM 已生成 `user-content-` 前缀，避免再次加前缀破坏脚注来回链接。KaTeX 仍禁用信任模式。`src/web/markdown/containers.ts` 在同级节点中配对容器，使用固定标签及文本节点输出。不要将作者字符串拼进 HTML。
4. `src/web/markdown/code.ts` 在清洗后读取有限的围栏元数据、校验行号区间和语言别名。图表不做语法着色，保留源文本。Shiki 按需载入语法和双主题，官方 transformers 生成行类。代码复制从展示文本获取，行号及增删标记由 CSS 绘制。目录和标题继续沿用原锚点、序号和路由规则。
5. `src/server/cached-markdown.ts` 的键为 `rendered-article-gzip-v3`、Locale、规范路径、原文与本地化正文组合的 SHA-256。保留原路由 Tag 及 gzip 缓存。列表摘要键为 `public-document-summaries-v2`，保留内容类型 Tag 和可见性版本。更改 HTML 或摘要语义时递增相应版本，避免已同步文章继续返回旧表示。读取时不请求图表依赖。

## 浏览器交互和生命周期

`article-reader.tsx` 在客户端挂载既有 HTML，按文章创建 AbortController。`src/components/markdown/controls.ts` 复用现有代码样式，`tabs.ts` 处理 ARIA、方向键、同组选择和隐藏标题定位。无脚本时所有面板可见。图片继续使用原预览组件。图表和代码需要保留交互、滚动和焦点，因此使用共享原生 dialog 移动原节点，关闭后还原，不复制 SVG ID。

存在代码块时才加载 `toolbars.tsx`。工具栏通过 React Portal 挂载到原有代码块，复用 Lucide 与 Base UI Menu。普通菜单挂载到 body，全屏菜单挂载到当前 dialog。CSS 根据容器宽度在 620 px 切换紧凑布局。偏好键 `reader.code.wrap` 只记录换行开关，不保存源码或选区。`lines.ts` 通过事件委托管理交互行号，数字通过伪元素呈现。复制、下载和折叠统计使用增强前的源码。仅在显示行号时为每行生成按钮，上限 10000 行。

仅当正文包含渲染围栏时动态导入 `diagrams.ts`。IntersectionObserver 提前 250 px 调度，隐藏的面板或折叠内容显示后才参与布局。监听根主题 class，只刷新可见图表，代次检查丢弃旧结果。普通页面滚轮保留上下滚动，全屏内才拦截滚轮和触控手势。路由切换或 Strict Mode 清理会断开观察器、移除事件、终止 Worker 并还原 DOM。分组同步只保留当前阅读器生命周期内的选择。

`engine.ts` 按格式串行排队，单项启动后 12 秒超时会销毁对应 Worker，后续任务可以重建。相同文章和主题下保留已有图形，不在全站维护无限缓存。主题变化时 Mermaid 只在实际主题改变后重新初始化。四种格式没有共享可写的图表全局状态。

## 构建与安全边界

`pnpm dev`、`pnpm build` 和本地开发镜像都会执行 `tools/web/build-diagrams.ts`。编辑 Worker 后可单独执行 `pnpm exec tsx tools/web/build-diagrams.ts` 并刷新页面。`public/markdown-workers` 由构建生成，排除在 Git、Docker 输入和 Tailwind 扫描之外。生产 Web 镜像从构建阶段复制 public。排查 404 时先确认使用的是包含该目录的同一份制品。

- `next.config.ts` 给 Worker 响应设置 `default-src 'none'` 和仅同源模块策略。只有 `/markdown-workers/graphviz.mjs` 增加 `wasm-unsafe-eval`。OpenResty 保留该路径的上游策略。不要给页面或其他 Worker 增加动态执行权限。图表不需要 CDN、外部脚本或第三方字体。
- Mermaid 限制语法头、链接、初始化、行数、边数和布局工作量。Graphviz 只调用嵌入 WASM 的 dot，拒绝文件属性、HTML 标签和外部引用。WaveDrom 只引入纯渲染入口和内置皮肤，先用 JSON5 解析再用严格 Zod 对象校验，禁用 JIT。Vega-Lite 限制内联数据、标记、图层及规模，禁用 loader，Vega 仅使用 AST 和 vega-interpreter。构建时隔离不需要的 CSV 行编译、表达式编译及 Zod 动态编译路径。升级包时复查构建过滤规则。
- `src/diagrams/worker.ts` 复核消息、树深、节点数、原型键、数值和输出。源码上限 65536，SVG 上限 200 万字符。单个 Worker 可以停止耗时计算，浏览器未提供每个 Worker 的独立硬内存配额，因此还需在调用布局库前限制输入。具体格式限制见手册。
- `svg.ts` 拒绝实体和无效 XML，通过 DOMPurify、SVG 标签与命名空间检查、样式和 URL 过滤，只允许本地片段引用。最多 16000 个后代元素，视框单边最多 20000，面积最多 4000 万。Vega 用文本节点构造原生 title 提示，不接受自定义 HTML。导出的 SVG 和用于栅格化的图片均来自清洗结果。PNG 受尺寸和像素预算限制，下载临时 URL 会回收。
- 出错时保留源码和本地化状态，无需改变健康检查。排查先看浏览器网络、Worker CSP、输入限制和状态。服务端沿用 `markdown_highlight_failed` 与 `markdown_math_render_failed` 事件。浏览器图表错误就地显示，不上传源码、生成图、原始错误或带锁文章内容。

## 注册新格式

1. 在 `src/diagrams/formats.ts` 增加内部名称及小写别名，检查重复标识。服务端围栏、加载器和构建入口共用此表，禁止从文章构造模块路径。
2. 添加 `src/diagrams/<名称>.worker.ts`。使用 `serve`，接收 `source`、`dark`、`id`，校验后返回独立 SVG 字符串。对格式专有预算、主题、非 ASCII 标签、未知字段和资源释放负责。默认走隔离图片分支。只有明确需要时才扩展输出策略。
3. 调整交互时使用 `messages/*` 的 Markdown 命名空间，沿用 `src/app/markdown.css` 和站点色彩变量。非图表语法优先在现有 remark、rehype 或代码元数据阶段实现，保持无脚本降级。
4. 更新作者手册、缓存版本与测试。新依赖随 pnpm 锁文件更新。未支持的格式保持原代码块，不预装运行时。

## 验证与回滚

- 单元测试覆盖解析、翻译、摘要、搜索、缓存和危险 SVG。`tests/fixtures/markdown-extensions.ts` 只进入可丢弃的同步测试数据。`tests/e2e/markdown-extensions.spec.ts` 还直接读取作者手册里的围栏，用真实 Worker 运行示例。
- 运行 `pnpm run site:check`、`pnpm run test:unit`、`pnpm run test:migration`、`pnpm run test:integration`、`pnpm run test:infra`、`pnpm run test:recovery`。在本地生产构建上检查请求路径、图表导出、暗色切换、手机横向滚动、分组与无脚本模式。不要连接生产数据执行测试。
- 回滚时使用既有完整版本回滚流程，同时还原 Next、Worker、消息和代理策略。旧缓存键独立，数据库和原始 Markdown 无需降级。发生渲染回归时保留原文，不批量改写内容仓库。
