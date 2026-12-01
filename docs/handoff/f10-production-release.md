# F10 生产候选与部署收口

日期为 2026-11-29。候选源码来自合并提交 `8948726e`，包含 F10-v3 任务工作台、F10-v4 三方对照数据和当前 Codex F10-a 至 F10-e 交付。正式 standalone 槽使用 `standalone-full` profile，构建命令如下。

```powershell
$env:ATLAS_BUILD_CPUS = "2"
$env:ATLAS_NODE_HEAP_MB = "8192"
$env:NEXT_PUBLIC_ATLAS_DELIVERY_PROFILE = "standalone-full"
$env:NEXT_PUBLIC_GP_CATALOG_URL = "/data/flight-rc/manifest.json"
node scripts/build-atlas-profile.mjs --profile standalone-full `
  --dist-dir .next-atlas-standalone-release3-current `
  --previous-dist-dir .next-atlas-standalone-release3-previous --rotate
```

本机候选槽的 BUILD_ID 为 `9-YZOVMguq3cUba_Elk6O`。运行时通过 `scripts/start-atlas-standalone.mjs` 挂载仓库外的只读科学数据。

| 资源 | 位置 | 大小 | SHA-256 |
| --- | --- | ---: | --- |
| DE440s | `D:\SolarSimData\ephemeris\de440s.bsp` | 32,726,016 | `c1c7feeab882263fc493a9d5a5b2ddd71b54826cdf65d8d17a76126b260a49f2` |
| GP manifest | `D:\SolarSimData\missions\gp\tle-2026-11-17-013e3c562894\manifest.json` | 538 | `98b7b93a79334e04b82551f45d58821c6cd5597c2a3b4bd6d25268bea6de21b0` |
| Starlink GP snapshot | 同一目录的 `starlink.json` | 4,496,877 | `013e3c5628943c4d89db9543cf6f849c5829c324e3db78e513f5e339fb9b1e60` |

运行时开关为 `SOLAR_SIM_SERVE_EPHEMERIS=1`、`SOLAR_SIM_EPHEMERIS_DIR=D:\SolarSimData\ephemeris`、`SOLAR_SIM_GP_CATALOG_DIR=D:\SolarSimData\missions\gp\tle-2026-11-17-013e3c562894` 和 `SOLAR_SIM_SERVE_GP_CATALOG=1`。GP 的浏览器入口使用静态 `/data/flight-rc/manifest.json`，开发 API 仍保留为显式生产开关下的回退入口。未设置开关时，两个 API 都继续返回 404。

## 生产候选检查

- 首页、飞行、地月、地火、任务工作台、相对论、合日、窗口和三个科幻入口共 12 条公开路由均返回 HTTP 200。
- `/api/ephemeris/de440s` 返回 200，浏览器桌面和 390×844 触屏检查均显示 `DE440 · de440s-2020-12-21`。强制 `?ephemeris=provisional` 时请求数为 0。
- `/data/flight-rc/manifest.json` 和 `starlink.json` 返回 200。七个内容包、Orion 模型 932,056 字节和 GP 10,605 条记录可读取。
- `/api/fiction/agent` 在公开候选中返回 `404 {"error":"local-demo-only"}`。离线决策回放没有模型请求。
- `/flight/mission` 的四个预设和四个编辑场景与 Node 结果逐位一致。生产 Edge 检查的主线程长任务数组为空。
- P3-v 正常 PSF 检查 12/12 通过。500、2,000、10,605 颗的最大回投误差分别为 0.3355、0.3493、0.3116 px。桌面和模拟移动视口均通过，渲染器为 RTX 4060 的 Edge D3D11。
- 物理回归包括 F10 runtime、force model、targeting、dispersion、reference curves、Artemis comparison、Mars comparison、presets、GP catalog 和 88 项 F10 定向 Vitest。TypeScript 退出码为 0。F10-e 的新鲜 GMAT R2026a 实跑也通过，混合点质量最大位置差 0.0082 m，Artemis OPF 最大位置差 0.0924 m，2028 地火最大位置差 12.7416 m。

## 回滚

当前候选可回滚到仍保留的 `.next-atlas-standalone-release2-current`。该槽已在 3004 端口验证首页、`/flight`、地月、地火、任务、合日、相对论和科幻入口均为 200，DE440 请求也为 200。正式切换时只需把 standalone 服务的 `--dist-dir` 指向该目录并重启服务。

## 限制

候选槽本身不把 32.7 MB DE440 或 4.5 MB GP 快照写进 Git。部署主机必须以只读挂载提供这两个目录，并保留上面的 SHA-256 检查。`scripts/flight/p3v-gp-cloud-check.mts` 的浏览器上下文显式绕过生产 CSP，只用于测试脚本的字符串探针，页面自身仍使用生产 CSP。

