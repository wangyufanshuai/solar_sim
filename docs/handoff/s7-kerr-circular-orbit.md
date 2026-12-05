# S7 Kerr 圆轨道独立验收

本验收使用现有 `geodesicStartVelocity`、`integrateObserver` 和 `geodesicInvariants`，在 Kerr–Schild 坐标中对赤道面类时圆轨道做一周固有时积分。数值积分采用 RK4，`hScale = 10^{-3}`。正向与反向分支都覆盖，半径取 4 和 8，旋转参数取 0、0.5、0.9、−0.8。

## 解析式

令分支 (s in {+1,-1})，几何单位 (M=1)。

[
Omega_s = rac{s}{r^{3/2}+s a}
]

[
E_s = rac{r^{3/2}-2sqrt r+s a}
 {r^{3/4}sqrt{r^{3/2}-3sqrt r+2s a}}
]

[
L_s = rac{s(r^2-2s asqrt r+a^2)}
 {r^{3/4}sqrt{r^{3/2}-3sqrt r+2s a}}
]

相对于共动径向方向的陀螺转角为

[
Deltapsi_s =
s,2pileft(1-sqrt{1-rac3r+rac{2s a}{r^{3/2}}}ight).
]

实现位于 `app/lib/flight/kerrCircularOrbit.ts`，验证入口为 `scripts/validate-kerr-circular-geodesic.mts`。

## 结果

| 量 | 最大绝对误差 |
| --- | ---: |
| 坐标角速度 | (2.0400	imes10^{-10},M^{-1}) |
| 陀螺进动 | (6.4428	imes10^{-7},mathrm{rad}) |
| (E,L,K,H) 漂移 | (2.2382	imes10^{-13}) |
| 一周末半径误差 | (1.0361	imes10^{-6},M) |

六个算例全部满足验收门槛。圆轨道的正反向分支符号保留在角速度和进动结果中，避免把反向轨道的负角位移误写成正值。

## 复跑

```powershell
node --import tsx scripts/validate-kerr-circular-geodesic.mts
node --import tsx scripts/validate-kerr-circular-geodesic.mts --check
node node_modules/vitest/vitest.mjs run app/lib/flight/kerrCircularOrbit.test.ts app/lib/kerr-v4/kerrGeodesicObserver.test.ts
```

完整逐算例数据见 `s7-kerr-circular-orbit-report.json`。验证范围覆盖 `app/lib/flight/kerrCircularOrbit.ts`、一般测地线积分器和现有 Kerr 回归入口，静止相机与一般下落观测者的行为纳入回归检查。
