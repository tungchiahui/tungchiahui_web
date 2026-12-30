# 服务器执行完整发布（ADR 0027、0034）

## 日常开发和发布

开发电脑只需 GitHub 权限及本地开发工具。换电脑后可 clone、开发、测试、push。
提交合并到 main 后，GitHub 执行 ADR 0032 对应的 Quality Gates，构建或复用不可变镜像，发布 GitHub Deployment 元数据。既有 Host Coordinator 校验
成功的 main Push Run 后主动创建幂等 SQLite Deploy Operation。服务器接续任务，开发电脑可以关机。
没有 Ansible、个人 SSH Alias、本地 sudo 或密码窗口参与日常发布。

Web 镜像同时绑定 Service 与 Recovery 各自的 Source SHA 和 Digest。旧镜像缺少组件
Source SHA 时按 Web SHA 解释。服务器先用目标 Recovery
镜像的一次性 deploy-agent worker 执行现有蓝绿 Engine，再收敛固定配置、独立服务和
定时器，重跑内部/公网 Smoke，验证候选执行代码能启动，最后提交完整发布结果。
`./site deploy ... --wait` 要求该 SHA/Digest 的 `hostRelease.status=converged`。
独立 Production Deployment Status Workflow 通过公开精简回执核对相同收敛结果，写入 GitHub Deployment 状态。

人工客户端等待响应失败后，服务器 Operation 可能已经完成。再次运行同一版本时，客户端先读取
Status；只有 Current SHA/Digest、有效 Previous Slot/SHA/Digest、健康的已安装 Executor、无 Pending/未完成 Operation
全部一致，才通过 `GET /api/ops/deployment-receipts/<SHA>/<Digest hex>` 取回 SQLite 中的
真实已完成 Deploy Record。该路由要求原 `infrastructure-operation:read` Capability、绑定
认证/Nonce，并校验完整发布结果。随后匿名检查公网 Version/Health/Ready，并再次检查
Status 未变化，才确认成功。没有记录、版本/执行器不一致、未完成 Operation 或检查失败
均不能确认成功；正在收敛的同版本不会创建重复任务。

此路径只确认同一个 Deployment Engine 的既有结果，保留原失败记录与 Previous Slot，
不重新执行部署、变更权限、改写状态或把 bare Current SHA 当作完成。原引擎仍拒绝直接
重复部署已 Active 的版本。公开检查复用已有三次有界网络重试，且不发送控制面认证头。

Control API 自升级会暂时断开状态查询。每个 GET 仍执行原三次有界连接重试；耗尽后的
已分类瞬时网络/5xx 错误允许等待循环在原总 Deadline 内重新查询同一 Operation，
不创建另一个部署。鉴权/权限拒绝、无效响应和任务 failed/cancelled/needs-attention
仍立即失败，总等待期限保持不变。基础设施演练使用同样的错误分类恢复查询。

系统组件：

- `control-api`：原有认证、授权、幂等与 Operation HTTP，不持有 Docker Socket。
- `tungchiahui-host-release.service`：服务器上的 deploy-agent Host Adapter，领取 Deploy/Rollback。
- 一次性 deploy-agent worker：复用 Compose 的受限身份、挂载、环境与现有蓝绿 Engine。
- 常驻容器 deploy-agent：继续 Backup/Restore/Retention；生产容器关闭 Deployment Polling。
- content-worker：原有内容工作，不增加 Host/Docker 权限。

主机执行器不提供 HTTP 或任意 Shell 接口。只允许固定服务、固定配置与已验证镜像。
所有敏感输入仍来自服务器 `/etc/tungchiahui/.env`，root:root/0600；不进入 CI 或镜像。

## 首次接入现有服务器

这是一次服务器管理员动作。Docker/Compose、systemd 和现有生产拓扑必须可用；
安装入口验证它们，不替换当前 Docker 软件源或升级 PostgreSQL。
先在 main 发布新镜像，暂时关闭 `PRODUCTION_DEPLOYMENT_ENABLED` 以阻止旧部署服务领取任务。
完整 Quality 与镜像必须成功。ADR 0034 的 Main Release 标识检查与发布结果，自动执行关闭时
Payload automatic=false，生产部署状态独立回报。

