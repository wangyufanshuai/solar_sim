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

## 外部发布状态

本地提交 `eb123388` 已创建。向 `solar-sim` 推送 `codex/f1-time-scales` 两次分别收到 HTTP 504 和 HTTP 500，远端分支查询仍没有该 ref。当前工作树相对远端 `main` 还包含历史科学资产，直接推送会重新发送多个超过 90 MB 的对象，下一次发布应使用过滤后的源码快照或仓库外资产方案。

已配置的 SSH 入口 `01` 和 `02` 都在连接代理 `198.18.1.154` 处关闭连接，尚未进入服务器。线上 `https://solar.wangyufan.xyz` 的健康检查仍返回旧候选，`/flight` 重定向到旧入口，`/api/ephemeris/de440s` 返回 404。因此本文件记录的是本地发布候选，尚未宣称公开站点已切换。

## 2026-11-30 源码快照与现网确认

- 本地 release3 的 BUILD_ID 为 `9-YZOVMguq3cUba_Elk6O`。14 条路由 × 1440×900 与 390×844 两种视口共 28/28 返回 200，控制台错误、页面错误、资源 404 和横向溢出均为 0。DE440、GP manifest 和星链快照的响应散列与上表相同。向公开候选的 agent API 发送 POST 得到 `404 local-demo-only`。
- 开发提交 `77faac91354ca8f8b00050056b4526d384c35e33` 对应源码快照 `bac89620a951393b1dc11aaa46172d902fc07baa`，已推送并从远端读回 `codex/f10-release-source`。快照保存 11,878 项源文件和小型资产。原始数据缓存、大型纹理和生成的内容包文件通过独立目录提供。凭据扫描的唯一 PEM 命中来自远端已有的 Kerr 签名测试夹具，文件对象与前序提交逐字节相同。
- 通过既有部署工具和已保存的 SSH 主机指纹，实机确认 Caddy 上游为 `wangyufan-atlas-1`，当前运行 `cosmos-deploy/atlas:20261112-r2`、Node v24.22.3 和 Next 16.3.0。候选的 3,057 个公共文件及内容包文件中，3,005 个可按 Git blob 散列复用，52 个需更新，共 24,190,525 字节。

### 工作台接线生产版

2026-11-30 02:20 UTC，`solar.wangyufan.xyz` 切换至 `f10-46790add5bc0`，来源为本地 `13a4db64` 与公开快照 `46790add5bc066775c32f16a66c7c791ca5eadb0`。Linux BUILD_ID 为 `X6gcISglDdgGbEwmpb3vh`。回滚镜像 `20261112-r2` 与切换前的环境文件保存在服务器，compose 只重建 Atlas 容器。

公网 14 条路由的桌面和手机视口 28/28 通过，控制台错误、页面错误、资源 404、横向溢出均为 0。DE440、GP manifest 和 Starlink 响应按长度及 SHA-256 核对，Orion 二进制与七个内容包均可读取。Edge 在同一候选上逐位复算四个预设与四组改参，重算期间未观测到超过 50 ms 的主线程长任务。公网端点、截图和启动收据见本机归档 `D:/SolarSimData/maintenance/f10-release/13a4db64e565`。
