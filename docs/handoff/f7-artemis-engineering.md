# Artemis I 地月工程基准

基准包含一段 24 小时滑行和 2022 年 11 月 21 日的去程动力飞越（OPF）。两段都从指定的 Orion 执飞状态起算。输入、误差和 GMAT 配置见[误差报告](f7-artemis-engineering-report.json)。[CCSDS OEM](../../app/lib/flight/fixtures/artemis-engineering.oem)采用地心 ICRF、TDB、km 和 km/s，保留两个不相连的区间。

## 滑行外推

18,255 个原始相邻区间通过 120 秒采样间隔检查。排除公开点火前后各 300 秒覆盖的 115 个区间，并排除位置与端点速度梯形积分差超过 20 m、或速度与点质量加速度梯形积分差超过 0.05 m/s 的 323 个区间。两段连续区间达到 24 小时。取最早的合格弧，在两端各预留至少 10 分钟，固定 2022-11-23 00:44 TDB 原始节点，向前传播至 11 月 24 日 00:44 TDB。连续性筛查能识别档案突变和表列机动，较小的 RCS 扰动仍可能留在残差中。[Orion 档案及导入](f7-artemis-i.md) · [点火表](https://ntrs.nasa.gov/citations/20240003648)

| 外推 | 位置误差 | 速度误差 |
| --- | ---: | ---: |
| 6 小时 | 5.102 m | 0.468 mm/s |
| 12 小时 | 20.146 m | 0.925 mm/s |
| 24 小时 | 80.007 m | 1.849 mm/s |

受力为地球点质量和日、月差分引力，天体状态取 DE440s，GM 采用 DE440 配套常数。DOP853 最大步长从 120 s 减到 60 s，721 点最大位置差为 0.0051 mm。重力场高阶项、1PN、辐射压、阻力和姿控脉冲均未建模。

## 去程动力飞越

- 执飞初态取 12:40 TDB。按公开表输入 12:44:14 UTC 点火、149.6 s 持续时间，推得 12:46:43.600 UTC 关机。积分事件回读与两个输入时刻一致，时刻精度继承公开点火记录的 1 s。
- 使用 OMS-E 名义推力 26.7 kN、比冲 315.1 s 及飞后标量 Δv 178.640232 m/s。由火箭方程反算 23,012.118 kg 等效点火质量，估计消耗 1,292.629 kg。用 12:48 TDB 的首个关机后速度节点拟合固定 ICRF 推力方向。质量、推力历史和方向均属于此重建模型。
- 24 个留出节点的最大位置差为 706.056 m，最大速度差为 9.674 m/s，两项均发生在 13:02 TDB。积分最大步长减半的全弧位置差为 0.251 mm。
- 公开最近月点为 12:57 UTC、约 81 mi（130.36 km）。执飞档案的月心径向速度根给出约 12:57:37.074 UTC、130.393 km。重建为约 12:57:36.420 UTC、130.617 km，分别较档案早 0.654 s、高 223.718 m。高度按 1,737.4 km 平均月半径计算。[发动机表](https://ntrs.nasa.gov/citations/20240003648) · [飞后 Δv](https://ntrs.nasa.gov/citations/20230010480) · [NASA 最近月点](https://www.nasa.gov/blogs/missions/2022/11/21/artemis-i-flight-day-six-orion-performs-lunar-flyby-closest-outbound-approach/)

## 同模型 GMAT 交叉传播

实际运行本机 GMAT R2026a，使用同一 de440s SPK、点质量 GM、初态、事件时刻、推力和质量流率。GMAT 的 PrinceDormand78 与 DOP853 独立积分。初态、推力和报告统一指定 ICRF。曾以 MJ2000Eq 数值直接对照，OPF 差 128.55 m，改用 ICRF 接口后降至下表结果。这里的差值衡量计算复现性。对执飞状态的残差见前两节。

| 比较 | 节点 | 最大位置差 | 最大速度差 | 最大历元差 |
| --- | ---: | ---: | ---: | ---: |
| 滑行 | 721 | 0.312 m | 0.00042 mm/s | 0.835 µs |
| OPF | 303 | 0.0794 m | 0.0411 mm/s | 0.835 µs |

OPF 质量差最大 0.0060 g。验证脚本要求位置差 < 1 m，并对速度、历元和质量设单独阈值。OEM 两段 1,024 个节点用现有导入器回读，历元、位置和速度逐值一致。

## 复跑与画面交接

```powershell
node --import tsx scripts/validate-artemis-replay.mts --check
node --import tsx scripts/validate-artemis-engineering.mts --check
```

复用 `SOLAR_SIM_ARTEMIS_DIR` 与 `SOLAR_SIM_EPHEMERIS_DIR`。可用 `GMAT_CONSOLE_PATH` 指向 GMAT 可执行文件。工程脚本把本次 GMAT 脚本、标准输出和状态 CSV 放入 `tmp/artemis-engineering/` 下独立目录，用 `--write` 重建 OEM 与误差报告。

画面可用 `importOem` 后按 segment 取样。第 0 段为 OPF 重建，第 1 段为滑行外推。执飞仍用 F7-a 原档案，按相同 TDB 读取。滑行误差曲线读 `coast.residualCurve`，飞越误差读 `poweredFlyby.residuals`，点火、关机和最近月点读同名键。拟合点标记为 `direction-fit`。公开资料提供计划与实际标量 Δv，当前 OEM 是基准重建轨迹。
