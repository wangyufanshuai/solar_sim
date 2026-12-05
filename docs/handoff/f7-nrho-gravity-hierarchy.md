# NRHO 地球重力场层级

三种传播使用同一 J2000 TDB Earth-centred ICRF 初态、同一 DE440 月球和太阳差分点质量、同一 DOP853 配置，唯一变化是地球中心引力模型。传播时间为 6.5622362557 天。

| 地球模型 | 接受步数 | 周期末相对点质量位置差 | 周期末相对点质量速度差 |
| --- | ---: | ---: | ---: |
| DE440 点质量 GM | 3,153 | 0 m | 0 m/s |
| C20 J2 | 3,154 | 3.244 m | 8.088×10⁻⁶ m/s |
| 完整 8×8 | 3,154 | 3.244 m | 8.088×10⁻⁶ m/s |

8×8 与 J2 在本算例的输出中相同到报告精度。原因是轨道主要位于地月距离尺度，J2 之外的高阶项快速按半径衰减。这个结果只适用于当前远月 NRHO 弧段，近地段和再入段仍需要更高阶场。

球谐系数来自仓库内的 Earth 8×8 夹具，地球体轴使用 PCK00011 的 IAU 方向，坐标为 ICRF。省略月球球谐、辐射压、大气和推力。[逐项报告](f7-nrho-gravity-hierarchy-report.json)

```powershell
$env:SOLAR_SIM_EPHEMERIS_DIR = 'D:/SolarSimData/ephemeris'
node --import tsx scripts/validate-nrho-gravity-hierarchy.mts --check
```