记录并审核该 SHA 的 Web/Service/Recovery Digest。确认没有正在执行的 Infrastructure
Operation、生产备份可恢复、两 Web Slot 和 PostgreSQL 的原始身份已保存。
网络较慢的首次冷启动，应先在服务器使用其 Registry Read 身份预拉取上述三个精确
Repository/Digest，再执行 Bootstrap；不得把开发机上的镜像或凭据当作正常发布依赖。
下载过程中不要把尚未输出进度误判为死锁。Bootstrap 被中断后，先核对原 Operation、
存活进程和持久 Checkpoint；确认进程已退出后按服务器控制台审计流程 Fence 原 Lease，
再由同一入口 Reconcile/Requeue，保留中断与失败记录。
在服务器管理员控制台执行：

```bash
./site production bootstrap --sha <40位SHA> --web-digest sha256:<64位Digest>
```

服务器上的仓库入口需要本项目锁定的 Node/pnpm。也可使用已验证 Recovery Image 的
`/app/host/node`（Debian 主机二进制）和 `/app/host/host-bootstrap.cjs`，把它们提取到服务器
root-only 临时目录后调用：

```text
<server-temp>/node <server-temp>/host-bootstrap.cjs <SHA> <WebDigest>
```

提取可创建停止的镜像容器并复制固定文件。管理员执行环境需要提供宿主 systemd 上下文。
使用既有 Docker 管理员入口时，须取得 Owner 对具体操作的授权，再用精确 Recovery Digest、
固定 Bootstrap 参数和短生命周期管理员容器执行同一引擎。本轮使用 user 0、Host PID/Network、
宿主根目录挂载，以及 CHOWN/DAC_OVERRIDE/FOWNER/SYS_CHROOT 四项 Capability，执行后清理
临时 Bundle。现场保留镜像 Digest、固定命令、Mount/Capability 和退出结果。
首次读取私有镜像所需的 Registry Read 身份必须在服务器配置，不进入开发电脑或 Actions。
初始化记录并核对 Web Slot、PostgreSQL Image、`.env` 和数据；安装固定 systemd Unit，
保留现有两个 Timer 的启用状态，并切换独立服务到审核的镜像。
完成后检查 `./site status` 中 hostExecutor.installed/healthy，以及四个独立服务的健康与 SHA。
连续运行两次应无配置/服务变更。

恢复 `PRODUCTION_DEPLOYMENT_ENABLED=true`，通过审计配置启用服务器拉取，核对 GitHub
生产回执。首次完整发布
必须验证 Web 和四个独立服务、原 PostgreSQL 容器、定时器与 `hostRelease` 结果。
之后正常发布不需要重复安装或服务器密码。

## 自更新与维护范围

内容变化时更新 deploy-agent 容器和 Host Coordinator。未变化组件复用其经过验证的
Digest，Compose 保持对应容器身份。`hostExecutor.currentSha` 标识发布代际，
`hostExecutor.sourceSha` 标识实际执行代码。稳定 Supervisor 是已安装
Bootstrap Protocol 1；它从 SQLite 的当前 Generation 启动工作代码，升级工作代码不会终止
正在执行的发布。Bootstrap Protocol/systemd 沙箱或操作系统依赖升级属于服务器控制台维护。
新增维护 Operation 的续租/接续类型时，需核对正在运行的 systemd ExecStart 对应 Supervisor
Source SHA。普通 Deploy 只更新代际工作代码。使用已经验收的当前版本，通过原 Bootstrap
在无 active Operation 时完成监督器协议升级，核对 systemd Source 与持续刷新租约，再继续维护。
不得将 `hostExecutor.sourceSha` 当作常驻 Supervisor 的 Source SHA。

镜像仓库认证与 Manifest 获取可能暂时没有进度数据。Host Artifact Pull 使用独立的
120 秒静默等待窗口，并以 10 分钟总时限终止持续无结果的拉取；普通 Docker 操作仍使用
原 30 秒窗口。等待时限不影响镜像 SHA/Digest 校验、Health/Readiness、Smoke 或 Cutover
门禁。获取失败发生在持久 Convergence Checkpoint 之前时，Operation 明确为
`host-release-rejected`，生产运行版本保持可用，可通过同一 Control Plane 重试。

普通 main 发布保持当前 PostgreSQL Image。改变 PostgreSQL/pgBackRest 的宿主挂载配置需要
明确的服务器维护与 Recovery Validation，普通发布会拒绝此类变更。数据库 Expand Migration
仍走原有 Fresh Backup、Blue/Green Compatibility 与 Migration Policy 门禁。
Secret/数据库身份轮换也应按生产配置维护流程执行，不能当作普通代码更新隐式完成。

