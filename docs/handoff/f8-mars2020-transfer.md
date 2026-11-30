# F8-a 2020 年地火转移对照

复用 F5 的日心 Lambert 与 DE440s 受力积分，逐时比较毅力号和天问一号的 Horizons 位置、速度。交付 9,681 个原始参考节点及逐时误差曲线。[巡航位置误差图](f8-cruise-position-errors.png) · [毅力号数据报告](f8-mars2020-transfer-report.json) · [天问一号数据报告](f8-tianwen-1-transfer-report.json)

## 数据与方法

| 档案 | 参考来源 | TDB 采样范围 | 节点 | 原始字节数 |
| --- | --- | --- | ---: | ---: |
| `mars2020-cruise-horizons.txt` | JPL Navigation 的 Mars2020 −168，Horizons `Mars2020_merged` | 2020-07-30 12:55 至 2021-02-18 19:55 | 4,880 | 959,583 |
| `tianwen-1-cruise-horizons.txt` | 天问一号 −9901491，Horizons `tianwen-1_unofficial` | 2020-07-24 00:00 至 2021-02-09 00:00 | 4,801 | 944,213 |

参考矢量均为日心 ICRF、TDB、几何状态，每小时采样，采用 km 和 km/s。JPL 在目标页说明天问一号数据来自志愿者光学和射电跟踪，目录修订日为 2020-11-05。后段外推采用当时可用的轨道解。脚本按修订日 TDB 日末分段统计。[毅力号 Horizons 元数据](https://ssd.jpl.nasa.gov/api/horizons.api?format=text&COMMAND=-168&MAKE_EPHEM=NO&OBJ_DATA=YES) · [天问一号 Horizons 元数据](https://ssd.jpl.nasa.gov/api/horizons.api?format=text&COMMAND=-9901491&MAKE_EPHEM=NO&OBJ_DATA=YES)

毅力号起飞采用 2020-07-30 11:50:00 UTC，入大气采用飞后重建的 2021-02-18 20:36:50 UTC。C3 公开值 14.49 km²/s² 对应计划的分离轨道。天问一号用公开分钟级时刻 2020-07-23 04:41 UTC 与 2021-02-10 11:52 UTC，后者对应近火捕获制动。[NASA/JPL 飞后重建](https://ntrs.nasa.gov/citations/20230006978) · [JPL 发射手册](https://www.jpl.nasa.gov/news/press_kits/mars_2020/download/mars_2020_launch_press_kit.pdf) · [CNSA 发射记录](https://www.cnsa.gov.cn/n6758823/n6758838/c6809893/content.html) · [火星捕获发布](https://www.cas.cn/kj/202102/t20210218_4778075.shtml)

两条 F5 转移用上述公开时刻约束地心至火星系统质心。积分沿用 F5 的地球与火星引力排除半径，分别为 924,000 km 和 577,000 km。模型位置按原始节点的 TDB 作 Hermite 取样，再比较日心位置差和速度差。表中的积分约束残差是目标质心的空间闭合值。该模型适用于窗口级比较，受力模型与任务机动引起的差异体现在实飞对照中。[F5 精化模型](f5w-window-refinement.md)

## 数值对照

| 指标 | 毅力号 | 天问一号 |
| --- | ---: | ---: |
| Lambert C3，km²/s² | 14.570520 | 13.413332 |
| DE440s 精化 C3，km²/s² | 15.077475 | 13.944686 |
| 参考首节点地心密切 C3，km²/s² | 14.478094 | 11.943343 |
| 目标质心约束残差，m | 0.01457 | 0.02340 |
| 全窗口位置差 P50，km | 50,720 | 1,883,666 |
| 全窗口位置差 P95，km | 54,138 | 2,976,238 |
| 全窗口最大位置差，km | 58,395 | 3,032,607 |

毅力号首节点的 C3 比公开计划值低 **0.011906 km²/s²**。Lambert 和 DE440s 精化出发 C3 分别比计划值高 0.080520 和 0.587475 km²/s²，使用的是发射时刻的地心边界。两条轨迹的最大位置差分别发生在 2020-08-03 02:55 TDB 与 2020-10-09 15:00 TDB。天问一号在修订日及之前的 2,520 点上，P95 为 3,005,647 km。修订日之后的 2,281 点上，P95 为 2,609,026 km。

### 到达时刻

- **相同距离球面**。毅力号 F5 模型比档案提前 **5,483.666 s** 穿过火星系统质心周围 100,000 km 球面。档案隔点降至约 2 小时采样重算时，交点改变 0.02573 s。天问一号档案末点距火星系统质心 345,358 km，该球面交点留空。
- **公开入大气时刻**。按 125 km 参考入大气高度和 3,396.19 km 赤道半径构造 3,521.19 km 的球形近似。毅力号 F5 模型提前 **1,369.607 s** 穿过此球面。档案末点在公开入大气之前 2,579.185 s，当时距火星系统质心 11,645.88 km。模型在公开时刻命中质心，这是计算边界。球面提前量给出简化模型与公开入大气时刻的差值。[NASA 入大气轨迹](https://ntrs.nasa.gov/citations/20240015538) · [JPL 火星半径](https://ssd.jpl.nasa.gov/planets/phys_par.html)

## 交付与复跑

- `D:/SolarSimData/missions/mars2020/mars2020-transfer-comparison.json` 和 `D:/SolarSimData/missions/tianwen-1/tianwen-1-transfer-comparison.json` 提供 `modelTrajectory`、`referenceStates`、`comparisonColumns` 和全部逐时差值。画面叠加时都用日心 ICRF，天问一号可用 `revisionDayEndTdb` 标出档案修订日。
- 原始档案、输出字节数、SHA-256、最大偏差时刻、球面交点括区、隔点敏感性和模型配置均在两份报告 JSON。

```powershell
node --import tsx scripts/validate-mars2020-transfer.mts --check
node --import tsx scripts/validate-mars2020-transfer.mts --tianwen --check
python scripts/validate-mars-transfer-figure.py
```

路径可通过 `SOLAR_SIM_EPHEMERIS_FILE`、`SOLAR_SIM_MARS2020_DIR` 与 `SOLAR_SIM_TIANWEN_DIR` 覆盖。两个 `--check` 都从正式档案重新计算，并比对交付 JSON。改用 `--write` 重建报告及比较数据。
