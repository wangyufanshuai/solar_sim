# Orbit Atlas 网站阶段本地生产回执

验收日期为 2026-12-02（东京时间）。生产候选由 `codex/f1-time-scales` 的源码 `f81aef329543e91ed6202f8a3ded69c6cfa0d138` 构建。D 盘构建前约有 4.8 GiB 可用空间，因此选用 E 盘的独立 worktree `E:\86137\myai\solar-website-rc`。候选为 `standalone-full`，槽位 `.next-atlas-standalone-current`，BUILD_ID 为 `Mn26nn-mjpC7ZvzmDLvoj`。3002 端口的健康接口返回该源码散列和本地发布 ID `local-website-next-candidate`。候选与源码快照均留在本机。

## 验收

| 检查 | 结果 | 原始回执 |
| --- | --- | --- |
| 源码与 GPU 回归 | 集成源码通过 TypeScript 检查。93 个 Vitest 文件共 715 项通过、2 项跳过。RTX 4060 上 A7 为 96/96，Kerr 最小状态一致率为 0.999755859375。 | `a7-gpu.json`、`kerr-gpu.json` |
| 生产路由 | 16 个页面入口（含 SLS 查询入口），1440×900 和 390×844 共 32/32 返回 200。逐条查到 32 张截图，页面错误、控制台错误、资源 404 和横向溢出均为 0。手机视口使用 Edge 触屏模拟。 | `production-routes/rc-route-shots.json` |
| 星历与静态资产 | DE440s、Starlink GP 目录和清单，以及火星与三项月球资产的 HTTP 响应散列均与本地源一致。触屏模拟下正常模式加载 32,726,016 字节内核，`?ephemeris=provisional` 发出 0 次内核请求。内容接口返回 7 个包。 | `standalone-smoke.json`、`production-ephemeris-phone.json` |
| X6 时间线 | 浏览器与 Node 对照了三个数据集共 571 个时刻。最大派生浮点差为 1 ULP。99 次 DOM 数据比对的差异数为 0。 | `production-x6/check.json` |
| F9 JWST | 桌面与 390 px 页面各通过两种轨道投影。48 个标记的最大反投影误差为 3.66×10⁻⁵ CSS px。 | `production-jwst/jwst-halo-check.json` |
| 美 12-b 火卫 | 固定 TDB 940075259 s、1440×900、DPR 2。三个机位关闭补偿时与改前画布逐像素相等，两颗火卫关闭补偿后恢复原图。开启补偿时，火卫一变动 13,627 像素、绿色通道最大增加 74 DN，火卫二为 6,918 像素和 69 DN。火星临边最大差 0.48 px、大气散射 p99 差 0.453 DN、火卫一椭球 p99 差 1.564 DN。 | `production-mars/`、`production-mars-csp-fixed.log` |
| 美 4 退役入口 | `f33d64ab` 删除的 112 个路径恢复数为 0。V590–V593 四个旧路由逐一返回 307，目标均为首页。 | `standalone-smoke.json` |

火卫检查从 Codex 集成树运行，指向已经构建的 E 盘候选。生产 CSP 拦下了旧脚本的字符串表达式求值。脚本改用 Playwright 的函数回调和序列化参数后通过。生产页面、CSP 与 BUILD_ID 都取自同一候选。

## 源码快照与扫描

- 本地分支 `codex/website-next-source` 的快照为 `4490be55db45aa9039e6c2171708e9c9bd059cdf`，其 `Source-Commit` 与构建源一致，父提交为旧快照 `591d0040bd0d87b23f751c86dc6eea174f4d09ab`。`source-snapshot.json` 记录 11,953 个保留文件和 4,159 条排除路径。
- `website-next-source.tar.gz` 的 SHA-256 已复核为 `b889adc962113a61f50cf26b0ce444d9af303b762d33ddfdcfd51c2bcc21460f`。源码快照的令牌格式命中为 0，唯一的 PEM 私钥标记对应与旧快照逐字节相同的 Kerr 测试夹具。环境文件仅保留一份模板。
- 生产候选的 `server`、`standalone` 和 `static` 共扫描 4,173 个文件，环境文件、令牌格式、私钥标记命中均为 0。此前 DeepSeek 密钥的作废状态仍需在服务商后台核实。

## 旧槽与复跑

旧槽位于 Codex 的 D 盘 worktree 下，目录为 `.next-atlas-standalone-release3-current`，BUILD_ID 为 `9-YZOVMguq3cUba_Elk6O`。在临时 3004 端口启动后，健康接口、首页、飞行、地月、地火、任务工作台和科幻时间线均返回 200。旧槽的 JWST 路由按预期返回 307 到首页。测试结束后关闭 3004，候选继续使用 3002。回滚检查见 `rollback-smoke.json`。

原始回执集中在 `E:\86137\myai\solar-website-release-receipts`。在 Codex 集成树、3002 候选在线时可重跑浏览器检查。

```powershell
$env:PW_CHANNEL = 'msedge'
$websiteReceiptDir = 'E:/86137/myai/solar-website-release-receipts'
node --import tsx scripts/flight/rc-route-shots.mts "$websiteReceiptDir/production-routes" http://127.0.0.1:3002
node --import tsx scripts/flight/jwst-halo-check.mts "$websiteReceiptDir/production-jwst" http://127.0.0.1:3002
node --import tsx scripts/fiction/x5x6-timeline-check.mts http://127.0.0.1:3002 "$websiteReceiptDir/production-x6"
node --import tsx scripts/flight/mars-limb-check.mts "$websiteReceiptDir/production-mars" http://127.0.0.1:3002 E:/86137/myai/solar-cc-website-next/.tmp/mars-before-compensation
```

[阶段分工与验收项](../superpowers/plans/2026-12-02-website-next-phase.md) · [JWST 数据对照](f9-jwst-l2.md) · [火卫同机位对照](m12b-mars-moons.md#近景显示补偿2026-12-02) · [候选退役清单](m4-dead-file-audit.md#v590v593-退役复核2026-12-02)
