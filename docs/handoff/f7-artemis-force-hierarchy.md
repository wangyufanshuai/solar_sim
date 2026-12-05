# Artemis I 滑行受力层级

使用 F7 工程基准选定的 24 小时连续滑行弧，从相同 Orion 初态和同一个 TDB 时刻开始。所有模型使用 DE440 月球、太阳差分点质量和相同 DOP853 配置，唯一变化是地球中心场。

| 模型 | 6 h 位置误差 | 12 h 位置误差 | 24 h 位置误差 | 24 h 相对点质量变化 |
| --- | ---: | ---: | ---: | ---: |
| 点质量 | 5.102 mm | 20.146 mm | 80.007 mm | 0 |
| Earth J2 | 5.090 mm | 20.098 mm | 79.818 mm | 0.190 mm |
| Earth 8×8 | 5.090 mm | 20.098 mm | 79.818 mm | 0.190 mm |

速度结果同样按逐项 JSON 保存。Earth 8×8 在该高空滑行弧上与 J2 相同到当前报告精度。这个结果只说明当前 24 小时弧段的力模型敏感度，不替代近地段、点火段或姿态和阻力建模。

省略项包括月球高阶场、辐射压、大气阻力、RCS 脉冲和后牛顿项。源档案、DE440 版本、坐标和时间尺度沿用 [Artemis 工程基准](f7-artemis-engineering.md)。[逐时刻层级报告](f7-artemis-force-hierarchy-report.json)

```powershell
$env:SOLAR_SIM_ARTEMIS_DIR = 'D:/SolarSimData/missions/artemis-i'
$env:SOLAR_SIM_EPHEMERIS_DIR = 'D:/SolarSimData/ephemeris'
node --import tsx scripts/validate-artemis-force-hierarchy.mts --check
```
