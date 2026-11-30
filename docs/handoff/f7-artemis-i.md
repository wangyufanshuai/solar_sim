# F7-a Artemis I Orion 飞行回放

交付地心 ICRF 的 Orion 执飞轨迹和 15 项任务事件。轨迹有 18,256 个原始节点。回放入口为 `D:/SolarSimData/missions/artemis-i/artemis-i-replay.json`，4,405,401 字节。[逐点与事件报告](f7-artemis-i-report.json)

## 输入和覆盖

Horizons 编号 −1023 对应 Artemis I 的 Orion EM-1。JPL 标注的 NASA/JSC 执飞解为 `Post_TLI_Orion_AsFlown_20221213_EPH_OEM`，公开覆盖约从 2022-11-16 08:46 至 2022-12-11 17:20 TDB。[Horizons 目标元数据](https://ssd.jpl.nasa.gov/api/horizons.api?format=text&COMMAND=-1023&MAKE_EPHEM=NO&OBJ_DATA=YES)

原始文件 `D:/SolarSimData/missions/artemis-i/artemis-i-orion-horizons.txt` 为 3,569,972 字节，SHA-256 为 `8f32509461b92304ebb713b8542304eb1147622ff3db57cec1f0148baf062a23`。实际覆盖 2022-11-16 08:48 至 2022-12-11 17:18 TDB，每 2 分钟一个地心 ICRF 几何位置和速度，单位 km 与 km/s。[JPL Horizons API](https://ssd.jpl.nasa.gov/api/horizons.api) · [参数说明](https://ssd-api.jpl.nasa.gov/doc/horizons.html)

## 事件和输出

`ArtemisReplay` 沿用 `MissionReplay` 的 `trajectory` 和 `importInfo`，并带 `missionTimeline`。每项事件附 UTC、对应 TDB、时间精度、来源和是否落在轨迹覆盖内。发射、TLI、Orion 与上面级分离、再入界面及溅落可按各自时刻标在任务时间轴。真实轨迹的首尾以 Horizons 节点为界。覆盖内的点火和近月点同时进入 `trajectory.events`。质量、推力和姿态状态为 `unavailable`。[事件和导入代码](../../app/lib/flight/artemisReplay.ts)

四个主发动机窗口的 UTC 点火和时长采用 NASA 飞后发动机表 1。OPF 为 149.6 s，DRI 为 87.9 s，DRD 为 105.1 s，RPF 为 207.1 s。关机时刻由点火和时长相加，仍采用点火的秒级精度。发动机表的 DRD 点火比运行报告图 7 晚 1 s。发射、再入和溅落使用图 7 的 UTC，TLI 与上面级分离由发布的任务经过时换算。两次最近月点另用 Orion 与 DE440s 月心相对状态的径向速度根复核。[发动机记录](https://ntrs.nasa.gov/citations/20240003648) · [NASA/JSC 轨迹运行报告](https://ntrs.nasa.gov/citations/20230010480) · [NASA 任务时间线](https://www.nasa.gov/reference/artemis-i-mission-timeline/) · [去程](https://www.nasa.gov/blogs/missions/2022/11/21/artemis-i-flight-day-six-orion-performs-lunar-flyby-closest-outbound-approach/) · [返程](https://www.nasa.gov/blogs/artemis/2022/12/05/artemis-i-flight-day-20-orion-conducts-return-powered-flyby/)

```powershell
node --import tsx scripts/validate-artemis-replay.mts --request
$env:SOLAR_SIM_ARTEMIS_DIR = 'D:/SolarSimData/missions/artemis-i'
node --import tsx scripts/validate-artemis-replay.mts --write
node --import tsx scripts/validate-artemis-replay.mts --check
```

第一条命令只打印请求地址。后两条在本机源档案到位后生成和复验 `artemis-i-replay.json` 与 `docs/handoff/f7-artemis-i-report.json`。验收逐点核对原始矢量和 TDB 日历列，并每隔一个节点留出测试，用 4 分钟间距检查三次 Hermite 对中间 2 分钟节点的误差。正式回放保留 2 分钟的原始节点。每个覆盖内事件同时记录显示层使用的 TDB、夹住它的原始节点、离最近节点的时间差和事件时刻的 Hermite 插值状态。近月高度从平均月半径 1,737.4 km 算起。两次近月点分别用 2 分钟和隔点 4 分钟采样重算，报告时刻和高度的差值。

## 正式验收

- 18,256/18,256 个回放节点与原始矢量逐项相等。位置和速度最大差均为 0，TDB 日历列与解析时刻相差最多 48.04 μs。15 项时间轴事件中有 10 项落在轨迹覆盖内，距离最近的原始节点最多 54.92 s。发射、TLI、分离位于首个节点之前，再入和溅落位于末个节点之后。
- 对 9,127 个留出节点以 4 分钟采样重建，位置误差中位数为 0.067 mm，P95 为 0.0690 m。最大值 **12.031 km** 发生在 2022-11-24 01:10 TDB。同一区间连续源节点的速度变化达 0.523–1.152 km/s，最大位移与速度梯形积分的差为 24.062 km。源档案没有为此处提供事件归因。正式回放保留原始 2 分钟节点。
- 两次近月点均用 Orion 的地心位置减去 DE440s 的地心月球状态，再对月心径向速度求根。高度相对于 1,737.4 km 月球平均半径。

| 近月点 | 相对于 NASA 整分钟记录 | 高度 | 隔点 4 分钟重算的时刻差 | 隔点高度差 |
| --- | ---: | ---: | ---: | ---: |
| 去程 | +37.074 s | 130.393 km | −0.311 s | −0.024 km |
| 返程 | +55.530 s | 129.415 km | +5.789 s | +0.158 km |

Claude 可从 `trajectory.samples` 读取轨迹，从 `missionTimeline` 读取全部任务事件。利用 `coverage` 为轨迹区间以外的事件做时间轴标记。覆盖内事件的括区、插值状态和两个近月点的复算细节在报告中。[验收 JSON](f7-artemis-i-report.json)