正常 Deploy/Rollback 的 Host 收敛显式设置 `applyMigrations=false`。Deploy 的完整迁移
已由共享 Web Engine 执行并验证一次。保留版本可能只有较短的
Migration Journal，例如健康数据升级前的 14 项与升级后的 16 项；回滚保留已经执行的
Expand Schema，并继续执行镜像身份、数据兼容性、服务健康和 Smoke 校验。
前向 Web Engine 与独立 Bootstrap 继续执行原有 Migration Policy 和账本校验。

## 分级检查和组件复用

仅文档修改通过文档/源码检查后结束。允许清单内的公开界面修改保留静态、类型、构建、
安全边界扫描、Unit 与完整应用 Integration/E2E。数据库、权限、私有页面、部署、恢复、
依赖及未知路径执行完整 Gate。手动指定 SHA 始终完整验证。既有只读验证 Workflow 每日
UTC 20:00 对 main 执行完整 Foundation、Recovery 和 Migration，包含 Critical 漏洞扫描。
新 push 可取消过时的开发检查与构建，生产部署任务使用单独的不可取消互斥队列。

组件依赖集合来自实际 esbuild 依赖图和显式运行资源，包含锁文件、编译配置、Dockerfile、
迁移和拓扑。输入与已安装版本相同时继续复用该 Source SHA，输入变化时使用集合最后
变更提交。定位已有镜像后验证批准仓库、
精确 Digest 与 OCI Revision。复用后仍执行共享部署引擎的兼容性、备份、健康和 Smoke。

只读组件计划使用现有 production OIDC 身份查询 Executor 状态。首版升级时，旧 Executor
尚不支持独立组件 SHA，继续以本次 Web SHA 构建全部必要组件。成功切换到新 Executor 后
自动启用复用。状态读取失败或无法确认能力时采用同 SHA 构建，恢复镜像仍可发布供维护。
普通备份任务影响部署引擎领取任务的时机，组件复用只检查 Executor 自身的版本和 Pending
状态。GHCR 清理读取所有保留 Web Manifest 的组件引用后再制定删除计划。
长期固定的 PostgreSQL 镜像由数据库维护退役，常规 Web 镜像清理保留这些版本。

## 中断、回退和恢复

Core SQLite Schema 8 保持兼容；同一 Control-state DB 的 Host Component Journal 1 记录
Generation、Previous/Pending、快照与收敛阶段。已有一致快照、age 加密异地复制和 Restore
Drill 同样覆盖这些表；没有引入新的业务持久化或第二个 Deployment Engine。

服务器 Supervisor 持有 30 秒租约并持续续租。新实例接管时先 Fence 旧 Operation，再终止
固定名称的残留一次性任务，按持久 Phase 接续。Deploy 与 Recovery 的 claim 在同一事务中
互斥。候选启动或收敛失败时用保留 Web Slot 回退并恢复非敏感配置和独立服务，不撤销
Expand Migration、不覆盖 `.env`、不删除数据库或备份。

`host-release-recovery-required` 表示自动回退未通过，必须在服务器控制台检查原 Operation
与审计，保留现场和证据。禁止删除失败记录或编造可恢复备份。公网控制不可达时依旧使用
授权的服务器控制台调用同一恢复 Engine，现有 Break-glass 审计要求保持有效。

### 受控 Host Release 恢复

当原 Operation 为 `failed` / `host-release-recovery-required` 且持久 Checkpoint 为
`compensating` 或 `reverted` 时，使用仓库内的服务器控制台入口
`host-recovery.cjs`。该入口要求 Web 已恢复到 Checkpoint 的基线版本，Host Runtime 的
Current/Previous/Pending 也必须匹配。它创建一个新的、排他的 `server-migration` Operation
（`action=host-release-recovery`）记录受控恢复：

1. 校验原 Operation 的失败状态、Checkpoint 阶段、Active Web SHA/Digest、Host
   Runtime Current/Previous/Pending 与 Checkpoint 完全一致；任一漂移即拒绝。
2. 取得排他 Operation Lease 后再次校验基线，拒绝校验与领取之间已完成其他发布的现场。
   Web 仍在失败目标、切流 Pending 或 Host Generation 漂移时，入口拒绝执行，保留证据
   供服务器控制台按既有 Deployment/Recovery Engine 单独处理。
