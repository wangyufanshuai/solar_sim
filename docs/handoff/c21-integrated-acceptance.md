# C21 联调验收

2026-12-03，东京时间。验收对应 Codex 工作树的源码 `1cdba65d2732da5aaed5d8a6f8a4f8005943c7b9`。工作分支为 `codex/f1-time-scales`。

## 集成

CC 的 `claude/f9-voyager` 在 `1b3ea299` 已包含 Codex 的 Worker 基线 `ea29c97c`。Codex 先有计划提交 `e188c246`，两端历史已分叉。预演确认无冲突后，以 `0b1edb7d` 保留两个父提交。候选源码的 `app/` 和 `public/` 与 CC 分支尖端一致。此次提交范围保留了工作树中原有的未提交材料。

## F9 深空任务回放

在本机生产候选 `KdtVpzpKm4K8ubNhLCdEx` 上，Edge 158 对旅行者 1、旅行者 2 和新视野号各做了 1440×1000 桌面与 390×844 触屏模拟。六轮全部通过。54 次事件或最近点跳转的 TDB 与冻结夹具逐值相等，标记最大反投影误差为 0.0001058926 px，低于 0.5 px 门槛。页面错误、控制台错误和横向溢出均为 0。

每个最近点的“离黄道面”读数与夹具的黄道 z 分量相差不超过 0.051 km，显示精度为 0.1 km。新视野号页面显示 PLU058 来源说明。`/flight` 的入口链接实测进入 `/flight/deep-space`，默认任务为旅行者 2，并进入 `data-ready=true`。

浏览器回执记录了两份冻结夹具的 SHA-256，已与本地文件核对。旅行者 2 在默认历元与海王星最近点的全景截图共用同一投影范围。原始截图和逐项结果位于 `D:\SolarSimData\maintenance\c21-production-f9-deep-space`，入口检查位于 `D:\SolarSimData\maintenance\c21-final\f9-entry.json`。[深空页面交接](f9-deep-space.md) · [新视野号数据](f9-new-horizons.md)

## F10 诊断脚本

`1cdba65d` 通过 `createRequire` 读取 `readMissionExportEvidence` 具名导出。对脚本使用项目的 TypeScript 选项检查，诊断数为 0。三个案例均通过冻结报告的 OEM、GMAT 脚本和最大误差校验。[F10-e 冻结报告](f10-e-export-report.json)

| 算例 | GMAT 最大位置差 | 门槛 | OEM 样本数 |
| --- | ---: | ---: | ---: |
| `mixedPointMass` | 0.008153 m | 1 m | 16 |
| `artemisOpf` | 0.092419 m | 1 m | 305 |
| `earthMars2028` | 12.741591 m | 20 m | 2,198 |

## F10 第三体画面

生产候选上 15 项检查通过。月球和火星质心标记的最大反投影误差为 8.70415×10⁻¹⁴ px。Artemis 和 2028 地火的游标与各段第三体数据对齐。Apollo 圆轨道模型的 DE440 月球标记数为 0，390 px 视口的横向溢出为 0。截图和原始报告位于 `D:\SolarSimData\maintenance\c21-final\docs\screenshots\f10-third-body`。[第三体画面字段与机位](f10-v3-third-body-scene.md)

## F10 Worker 与 OEM

独立验收页使用 Edge 158.0.4370.45。Worker 传出的 5,631 个历元的月球位置和 4,978 个历元的火星质心位置与 DE440 直算逐值一致。2028 地火 OEM 的五段共 2,198 个状态逐位往返，标准及旧式火星质心写法均可回读。打靶位置残差为 0 m，约束拒绝与取消各产生 0 个轨迹块。六次重算后 Worker 的保留堆增量为 11,532 字节，验收页记录的主线程长任务为 0。原始回执为 `D:\SolarSimData\maintenance\c21-final\f10-worker.json`。[第三体数据契约和 OEM](f10-third-body-tracks.md)

## F10 任务工作台与长任务

同一生产候选上的 Apollo 自由返回、Artemis OPF、2028 地火和毅力号 TCM-3 预设与 Node 24.22.1 逐位一致。修改 Artemis 推力、TCM-3 冲量、地火巡航时长和 Apollo 月球引力后，四项结果仍逐位一致。浏览器还验证了可达打靶的 OEM 下载和不可达时清除轨迹。

Edge 本机重算的八个观测窗口内，主线程超过 50 ms 的任务为 0。最慢的地火巡航改参在 Worker 中用时 730.3 ms。原始耗时、长任务列表、参数和同机位对照图位于 `D:\SolarSimData\maintenance\c21-production-f10-mission`。六个定向 Vitest 文件共 70 项通过，其中 Kerr 参考为 23/23。

## E1 本地 standalone 候选

`npm run build:atlas:standalone:current` 在 D 盘 Codex 独立工作树完成 `standalone-full` 构建。复验沿用这份输出。构建通过 Next.js 16.3.0 的应用类型检查，构建回执记录 native SWC、8 GiB 堆配置与完整槽位。首次直接启动时缺少编译目录的静态资源挂载。由现有 `start-atlas-standalone.mjs` 挂载各自的 `distDir/static` 后，浏览器正常加载。构建回执位于 `D:\SolarSimData\maintenance\c21-final\standalone-build.json`。

### 路由矩阵

17 个入口在 Edge 的 1440×900 桌面与 390×844 触屏模拟各跑一轮，34/34 返回 200，共 34 张截图。矩阵记录的页面错误、控制台错误、资源 404、横向溢出均为 0。三种带 `mission` 参数的深空入口另由 F9 六轮检查覆盖。

