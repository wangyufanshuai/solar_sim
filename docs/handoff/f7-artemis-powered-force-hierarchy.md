# Artemis I 动力飞越受力层级

这份诊断固定 Artemis I 去程动力飞越的同一初态、同一有限推力模型、同一 DE440 月球和太阳第三体，比较地球点质量、Earth J2 和 Earth 8×8 三个中心引力模型。计算在地心 ICRF、TDB 下进行，输出网格间隔为 10 s，积分器最大步长为 5 s。

## 输入与参考

初态来自 `f7-artemis-engineering-report.json` 的 2022-11-21 12:40 TDB 节点。该节点在 Orion 执飞档案中逐值存在，位置和速度单位分别为 km 和 km/s。动力段覆盖 3,000 s，有限推力采用工程基准中的 26,700 N、315.1 s 和等效初始质量。第三体采用 DE440 的月球和太阳差分点质量。

执飞档案以 120 s 节点提供参考状态。10 s 比较点位于相邻源节点之间时采用源坐标系内三次 Hermite 插值，终点与源末节点相差约 19.2 µs，按端点节点读取。DE440 文件 SHA-256 为 `c1c7feeab882263fc493a9d5a5b2ddd71b54826cdf65d8d17a76126b260a49f2`。

## 结果

| 中心场 | 最大位置差 | 时刻 | 最大速度差 | 时刻 | 相对点质量最大位置差 | 最近月高度 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 地球点质量 | 875.752635 m | T+1280 s | 11.838682 m/s | T+1360 s | 0 | 130.630330 km |
| Earth J2 | 875.752655 m | T+1280 s | 11.838682 m/s | T+1360 s | 0.000163396 m | 130.630330 km |
| Earth 8×8 | 875.752655 m | T+1280 s | 11.838682 m/s | T+1360 s | 0.000163396 m | 130.630330 km |

Earth J2 相对点质量的最大速度差为 `1.028672×10⁻⁷ m/s`，也在 T+3000 s。当前弧段上 Earth 8×8 与 J2 的报告值相同。初态位置和速度残差均为 0，三种模型均没有 DOP853 拒步。

## 解释边界

点质量、J2 和 8×8 的执飞档案残差包含有限推力方向拟合、公开点火时刻、档案插值和未建模的制导修正。报告把它作为中心引力层级对动力飞越的敏感度诊断。月球高阶引力、太阳辐射压、大气、RCS 脉冲、后牛顿项和制导导航闭环均未加入。

最近月高度使用平均月半径 1,737.4 km，并取 10 s 网格上的最小值。完整逐点结果保存在 [f7-artemis-powered-force-hierarchy-report.json](f7-artemis-powered-force-hierarchy-report.json)。

## 复跑

```powershell
$env:SOLAR_SIM_ARTEMIS_DIR = 'D:/SolarSimData/missions/artemis-i'
$env:SOLAR_SIM_EPHEMERIS_DIR = 'D:/SolarSimData/ephemeris'
node --import tsx scripts/validate-artemis-powered-force-hierarchy.mts --check
```

使用 `--write` 时会按当前仓外数据重新生成报告。输入数据仍位于 `D:/SolarSimData`，没有复制进仓库。