3. 用 Checkpoint 的固定文件与镜像重新收敛 Host，但显式关闭 Migration：
   `applyMigrations=false`。目标 Release 的 Expand Migration 已记录在
   PostgreSQL，恢复旧镜像时不得重放其较短的 Journal。
4. 若 PgBouncer/OpenResty 进程启动时间早于其配置文件最后替换时间，则强制 Rebind，
   确保运行中的进程确实加载了恢复后的配置；否则不无谓重启连接池或代理。
5. 复核固定 Convergence 字段、服务健康、配置文件与进程代际，并调用同一个
   Release Job 的 `verify` Smoke。
6. 追加 `host_release_recovery_verified` 审计事件到原 Operation，并以
   `host-release-recovered` 完成恢复 Operation；原失败记录与 Checkpoint 保留为审计证据。

首轮恢复失败后，可在重新核对现场后重试。成功重试的 Operation 同样作为完成凭据，重复
执行会校验固定收敛基线并复用该凭据。过期任务经 Reconcile 进入 `needs-attention` 后，
管理员必须先确认原恢复进程已退出及无残留执行，再允许入口重新排队并领取新的 Fence。
恢复结果中的 `webRestoredByEngine=false` 表示该入口只完成基线上的 Host 收敛。

恢复使用当前已审核的 Provision 代码，因此会在缺失时创建受管的
`${TUNGCHIAHUI_DATA_ROOT}/health-data` 目录（空目录，root:runtime-group，2750）。
这是下一次 S400 发布所需的固定挂载源，不是业务数据回滚；恢复结果通过
`preparedHealthDataDirectory` 如实记录。

服务器控制台执行（Recovery Image 必须是已通过 CI 的不可变 Digest）。先运行只读
`--check`，确认 `convergenceDifferences`、`topologyRebindPlan`、`webRollbackRequired`
与 `healthDataDirectoryPresent` 符合预期；该模式不初始化/Reconcile Control-state、
不创建 Operation、不写审计、不修改 Host：

```bash
sudo docker pull ghcr.io/tungchiahui/tungchiahui_web-recovery@sha256:<digest>
sudo docker create --name tungchiahui-recovery-artifact \
  ghcr.io/tungchiahui/tungchiahui_web-recovery@sha256:<digest>
sudo install -d -m 0700 /root/tungchiahui-host-recovery
sudo docker cp tungchiahui-recovery-artifact:/app/host/node /root/tungchiahui-host-recovery/node
sudo docker cp tungchiahui-recovery-artifact:/app/host/host-recovery.cjs \
  /root/tungchiahui-host-recovery/host-recovery.cjs
sudo docker rm tungchiahui-recovery-artifact
sudo /root/tungchiahui-host-recovery/node \
  /root/tungchiahui-host-recovery/host-recovery.cjs \
  <original-operation-id> /etc/tungchiahui/host-runtime/settings.json --check
```

确认后去掉 `--check` 执行受控恢复。恢复成功后，先只读核对恢复 Operation 结果、
原 Operation 审计、两个 Slot 与备份新鲜度，再通过正常工作流部署目标 main SHA。
恢复本身不会安装新的 Host Generation；新的 Coordinator 仍在下一次正常发布收敛成功后提交。

`./site status` 报告 Host Executor 的版本和租约健康。安装后租约失效会使 deploy-agent
健康检查降级；现有观测和健康检查能够发现执行器停止。


## 首次迁移的旧网页回退

首次 Bootstrap 在同一 SQLite 记录管理员审计过的原 Web SHA/Digest。该版本可能没有新的
Service/Recovery Manifest Label。回退至这个准确的保留 Slot 时，仍调用同一蓝绿 Engine，
保留已安装的独立控制/恢复服务与 Host Adapter，结果明确标记 `retained-web-restored`，不冒充
旧 SHA 的完整镜像集合已收敛。后续具有完整 Manifest 的版本仍执行整套服务与执行器回退。
这是首次迁移的兼容边界，不增加第二个蓝绿流程，也不撤销数据库 Expand Migration。

## 发布失败诊断（兼容旧版 Host Coordinator）

