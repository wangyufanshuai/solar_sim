# S8 ③ 水星近日点进动的一阶后牛顿独立基准

这是对现有 S8 ③ 页面闭式数值的独立动力学复核。使用 DE440 J2000 的水星日心 ICRF 初态，分别在孤立太阳二体模型中传播 Newtonian 和 Schwarzschild 一阶后牛顿模型，时间跨度为 100 个儒略年。状态时标为 TDB，积分单位为 SI。

## 受力模型

Newtonian 算例只使用太阳点质量。1PN 算例在同一太阳点质量上加入现有 `spacecraftDerivative` 的静态球对称 Schwarzschild 修正。近日点由 DOP853 的 `periapsis` 事件根定位，再用相同初态在这些事件历元重新取样。近日点方向由瞬时偏心率向量在初始轨道平面上的无绕回角度拟合得到。

其他行星、太阳 J2、太阳四极矩变化、小行星摄动和天文历表拟合均未加入。结果用于隔离一阶太阳 Schwarzschild 项，实际天体力学的总进动还包含这些项。

## 结果

| 量 | 数值 |
| --- | ---: |
| 初始半长轴 | 57,909,074.636 m |
| 初始偏心率 | 0.2056301618 |
| 水星轨道周期 | 7,600,531.950 s |
| 100 年近日点数 | 415 |
| Newtonian 进动 | −7.97×10⁻⁸ arcsec/世纪 |
| Schwarzschild 1PN 数值进动 | 42.9806443 arcsec/世纪 |
| 闭式值 `6πGM/(a(1−e²)c²)` | 42.9806508 arcsec/世纪 |
| 1PN 相对误差 | 1.52×10⁻⁷ |

Newtonian 残差是有限步长和近日点事件提取误差。1PN 数值结果与闭式结果相符。两次传播各接受 146,105 步，拒步数为 0。

完整的受力省略项、DE440 散列、每个实现的积分诊断和复算数字在 [s8-mercury-perihelion-1pn-report.json](s8-mercury-perihelion-1pn-report.json)。

## 复跑

```powershell
$env:SOLAR_SIM_EPHEMERIS_DIR = 'D:/SolarSimData/ephemeris'
node --import tsx scripts/validate-mercury-perihelion-1pn.mts --check
```

本项复用仓外 `D:/SolarSimData/ephemeris/de440s.bsp`，没有下载新数据，也没有修改页面物理参数。
