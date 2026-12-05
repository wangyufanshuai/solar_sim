# S8 ① 太阳边缘星光偏折参考

[参考夹具](../../app/lib/astro/fixtures/solar-deflection-reference.json)可用 `loadSolarDeflectionReference()` 加载。所有方向均为 ICRF 单位向量。夹具有两条日面边缘比较射线，以及正式 S6 Gaia/Hipparcos 目录在 8° 内的 10 个星点。每个星点包含同一星表位置、视 V 与两种 γ 的物理视位置。两种 γ 的日缘射线各自保持相同的视冲量参数 (b=R_\odot)，所以它们的真方向略有差异。

观测基准是 2017-08-21 18:26:00 UTC 的地心。DE440s 给出几何日地方向和距离，星表固定于 J2000，以地心位置施加几何视差。星光当作来自无穷远，沿一阶静态太阳单极模型偏折。省略站心偏移、太阳光行时、观测者运动、二阶偏折、其他星体和等离子体。用于日缘偏折和星场方向检查，现有食甚预设另用站心几何和自行。 [S6 星表来源](s6-near-stars.md)

| 测量 | 结果 |
|---|---:|
| 地心日缘，γ = 1 | 1.751181073″ |
| 同视冲量参数，γ = 0 | 0.875590536″ |
| 双端在无穷远的日缘值 | 1.751190326″ |
| 22 条射线对独立直线积分的最大相对差 | 3.153×10⁻¹⁴ |
| ×1000 方向实测角距与预期的最大差 | 2.091×10⁻⁹″ |

放大方向字段为 `magnifiedDirectionIcrf`，参考倍数由 `displayMagnification` 提供。时间、γ 和数值读数用 `physicalDirectionIcrf` 及 `deflectionArcsec`。独立验证沿直线积分横向引力项，以 (z=b\tan u) 换元并用 Simpson 求积。已有 `lightDeflection.test.ts` 另以精确 Schwarzschild 光线积分检查一阶模型，覆盖日缘到近 90°。 [数值回执](s8-solar-deflection-report.json)

```powershell
$env:SOLAR_SIM_EPHEMERIS_DIR = 'D:/SolarSimData/ephemeris'
$env:SOLAR_SIM_S6_DATA_DIR = 'D:/SolarSimData/catalogs/s6'
node --import tsx scripts/validate-solar-deflection.mts --check
node node_modules/vitest/vitest.mjs run app/components/flight/lightDeflection.test.ts
```

## Codex 物理模块

验证脚本现在使用 app/lib/astro/solarDeflection.ts 的纯函数模型，不依赖页面组件。该模块提供 deflectionRad、apparentElongationRad、deflectStar 和 angleBetween，组件可继续作为视觉适配层。

纯函数测试覆盖日缘 1.751181073″、γ = 0 半值、×1000 显示方向和非法几何。验证结果仍为 22 条射线，最大独立直线积分相对差 3.153×10⁻14。