当 GitHub Actions 只显示 `Full release failed at web-engine` 时，可先检查服务器
`journalctl -u tungchiahui-host-release.service` 中的 `host_release_failed` 事件。
旧 Host Coordinator 可能在读取日志之前删除失败的容器。因此新候选版本
`release-job` 会在现有 Control-state SQLite `control_audit_events` 中追加
`release_job_diagnostic` 审计事件。仅有效的 Operation 租约持有者可追加，
保存脱敏错误类型、信息及阶段，不改变 Operation 状态或租约。
Host Coordinator 升级后也会在删除容器前解析结构化错误，忽略其余原始容器输出。

在服务器控制台只读查看失败 Operation（以下使用默认 dataRoot，需安装 sqlite3）：

```bash
sudo sqlite3 -readonly /var/lib/tungchiahui/control-state/control.db \
  "SELECT created_at, details_json FROM control_audit_events \
   WHERE operation_id = '<operation-uuid>' AND event_type = 'release_job_diagnostic' \
   ORDER BY event_id DESC LIMIT 3;"
```

如果没有此事件，可能是旧版一次性容器、启动前异常或诊断审计失败。
请依据实际诊断检查迁移兼容版本、备份、镜像、网络或 Smoke Test，
不要绕过数据库迁移和回滚门禁。

## 发布前源代码兼容性预检查

Main Release 的生产部署 Job 在调用 Deployment Engine 前，运行
`tools/deployment/release-preflight.ts`。它只读控制面当前 SHA，并使用 Git 中两版
Migration Journal 与镜像 Dockerfile 能力标记做保守兼容性筛查。

如果当前版本不支持待新增的 `0014_private_body_measurements`，Job 提前拒绝发布，
并提供 `416fb9501f70ba1da6dd7e482564eda20a0a5192` 的过渡发布方法。
该检查不会直接更改服务器状态。历史兼容 SHA 白名单仅用于验证已有审计的桥接发行版，
新版本使用镜像能力标记。

此检查依据 Git 历史预测版本兼容性，无法取代 PostgreSQL 实际迁移记录、可恢复备份
或 Deployment Engine 的最终门禁。高风险迁移仍需人工确认过渡版本已上线。

## 2026-11-12 Host Action 脱敏诊断

完整 S400 的 Operation `c6dee55b-ee63-4e7a-a14f-bc92ac7278c9` 在
`converge-services` 失败，自动补偿停在 `compensating`，状态仍为
`host-release-recovery-required`。蓝色隐私兼容版是记录中的 Active。

新 Host Coordinator 对 Compose 故障仅报告受控子命令、退出码、错误类别、
白名单服务名；不转发原始 stdout/stderr、命令参数或环境值。失败和补偿错误
分别追加 `host_release_execution_failed` 与 `host_release_compensation_failed`
审计事件。审计写入失败也单独记录脱敏告警。

只读查看新版本追加的诊断（旧已失败 Operation 不会自动生成该记录）：

```bash
sudo sqlite3 -readonly /var/lib/tungchiahui/control-state/control.db \
  "SELECT created_at,event_type,details_json FROM control_audit_events
   WHERE operation_id='c6dee55b-ee63-4e7a-a14f-bc92ac7278c9'
   AND event_type IN ('host_release_execution_failed','host_release_compensation_failed')
   ORDER BY event_id;"
```

**代码诊断修复不能自动恢复已经失败的生产 Operation。** 应先验证 Active Web、
实际数据库迁移、备份及现有配置，再由受控恢复机制根据持久 Checkpoint 恢复。
禁止直接修改 SQLite phase、强制切换 Green、跳过健康检查或盲目重跑发布。

### 避免无谓的依赖服务强制重建

旧实现把 `compose.yaml` 的任意变化当成 `--force-recreate pgbouncer/openresty` 的理由，
包括仅针对 Content Worker 的 S400 挂载修改。这样可能中断正在使用 PgBouncer 的连接。
新实现仅在 `pgbouncer.ini` 或 `openresty.conf` 文件被原子替换时强制重建相应服务；
仅 Compose 变更仍调用 `docker compose up --wait`，由 Compose 根据每个服务自身
的配置差异决定是否重建，Health Gate 不变。

### 2026-11-12 生产只读诊断结论

- 失败目标 `269129479` 的 `compose.yaml` 为 `content-worker` 新增
  `${TUNGCHIAHUI_DATA_ROOT}/health-data` 只读 Bind（`create_host_path: false`），
  而当时运行的 `3fedee1b` Host Coordinator 尚未创建该目录。独立服务收敛在
  `content-worker` 挂载处失败；兼容版本身不需要该挂载。