密钥审计没有发现 DeepSeek、GitHub、Vercel 或 AWS 凭据。源码扫描的唯一 PEM 命中是 Kerr 测量导入模块中的签名测试夹具，标记为不可发布，且未进入 standalone 输出。standalone 中的 21 个宽泛 `vercel_` 文本命中属于框架标识，不是令牌。

## 2026-11-29 首次发布尝试

本地提交 `eb123388` 已创建。向 `solar-sim` 推送 `codex/f1-time-scales` 两次分别收到 HTTP 504 和 HTTP 500，远端分支查询仍没有该 ref。当前工作树相对远端 `main` 还包含历史科学资产，直接推送会重新发送多个超过 90 MB 的对象，下一次发布应使用过滤后的源码快照或仓库外资产方案。

已配置的 SSH 入口 `01` 和 `02` 都在连接代理 `198.18.1.154` 处关闭连接，尚未进入服务器。线上 `https://solar.wangyufan.xyz` 的健康检查仍返回旧候选，`/flight` 重定向到旧入口，`/api/ephemeris/de440s` 返回 404。因此本文件记录的是本地发布候选，尚未宣称公开站点已切换。

## 2026-11-30 源码快照与现网确认

- 本地 release3 的 BUILD_ID 为 `9-YZOVMguq3cUba_Elk6O`。14 条路由 × 1440×900 与 390×844 两种视口共 28/28 返回 200，控制台错误、页面错误、资源 404 和横向溢出均为 0。DE440、GP manifest 和星链快照的响应散列与上表相同。向公开候选的 agent API 发送 POST 得到 `404 local-demo-only`。
- 开发提交 `77faac91354ca8f8b00050056b4526d384c35e33` 对应源码快照 `bac89620a951393b1dc11aaa46172d902fc07baa`，已推送并从远端读回 `codex/f10-release-source`。快照保存 11,878 项源文件和小型资产。原始数据缓存、大型纹理和生成的内容包文件通过独立目录提供。凭据扫描的唯一 PEM 命中来自远端已有的 Kerr 签名测试夹具，文件对象与前序提交逐字节相同。
- 通过既有部署工具和已保存的 SSH 主机指纹，实机确认 Caddy 上游为 `wangyufan-atlas-1`，当前运行 `cosmos-deploy/atlas:20261112-r2`、Node v24.22.3 和 Next 16.3.0。候选的 3,057 个公共文件及内容包文件中，3,005 个可按 Git blob 散列复用，52 个需更新，共 24,190,525 字节。

### 工作台接线生产版

2026-11-30 02:20 UTC，`solar.wangyufan.xyz` 切换至 `f10-46790add5bc0`，来源为本地 `13a4db64` 与公开快照 `46790add5bc066775c32f16a66c7c791ca5eadb0`。Linux BUILD_ID 为 `X6gcISglDdgGbEwmpb3vh`。回滚镜像 `20261112-r2` 与切换前的环境文件保存在服务器，compose 只重建 Atlas 容器。

公网 14 条路由的桌面和手机视口 28/28 通过，控制台错误、页面错误、资源 404、横向溢出均为 0。DE440、GP manifest 和 Starlink 响应按长度及 SHA-256 核对，Orion 二进制与七个内容包均可读取。Edge 在同一候选上逐位复算四个预设与四组改参，重算期间未观测到超过 50 ms 的主线程长任务。公网端点、截图和启动收据见本机归档 `D:/SolarSimData/maintenance/f10-release/13a4db64e565`。

### Orion 回放与逐历元对照生产版

