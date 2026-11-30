# F4 星链 GP/OMM 目录与多星 worker

2026-11-18。浏览器可以在同一 TDB 时刻传播一个选中的卫星集合，使用地心 ICRF 与 Float64 状态。目录以固定快照为单位，六位 NORAD 编号用字符串传递。CelesTrak 的 TLE 渠道有五位编号限制，所以后续数据刷新使用原生 GP JSON。[CelesTrak GP 格式说明](https://celestrak.org/NORAD/documentation/gp-data-formats.php)

## 资产与开发入口

归档源为 2026-11-17 的 CelesTrak 星链 TLE。导出遵循固定列的有效数字，生成 GP/OMM JSON 并保留源格式 TLE、源 URL、取得时刻、根数历元范围、记录数、字节数和 SHA-256。当前资产覆盖该源中的 10,605 个对象。六位编号的支持由合成记录验证，当前目录的原生 GP JSON 快照留待后续刷新。

本机目录 `D:\SolarSimData\missions\gp\tle-2026-11-17-013e3c562894` 包含 `manifest.json` 与 `starlink.json`，目录内容在仓库之外。数据 4,496,877 字节，SHA-256 为 `013e3c5628943c4d89db9543cf6f849c5829c324e3db78e513f5e339fb9b1e60`。运行 `node node_modules/tsx/dist/cli.mjs scripts/pack-gp-snapshot.mts` 可从已保留源和校验清单重建。

本地 Next 开发服务用 `SOLAR_SIM_GP_CATALOG_DIR` 指向该目录，读取 `/api/ephemeris/gp-catalog/manifest.json`。生产入口为静态资产源上的 manifest URL。跨域静态源需为清单和数据开启项目来源的 CORS。版本目录和资产查询参数都绑定 revision。

## 前端数据接口

- 调用 `await createGpCatalogWorkerService(manifestUrl)`。worker 校验数据大小、SHA-256、数量和历元范围，成功后 `await service.loaded` 得到有序对象元数据。
- `await service.sample({tdb, catalogIds})` 返回每帧数据。省略 `catalogIds` 取快照全量，指定时按调用顺序返回。每行的 `indices` 映射到元数据列表，`states` 依次为 x、y、z、vx、vy、vz，单位分别是 km 和 km/s。
- `status` 取 0（有效）、1（过期）或 2（传播失败）。后两种位置和速度为 NaN，原生 SGP4 错误码在 `sgp4ErrorCodes`。默认每颗卫星允许的传播时刻离其根数历元最多 7 个 UTC 日。显示清单时间和元素历元，标为 SGP4 快照回放。
- TEME→ICRF 由现有 F4 经典框架转换承担，包含速度的旋转导数。组件卸载后调用 `dispose()`。

## 数值与性能验收

在快照取得时刻，10,605 个 GP 状态全部对原 TLE 逐对象核对，最大位置差约 0.925 mm，最大速度差 1.085e-9 km/s。浏览器与 Node 的全量最大位置差约 4.98e-11 km。Vallado 标准输出 603 个常规点中，GP 入口最大位置差 35.1 mm，速度差 1.55e-8 km/s。GP 库内部初始化使用毫秒历元，传播的时间差使用原始分数秒。Lyddane 边界案例单列，差约 0.964 km。详情见 `f4-sgp4-vallado-validation.json`。

| 对象数 | Edge worker 往返中位数 | 每帧传输 |
| ---: | ---: | ---: |
| 500 | 1.10 ms | 27,000 B |
| 2,000 | 1.95 ms | 108,000 B |
| 10,605 | 6.90 ms | 572,670 B |

测量使用同一台机器的 Edge，三组各热采样 12 次，包含 worker 请求与二进制状态传输。首次读取、校验和建目录约 360 ms。Node 保留已解析目录及传播状态的堆增量约 23.3 MiB，经过 GC 后测量。页面渲染和 GPU 实例化的预算留待画面接入测试。测试另覆盖重复帧、逆序选择、过期结果和同长度数据损坏。复跑命令为 `node --expose-gc --import tsx scripts/validate-gp-catalog.mts <快照目录>`，报告为 `f4-gp-catalog-validation.json`。

另用 Next 16.3 的 Webpack 开发服务和 Edge 复核同一路径。清单和 4,496,877 字节资产返回 200，SHA-256 一致，未登记文件返回 404。临时测试页使用正式 worker 客户端，单次返回 10,605 条有效 ICRF 状态。测试后撤下临时页。Codex 工作树的依赖改为 D 盘本地副本，避免 Next 的跨盘绝对路径与失效缓存。Webpack 的 SSR 编译仍提示 satellite.js 的可选线程 WASM chunk 环依赖，本次开发服务及浏览器样本均通过。

## P3-v 首帧加载复验

worker 先验证完整快照，再返回对象元数据。每颗卫星在首次收到有效传播请求时初始化 SGP4 系数，用系数替换原始根数记录。过期行直接返回 `stale`。

使用同一份 10,605 颗卫星的本机快照，两种实现各独立启动 Edge 158.0.4370.45 五次。子集按页面规则取 `floor(k·n/m)`，依次切到 500、2,000、10,605 颗。下表为五轮中位数。

| 指标 | 全量初始化 | 按需初始化 |
| --- | ---: | ---: |
| 清单、快照与 worker 就绪 | 329.4 ms | 296.3 ms |
| 从开始加载到收到默认 500 颗的第一帧 | 332.9 ms | 305.6 ms |
| 首次切到 2,000 颗的 worker 往返 | 3.8 ms | 7.8 ms |
| 首次切到 10,605 颗的 worker 往返 | 16.3 ms | 36.2 ms |
| 10,605 颗预热后的 worker 往返 | 6.0 ms | 5.9 ms |
| Node 初始化后、传播前的保留堆增量 | 23.28 MiB | 7.22 MiB |

默认首帧快 27.3 ms，传播前保留堆少 69%。首次提高密度会补做新对象的初始化。计时覆盖数据读取、校验和 worker 响应，P3-v 的 GPU 画面有独立验收。

按快照时刻、+12 小时、−6 小时、快照时刻顺序查询全量，比较索引、状态向量、状态码和错误码的原始字节。两种实现 10 次运行的 SHA-256 都是 `c5cde692342de513ca3dc33f63a9169225f1894ec8835231c234d5a999b625f5`。10,605 颗逐一与原 TLE 核对，最大位置差 0.925 mm、速度差 1.0844×10⁻⁹ km/s。Edge 对 Node 最大差 4.973×10⁻¹¹ km。三档重复样本一致，反序选择、过期行和损坏快照检查也通过。

```powershell
node --expose-gc --import tsx scripts/validate-gp-catalog.mts 'D:/SolarSimData/missions/gp/tle-2026-11-17-013e3c562894' --check
```

在本机开发服务用实际 `/flight?traj=starlink-gp` 复验。正常开启 PSF，12 项全过，三档最大回投差依次为 0.3355、0.3493、0.3116 px。点选和清除通过，天空资源 404 为 0。保留截图和报告于工作树的 `output/playwright/codex-data-optimization/p3v/`。

P3-v 脚本写完 JSON 后按 `pass` 返回退出码。用本次的浏览器回执复验同一报告逻辑，12/12 返回 0，注入一条控制台错误得到 11/12、保留失败报告并返回 1。