- 旧实现因 `compose.yaml` 变化强制重建 PgBouncer/OpenResty。PgBouncer 停止导致
  Content Worker 连接中断（与 20:31:32 的 `Connection terminated unexpectedly` 一致）；
  OpenResty 于 20:31:39 载入目标配置。独立服务未被重建，仍运行兼容版镜像。
- 自动补偿的 Web Rollback 成功（12:31:47），随后 `restoreHostConvergence` 用
  `3fedee1b` 旧服务镜像再次运行 `database-migrate`。PostgreSQL 已由目标 Release 记录
  16 条 Migration，而旧镜像 Journal 只有 14 条；Runner 以
  `Migration journal mismatch` 拒绝，补偿停在 `compensating`（12:31:50 结束）。
- 补偿在失败前已把四份配置恢复为 Checkpoint 内容，因此磁盘文件 MATCH；但
  `openresty-topology.sha256` 仍是目标指纹，OpenResty 进程仍持有目标配置。
  `health-data` 不存在；独立服务与 Web 仍是兼容版镜像；数据库 16 条 Migration 已完成。
- 修复后补偿与恢复均不重放旧镜像 Migration；按进程启动时间与配置 mtime 检测过期
  运行配置并定向 Rebind；`host-recovery.cjs` 提供不修改原 Operation 的受控恢复。

### 2026-11-13 实际恢复与发布结果

- 只读 `--check`：`checkpointPhase=compensating`、`convergenceDifferences=[]`、
  `webRollbackRequired=false`、`topologyRebindPlan={openresty:true,pgbouncer:false}`、
  `healthDataDirectoryPresent=false`，与现场诊断完全一致。
- 受控恢复使用 Main Release `43266852066` 构建的 Recovery Image
  `sha256:c19f54577beea6db3aa2879d8ca6f3c8fcc949f2865c1899ad6d7fb6e20b3ee1`
  （OCI revision `b41320057`）。恢复 Operation `9d0c08fc-65f1-4f93-bf28-45b19516999e`
  以 `host-release-recovered` 完成：`convergenceVerified=true`、
  `webRestoredByEngine=false`、`openresty` 已 Rebind、`pgbouncer` 未重建、
  `health-data` 已创建；原 Operation `c6dee55b...` 仍为
  `failed/host-release-recovery-required`，Checkpoint 仍为 `compensating`，
  仅追加 `host_release_recovery_verified` 审计。
- 合并提交 `b4132005798f66e5464f3c8adb4d5bbc52f7ccc4` 的 Main Release
  `43271881580` 全部 Job success。公网 `/api/version` 返回该 SHA、slot=green；
  Deployment Runtime current 同上、previous/last=`3fedee1b`、无 Pending；
  Host Executor current 同上、previous=`3fedee1b`；四个独立服务与 web-green 均为
  新 SHA，web-blue 保留 `3fedee1b`；PostgreSQL 镜像未变；`hostRelease.status=converged`。
- 数据库仍为 16 条 Migration；匿名 Health API 返回 401/403；content-worker 只读挂载
  `health-data` 且 `HEALTH_SYNC_ENABLED=false`；备份双副本 fresh，Timer 正常。

### 2026-11-13 增量发布失败评估

Main Release 的红色结果同时包含上线前拒绝、实际部署失败及故意关闭部署后的结果检查。
判断影响时先看具体失败 Job、Operation 和完成 Receipt。

- `43187645721` 在 TypeScript 检查失败，`43171944587` 在格式检查失败。此类问题应由
  本地 Gate 或发布前的验证分支捕获。main 作为开发中间检查点会反复启动整套发布流水线。
- `40189143024` 的扫描报告 Next.js Critical 漏洞，`43168632965` 报告 OpenResty 基础
  镜像中的 Brotli Critical 漏洞。此类失败包含与新功能无关的依赖维护工作，应提前扫描和
  修补固定镜像。任何漏洞例外都需要明确的适用性依据与审核。
  普通发布保留当前 PostgreSQL Image，而 CI 扫描候选构建的 PostgreSQL Image。
  生产验收还需核对实际运行 Digest 的扫描结果，确认安全修补的激活情况。数据库镜像
  维护继续执行单独授权与 Recovery Validation。