2026-11-30 03:19 UTC，公网切换到 `f10-591d0040bd0d`。开发提交为 `e7c7ccef243c8ad8642216fac1320e4642aed932`，发布快照为 `591d0040bd0d87b23f751c86dc6eea174f4d09ab`，Linux BUILD_ID 为 `l9SQeF4-WtcCQhTZko8vd`。健康接口和远端发布分支均读回该快照。上一版镜像 `f10-46790add5bc0` 及其回滚环境仍在服务器。该版本此前已在公网验收。[公网健康接口](https://solar.wangyufan.xyz/api/health) · [发布源码](https://github.com/wangyufanshuai/solar_sim/tree/codex/f10-release-source)

| 检查 | 结果 |
| --- | --- |
| 构建与定向测试 | Linux standalone-full 构建和 TypeScript 检查通过。76 个 Vitest 文件，595 项通过、2 项跳过。产物中环境文件和常见凭据格式的命中文件数均为 0。 |
| 公网浏览器 | 14 条路由 × 1440×900 与 390×844 两种视口，28/28 返回 200。控制台错误、页面错误、资源 404 和横向溢出均为 0。 |
| 生产数据 | DE440s 32,726,016 字节、GP manifest 538 字节、星链快照 4,496,877 字节，公网响应的 SHA-256 与上表一致。Orion 两分钟档案 1,022,336 字节，响应 SHA-256 为 `9bdfd9be653c1862be8522be6ca27e57a956618bcb572105957738223589b7ed`。七个内容包可读，agent 公开入口返回 404。 |
| 公网任务工作台 | 四个预设和四组改参均与 Node 逐位一致，八次重算观测到的 > 50 ms 主线程长任务为 0。浏览器打靶从 300 s 修正到 400 s，下载的 CCSDS OEM 复读 41 个样本和脚本散列成功。把上界收至 320 s 后，工作台清除轨迹和下载入口。 |
| Orion 与误差曲线 | 公网手机视口核对 15 个 Orion 事件和 Artemis 8×8 切换，24 小时处为 75.8960148 m。相同镜像在生产候选端完成了地月、地火和误差曲线逐点检查。Orion 标记最大反投影误差 0.246 px，工作台 14,404 个曲线顶点最大反投影误差 0.000707 px。 |
| P3-v | 正常 PSF 下 12/12 通过。500、2,000 和 10,605 颗的最大回投误差分别为 0.3355、0.3493 和 0.3116 px。全量时桌面与模拟触屏视口的帧间隔 p95 分别为 7.125 ms 和 7.105 ms。 |

构建、公开响应、截图和验收 JSON 归档在 `D:/SolarSimData/maintenance/f10-release/e7c7ccef243c`。其中 `linux-release.json` 记录镜像输入，`public-production-verification.json` 记录资源长度与散列，`public-route-shots/rc-route-shots.json`、`public-interactive.json`、`public-mission/check.json` 和 `public-p3v/p3v-gp-cloud-check.json` 记录浏览器验收。`9294ca48` 修复回归脚本等待编辑器初始化的竞态，应用代码与已上线的快照相同。

### 工程算例的验收范围

- 任务运行时、分块、取消、重复运行的 Worker 堆保留量与同机 Node 对照均有记录。三种高阶引力、日盘阴影、光压和低轨阻力使用独立 CSPICE／SciPy 对照，最大位置差 0.126 mm。Artemis 24 小时滑行对档案误差从 80.007 m 降到 75.896 m。[运行时](f10-a-mission-runtime.md) · [环境受力](f10-b-force-model.md)
- Artemis OPF 与 2028 地火五段用 GMAT R2026a 实跑，最大位置差分别为 0.0924 m 和 12.7416 m。Apollo 自由返回与毅力号 TCM-3 分别用独立 SciPy 和 CSPICE／SciPy，以同配置传播核对，最大差分别为 0.01797 m 和 0.02369 m。ROADMAP 依 Claude 最新计划采用同配置的独立实现验收。GMAT 脚本的支持范围随导出交接记录。[对照曲线](f10-v4-comparison.md) · [GMAT 与 CCSDS OEM](f10-e-export.md)
- 2028 连续窗口在本次搜索的有界区间内最小总 Δv 为 4.988483431 km/s。独立 CSPICE／SciPy 连续传播的位置差为 5.674 m。TCM-3 的线性协方差与 256 个蒙特卡洛样本相比，B 平面两轴相差 2.78% 和 0.62%，90% 椭圆覆盖 230/256 个样本。[打靶与窗口](f10-c-targeting.md) · [散布与协方差](f10-d-dispersion.md)
- 地月页回放 NRHO、自由返回与 Orion 执飞。SLS 的 914 个有限推力样本由 `loadSlsAscentPlayback()` 提供，近地画面入口留在近地回放队列。地火页的历史巡航叠画使用 Horizons。毅力号工作台误差曲线与独立导航报告另使用 NAIF PDS OD138，入口核对使用 EDL SPK。[地月数据](f10-v1-data-channel.md) · [SLS](f7-sls-finite-thrust.md) · [PDS 对照](mars2020-navigation.md#naif-pds-正式对照)

三套引力场各保存首 32,768 字节，覆盖全部 8×8 系数。两份 Mars 2020 SPK 保存全文件。文件名、来源、原件字节数与实际所得字节的 SHA-256 见 `D:/SolarSimData/gravity/f10/downloads.json`。批准清理的 E 盘旧构建共回收 1,197,099,309 字节，恢复库存见 `D:/SolarSimData/maintenance/f10-e-builds-20261129-111459/restore-inventory.json`。
