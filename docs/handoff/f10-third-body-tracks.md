# F10-v3 工作台第三体数据与火星质心 OEM

任务 Worker 的每个 `chunk` 可以附带 `thirdBodyPositions`。轨迹继续使用原来的 15 个 Float64 每行。附带数据经单独的缓冲区传输，可与现有的 `segmentId` 和 `sampleOffset` 一起读取。[Worker 类型](../../app/workers/missionSimulation.worker.ts)

| 字段 | 含义 |
| --- | --- |
| `bodyId` | `moon` 为月球物理中心 301，`mars-barycenter` 为火星系统质心 4 |
| `positionsKm` | 每行三个 Float64，依次为 x、y、z，单位 km，行数与同块的航天器样本一致 |
| 坐标 | 使用 `done.frame` 及相应 `done.segments` 的 `origin`。拼接和插值按段进行 |

Worker 直接用已加载的 DE440 求每个样本时刻的位置。显示字段独立于任务选用的受力。天体等于当前段原点时省略该条轨迹。未加载星历、参考中心无覆盖或某一块缺少所需 SPK 区间时，相应显示数据省略。如果纯二体任务也需要第三体，页面可以先复用现有的 `loadEphemeris()`。同一请求的状态和附带位置一起交付，取消或不可达仍返回零轨迹块。

## 验收与复跑

实际 Edge Worker 接收 DE440s 后复跑四个预设、改推力、ICRF 与 ECLIPJ2000、无覆盖中心、分级和打靶。逐块核对 `sampleOffset`，每个附带向量按实际轨迹时刻、中心和轴直接与 DE440 比较。月球 5,631 个位置、火星质心 4,978 个位置的最大差均为 0 km。另取地心 ICRF 滑行段的前 241 个历元，由 CSPICE 直接计算同一内核。月球位置的最大差为 1.457×10⁻⁸ km。回归覆盖月心段、日心段与火星质心段，未发现主线程长任务。

2028 地火的 Worker 产出标准 `CENTER_NAME = MARS BARYCENTER`。已有导出和导入映射负责将其对应为 NAIF 4；本次加强了验收。五段 2,198 个样本的 TDB、ICRF 位置和速度逐位往返，段中心逐项一致。换成旧写法 `MARS-BARYCENTER` 后读回的数据同样逐位一致。独立的 `MARS` 物理中心仍对应 499。

```powershell
$env:PW_CHANNEL = 'msedge'
node --import tsx scripts/validate-f10-runtime.mts
node node_modules/vitest/vitest.mjs run app/lib/flight/missionOem.test.ts app/workers/missionSimulation.worker.test.ts --maxWorkers=1
python -B scripts/flight/sample-deep-space-spk.py --kernel D:/SolarSimData/ephemeris/de440s.bsp --target 301 --center 399 --start 600000000 --step 10 --count 241
```

浏览器回执在 `D:\SolarSimData\maintenance\f10-third-bodies-20261202\worker-check.log`。工作台的第三体标记和像素验收由 CC 接续。

仓库 TypeScript 检查通过。星历、飞行、Worker 和 Kerr 的定向回归共 54 个测试文件、434 项通过。