- `43197875132` 在健康数据兼容预检拒绝，保护尚未升级的旧版隐私与回滚能力。
  兼容性和目标 Host 资源需求应尽早检查，并在首次状态修改前复核。
- `43214600338` 对应实际 Host 收敛与补偿失败。新目录必须兼容当前已安装的
  Coordinator，回归测试须覆盖相邻版本不同 Journal 的升级和完整回退。
- ADR 0027 的同 SHA 完整收敛会使普通功能发布同时更新独立服务与执行器。
  组件独立版本、保持已验证组件 Digest 的方案值得评估，需要新的明确架构决策，
  并继续使用同一 Deployment Engine、不可变 Manifest 和完整验收。

保留 Owner 权限、Secret 边界、Migration 兼容性、新鲜可恢复备份、镜像身份及
Health/Smoke 门禁。改进重点是提前发现问题、减少每次发布触及的组件、验证失败恢复。
Workflow 与生产配置调整须按 Owner 的逐项授权执行。

本地测试准备阶段曾下载 age 遇到一次 TLS 中断，复测同一 19.4 MB 文件在 Host/Bridge
网络均成功，耗时约 19/15 秒。下载步骤可采用有界重试与连接/总时限，并继续验证固定
SHA-256，降低瞬时网络错误导致的整轮失败。


## 自动拉取首次安装与暂停

首次使用已发布精确版本执行原 `./site deploy <sha> --image-digest <digest> --wait`，核对完整
Host 收敛结果，再通过相同 Operator 凭据启用拉取。

```sh
./site release-pull enable --confirm RELEASE-PULL-PRODUCTION --reason 'Enable verified server release pull'
./site release-pull disable --confirm RELEASE-PULL-PRODUCTION --reason 'Pause automatic release intake'
```

返回的是受审计配置 Operation。通过原 Operation 状态确认 `completed/release-pull-configured`。
默认关闭，SQLite 持久化开关。签名 `./site status` 的 `releasePull` 返回开关、下次检查时间和最近阶段。Supervisor 中断后接续配置操作。暂停后已领取任务继续自身
生命周期。生产维护、恢复和 needs-attention 状态会阻止创建新的自动部署。

Main Release 绿色代表质量与制品发布成功。部署结果在 GitHub Production Deployment 中显示，
独立状态 Workflow 每十五分钟和发布后复核，暂时无法联网时保持 pending，实际失败标 failure。
可手动运行该 Workflow 重新核对，或用原签名入口查询详细状态。公开回执仅含版本身份。
服务器对固定 main Run、精确 Digest/Revision 与幂等 Operation 的校验见 ADR 0034。

## 腾讯云镜像副本

在腾讯云容器镜像服务中选择中国香港，创建 `tungchiahui` 命名空间及下列镜像仓库。

- `tungchiahui_web`
- `tungchiahui_web-service`
- `tungchiahui_web-recovery`
- `tungchiahui_web-postgres`
- `tungchiahui_web-pgbouncer`

在 GitHub 仓库 **Settings → Secrets and variables → Actions** 中设置两个 Repository secrets
`TCR_USERNAME`、`TCR_PASSWORD`，使用能推送到上述仓库的身份。在 **Variables** 新建
`TCR_SYNC_ENABLED=true`。默认域名为 `hkccr.ccs.tencentyun.com`。使用广州时将 Repository
variable `TCR_REGISTRY` 设为 `ccr.ccs.tencentyun.com`，并在该地域配置对应仓库及凭据。

启用后下一次有镜像产物的成功 Main Release 会触发 **Sync verified release to Tencent Cloud**。
也可以在主分支手动运行该工作流，`release_run_id` 填拥有镜像清单制品的 Main Release 的 run ID。
同步工作流按组件和 Digest 复制，重跑可复用已同步镜像。历史版本可由管理员按 GHCR
发布记录和已验证的组件 Digest 单独补传，现有旧镜像继续可从 GHCR 回滚。

公开香港镜像可以直接使用默认匿名拉取。旧的生产 `.env` 若尚无 TCR 配置字段，
升级后自动使用香港 TCR 优先、GHCR 回退。若曾显式将 `TUNGCHIAHUI_TCR_REGISTRY` 设为空，
删除该配置行可恢复默认行为。

