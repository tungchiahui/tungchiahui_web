# 个人健康中心的本地验证和发布

`/health` 面向站主展示 S400 身体测量、小米运动健康的能量与步数、可按日期和类型筛选的运动、心率和睡眠，以及网站饮食记录。原有减重入口从旧地址跳转，现有测量、图表、目标和饮食计划仍遵守站主权限。

## 体重里程碑口径

「每公斤用时」默认从 2026 年 11 月 5 日开始，可在看板选择其他起始日期。摘要和明细从所选日期当天或之后的第一条有效实测算到最新有效实测。总用时是两条记录相隔的北京时间自然日数，实际净减重是两次实测体重的差。参与统计的记录必须有体重且未被排除。

- 实际平均减重用时以净减重公斤数作分母，单位为天/kg。平均跨档用时以起止体重的净整数档差作分母，单位为天/档。分母没有净下降时，对应均值留空。
- 明细从某个整数体重档首次实测起算，到首次实测进入更低档为止。回升期间继续计时，曾经到过的档不重新计时。跳过一档或多档时显示合计用时，标记降入更低档之前缺少实测的中间档。同一自然日跨档记为 0 天，距离下一档的区间尚未完成时显示「进行中」。

## 采集

S400 沿用 ADR 0031 已经入库的测量，活动采集服务只读取小米。来自小米的数据使用 `mifit 0.4.0`，依次读取卡路里、步数、运动、心率和睡眠。采集不读取云饮食明细，小米的摄入字段也不进入计算。GPS 不在采集范围内。

运动记录在读取时用 [小米运动类型规格](https://miot-spec.org/miot-spec-v2/instance?type=urn%3Amiot-spec-v2%3Adevice%3Awatch%3A0000A07C%3Amiwear-p65%3A1) 补全已采集的代码，包括健走（2）和徒步（15）。未确认的代码仍可分别筛选。下拉选项来自已同步的记录，旧记录会自动显示新标签。

日期使用北京时间。定时任务每 6 小时读最近 7 天。首次回填可以在同一次发布读取最近 90 天。读取更早的小米历史时用独立、不重叠的 90 天窗口。回填读到的数据依照数据种类和外部时间标识更新，重跑不会产生重复记录。每个数据来源单独校验，单项失败继续保留已入库数据，任务返回非零并在 systemd 日志中留下来源和结果。日志只包含状态和记录数。S400 同步时间继续由原来的页面展示。

固定餐按北京时间每天计算。保存新的固定餐以当天为生效日期，移除当天修改会恢复本日固定餐，单日跳过只影响选定日期。无餐次记录时摄入留空，明确填写 0 kcal 则参与计算。热量缺口以当日已记餐次数计算，今日标为暂估。

热量收支图同时显示估算总消耗、静息消耗、活动消耗、已记摄入和估算热量缺口。单日心率默认加载北京时间的昨天，昨天缺失时显示当前范围内最近一个有记录的日期。健康活动图支持鼠标悬停、触屏点按和横向滑动查看读数，也可用日期选择器和单日心率的时间滑杆操作。

## 本地发布包

在已审查提交上运行以下命令。服务器使用 amd64，镜像按构建出的不可变 ID 加载。

```bash
health_sha="$(git rev-parse HEAD)"
docker buildx build --platform linux/amd64 --load \
  --build-arg "SITE_DEPLOYMENT_SHA=$health_sha" \
  -f ops/health/collector.Dockerfile -t "tungchiahui-health-sync:$health_sha" .
docker image inspect --format '{{.Id}}' "tungchiahui-health-sync:$health_sha"
docker image save "tungchiahui-health-sync:$health_sha" -o "tungchiahui-health-sync-$health_sha.tar"
```

## 维护操作

以下生产步骤需要站主事先授权。发布前确认上一代 Web 与控制服务版本、当前备份及目标镜像 ID。

1. 按现有 GitHub 质量门禁和服务器蓝绿流程发布审查过的提交，由现有数据库迁移器执行 `0016_health_activity`。确认独立 `control-api` 已切到目标服务镜像并通过探针。旧版 Web 可以继续读取既有表。
2. 只对生产应用 PostgreSQL 执行 `ops/health/writer-grants.sql`。用 PostgreSQL 的 `\password site_health_writer` 或同等安全输入方式设置随机密码。在根用户持有的 `/etc/tungchiahui/.env` 中设置 `HEALTH_SYNC_DATABASE_URL`、已加载镜像的 ID `HEALTH_SYNC_IMAGE`。确认两项配置通过既有配置校验。采集连接使用 Docker 私网的 `postgres:5432`。
3. 将采集 Compose 安装到 `/etc/tungchiahui/health/compose.yaml`，在 `/var/lib/tungchiahui-health/mifit` 创建 UID/GID 10007、权限 0700 的小米会话目录。将已校验的采集镜像导入服务器。由站主在可信终端执行以下交互登录并确认二维码。

   ```bash
   docker compose --env-file /etc/tungchiahui/.env \
     -f /etc/tungchiahui/health/compose.yaml run --rm \
     --entrypoint /opt/mifit/bin/mifit collector login
   ```

4. 首次回填同一次上线的全部授权指标。用北京时间选起止日期。先用当前 7 天确认各域正常，再按剩余日期回填更早日期。这样不会在失败时把原有已同步日期丢掉。

   ```bash
   docker compose --env-file /etc/tungchiahui/.env \
     -f /etc/tungchiahui/health/compose.yaml run --rm -T collector --from YYYY-MM-DD --to YYYY-MM-DD
   ```

5. 安装 `ops/health` 下的 service 和 timer 到 systemd，执行 `daemon-reload` 后启用定时器。查看定时器和一次采集的记录数。验证旧地址及其地区化路径跳转、访客接口拒绝、站主能看到全部面板、运动筛选和饮食保存。需要验证生产记餐时使用站主提出的真实值，或先征得同意再创建和清理测试记录。

健康中心的睡眠趋势可在总时长和四条分期小时曲线之间切换。分期图例可以筛选曲线，
缺测保持断线。选定日期后，每次睡眠使用独立时间轴展示深睡、浅睡、快速眼动和清醒。
总时长沿用小米已记录的实际睡眠时长。

站主可在「数据管理」下载完整健康 JSON（V2），其中包含已入库的历史数据和当前健康
计划。「导出身体测量 JSON」提供可预览导入的 V1 身体测量文件。每日保护任务以 age 加密同一
V2 格式，并验证 AList、R2 双副本。参见 [备份与恢复](backup-and-recovery.md#统一每日-protectionadr-0026)。

暂停采集可停用 `tungchiahui-health-activity-sync.timer`。应用回退沿用现有蓝绿流程，保留私有健康数据表和已记录的餐次。恢复 PostgreSQL 时继续按现有手册处理备份、会话和密码；采集配置保留在规范部署配置，必要时让站主重新授权小米。