开发服务的独立矩阵在首页、航天页、相对论航行和 SLS 查询入口共记录 28 个缺失资源路径，涉及内容包、天空贴图和 Orion 模型。生产候选使用本地内容包，矩阵未复现这些 404。原始矩阵分别位于 `D:\SolarSimData\maintenance\c21-route-shots` 与 `D:\SolarSimData\maintenance\c21-production-routes`。

### DE440 触屏模拟

生产候选通过本地目录和 `SOLAR_SIM_SERVE_EPHEMERIS=1` 提供 DE440s。390×844 触屏模拟在默认模式发出 1 次内核请求。HTTP 返回 32,726,016 字节，SHA-256 为 `c1c7feeab882263fc493a9d5a5b2ddd71b54826cdf65d8d17a76126b260a49f2`，页面显示修订号 `de440s-2020-12-21`。指定 `?ephemeris=provisional` 时请求数为 0。

在相同 BUILD_ID 的临时端口上关闭生产开关，内核返回 404，页面将原因写入横幅并继续使用临时星历。桌面限速用例在 9.0 / 32.7 MB 时读到下载进度，随后切至 DE440。手机模拟的两份回执在 `D:\SolarSimData\maintenance\c21-final`，桌面截图在 `D:\SolarSimData\maintenance\c21-production-ephemeris`。

### 密钥扫描

扫描两槽的 `standalone`、`server` 和 `static` 普通文件，包含隐藏和被 Git 忽略的文件。外部目录挂载与压缩包内部在扫描范围之外。每列按命中的文件数计，输出仅为计数。

| 槽位 | 文件数 | 环境或凭据文件名 | DeepSeek 格式 | API 令牌格式 | 私钥标记 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 当前 | 4,926 | 0 | 0 | 0 | 0 |
| 旧槽 | 4,663 | 0 | 0 | 0 | 0 |

### 旧槽回滚

分别由槽位目录启动当前候选 3022 和旧槽 3023。两槽的外层、运行层 BUILD_ID 一致。对列入探针的页面逐个读取其引用的静态资源，HTTP 响应的 SHA-256 均匹配所属槽位文件。下表静态清单按相对路径排序，每行记录路径、空格、文件 SHA-256 和 LF，再对清单求 SHA-256。

| 槽位 | BUILD_ID | 静态文件数 | HTTP 字节对照数 | 静态清单 SHA-256 |
| --- | --- | ---: | ---: | --- |
| `current` | `KdtVpzpKm4K8ubNhLCdEx` | 238 | 37 | `14969c4220cce58ce8f8cd0317b594ce694bc6649547d82b36e0d113c788af4e` |
| `previous` | `Fy6E0cQN9MQlN6FJnG2ly` | 192 | 24 | `ccbbdedd30c259ed4fb8f173df81a2f6e11514b31fe6dd80069f62c2b4fbcdb8` |

旧槽的首页、下载页、实验室、飞行、窗口、相对论航行和 GR 共 7 个原有入口直接返回 200。JWST、地月、深空和任务工作台在旧槽返回 307 到首页。生产候选的 GP 清单响应与本地批准的星链快照逐字节一致。HTTP、散列与计数记录位于 `D:\SolarSimData\maintenance\c21-final\slot-http-and-sha.json` 和 `secret-scan.json`。

### X5/X6、A7 与 Kerr 回归

X5/X6 的三个数据集共对照 571 个时刻。探测器组 143/186 逐位一致，余下 43 个时刻最大差 1 ULP。脚本组 196/196、实录组 189/189 逐位一致。99 次 DOM 读取的差异为 0，标记最大反投影差为 6.16×10⁻¹⁴ px。原始回执位于 `D:\SolarSimData\maintenance\c21-production-x6`。

A7 在 RTX 4060 Laptop GPU、D3D11 和 Edge 上为 96/96。Kerr 的 `kerrReference.test.ts` 为 23/23。`scripts/kerr-v4/validate.mts` 对四组主配置和两组薄盘配置运行退出 0。四组主配置的最低分类一致率为 0.999755859375，对应高自旋配置的 4 个像素差异，与既有基线一致。

### 本机复跑

从 Codex 独立工作树启动候选。旧槽将 `--dist-dir` 设为 `.next-atlas-standalone-previous`，端口设为 3023。C21 构建和提交留在本机，远程站点未参与这次验收。

```powershell
$env:SOLAR_SIM_SERVE_EPHEMERIS = '1'
$env:SOLAR_SIM_EPHEMERIS_DIR = 'D:/SolarSimData/ephemeris'
$env:SOLAR_SIM_GP_CATALOG_DIR = 'D:/SolarSimData/missions/gp/tle-2026-11-17-013e3c562894'
$env:SOLAR_SIM_SERVE_GP_CATALOG = '1'
node scripts/start-atlas-standalone.mjs --dist-dir .next-atlas-standalone-current --profile standalone-full --hostname 127.0.0.1 --port 3022
```

在另一个终端从同一工作树运行手机星历以及任务工作台检查。输出目录可选用新的本机维护目录。

```powershell
$env:PW_CHANNEL = 'msedge'
node --import tsx scripts/validate-production-ephemeris.mts http://127.0.0.1:3022 ready --phone
node --import tsx scripts/flight/f10-mission-check.mts http://127.0.0.1:3022 D:/SolarSimData/maintenance/c21-recheck/f10-mission
```