若使用私有仓库或需要覆盖默认地域，先确认生产当前版本支持镜像选择，
且可回滚代际识别 TCR 配置字段，再编辑服务器原有的 `/etc/tungchiahui/.env`。

```dotenv
TUNGCHIAHUI_TCR_REGISTRY=hkccr.ccs.tencentyun.com
TCR_PULL_USERNAME=anonymous
TCR_PULL_PASSWORD=anonymous
```

当五个镜像仓库均可匿名拉取时，两项固定的 `anonymous` 表示公开拉取模式，服务器不会将它们
作为凭据发给 TCR。这对值可以由上一代配置校验器读取。私有仓库使用单独的拉取账号和密码替换
两项值。常驻 Host Coordinator 每轮重新读取 `.env`。
启用 TCR 的新自动发布会等待约三分钟，再尝试从 TCR 准备完整运行镜像集合。
获取窗口最长五分钟，TCR 缺少镜像、获取失败或不支持镜像选择的旧版本会使用 GHCR。
用 Host Coordinator 日志中的 `host_release_registry_selected` 或 `host_release_registry_fallback`
确认实际选择，再核对原有生产回执和运行容器的仓库引用。选定 TCR 时会切换 Digest 相同的
独立组件引用，回退 GHCR 时会复用 Digest 相同的组件。控制该行为的 Host Coordinator
由前一次发布安装，因此从旧版过渡时用下一次有制品的新发布确认引用。PostgreSQL 仍通过
[数据库镜像维护](postgres-image-maintenance.md#受审计入口与生产授权清单)切换。
暂停 TCR 可以在服务器显式设置空的 `TUNGCHIAHUI_TCR_REGISTRY=`，
并在 GitHub 将 `TCR_SYNC_ENABLED` 设为 `false`。

## 并行验证

verify/ 下的分支运行独立只读验证工作流，不触发制品发布。基础设施与恢复测试分别在全新 runner
构建自己的隔离测试镜像，均通过后完整门禁才放行。每日同样执行这两项。主发布保持既有分级策略，
语言目录按真实小写路径匹配。component_plan 区分允许复用、来源是否改变与远端镜像存在性。
记录各阶段耗时，分别核对 GitHub 发布、镜像副本和服务器部署回执。回退需一并还原工作流和门禁策略。

### 回执观察与组件判定

观察客户端区分 http、timeout、network 和 invalid-receipt。记录耗时、HTTP 状态和受限长度的
数字 eo-log-uuid，保留字符串精度，不输出响应正文。有效回执区分 failed、cancelled 和
identity-mismatch，继续核对四个组件身份。控制客户端对只读 GET 遇到的 522 最多追加一次
带随机退避的尝试，写请求不因 522 重试。已失败的操作仍由运维人员审阅。

组件比较只在其他输入完全一致时忽略既有六个无输出验证任务的 steps 与 timeout-minutes
变动。构建命令、全局设置、未知任务和验证汇总继续影响组件身份。缺失历史或无法解析时
沿用完整路径判定。保留镜像 Digest 与 OCI Revision 验证。此规则不改变质量门禁或工作流权限。

### 发布磁盘预检与过期任务

首次执行新 Deploy 时，Host Coordinator 在拉取前检查配置、数据目录及生产 Docker Root
所在文件系统的非保留空间与 inode。剩余空间不足 4 GiB、可用比例不超过 10% 或可用
inode 不超过 10% 时，以 `disk-preflight` 拒绝并保留原槽位。剩余比例不超过 25% 时
记录 `host_release_disk_pressure`。已持久化 Checkpoint 的接续和回滚不受新增门槛拦截。
预检在新 Coordinator 安装后的下一次发布生效。阈值是安全余量，无法预测下载期间的其他写入。
操作员先按 Runbook 检查容量与清理计划，恢复空间后再审阅失败 Operation 并决定是否重试。

若 Agent 在每日保护租约过期前重启，空闲且启用恢复轮询的 deploy-agent 每分钟按
SQLite 事务、原租约到期时间及 Fence 对账，仅接续过期的 daily-protection。其他恢复和
部署仍走各自原有流程。检查原 Operation 的租约过期审计、接续及各组件 Checkpoint。
上线前在隔离环境验证未到期和 Restore 租约不受影响、过期任务可接续、旧 Fence 被拒绝，
并执行原有完整 Recovery 演练。生产核对最新有效备份的完成时间与当前副本策略，不手工改库。
