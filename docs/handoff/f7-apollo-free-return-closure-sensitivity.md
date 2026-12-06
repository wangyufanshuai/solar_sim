# F7-d 连续自由返回闭环局部鲁棒性

本里程碑验证 F7-d 达到设计近地点后，TLI 速度误差如何影响月球和地球的回程几何。以 `8fb98402` 冻结的修正后初态为中心，在两次名义近点的 TDB 历元取样。传播沿用地心 ICRF、地球点质量、DE440s 月球和太阳差分引力。

## 局部导数

逐轴用 `[f(v+h) − f(v−h)] / (2h)` 求导，`h = 0.00005 m/s`。第三列给出连续打靶时固定的 ICRF Z 分量响应。高度和径向速度分别在名义月球、地球近点历元求值。

| 观测量及导数单位 | Δvx | Δvy | Δvz |
| --- | ---: | ---: | ---: |
| 月面高度 km/(m/s) | 1,336.554 | −528.535 | −306.228 |
| 月心径向速度 (m/s)/(m/s) | −715.075 | 171.356 | 122.157 |
| 地球高度 km/(m/s) | 23,224.826 | −9,216.781 | −5,331.964 |
| 地心径向速度 (m/s)/(m/s) | −888,123.709 | 351,458.352 | 203,568.079 |

## 误差与有限扰动

把扰动宽度从 `0.00005 m/s` 加倍到 `0.0001 m/s`，导数最大相对变化为 **0.00922%**。保持扰动宽度、把积分最大步长从 `30 s` 减半到 `15 s`，导数最大相对变化为 **0.0000649%**。两项比较均取对应系数绝对值的较大者作分母，下限为 1 个该行导数单位。两次名义传播的高度差最大为 **0.271 mm**，径向速度差最大为 **14.6 µm/s**。

额外保留 `±0.1 m/s` 和 `±1 m/s` 的有限扰动。以 `Δvx = −1 m/s` 为例，名义月球近点历元的采样高度为 **−473.839 km**。该试算的后续状态属于点质量延拓。冻结历元用于比较初值敏感度，偏离名义轨迹后的近点、入向界面和碰撞事件需要各自重新定位。

## 复跑

```powershell
node --import tsx scripts/validate-apollo-free-return-closure-sensitivity.mts
node --import tsx scripts/validate-apollo-free-return-closure-sensitivity.mts --check
node node_modules/vitest/vitest.mjs run --maxWorkers=2 app/lib/flight/apolloFreeReturnClosureSensitivity.test.ts app/lib/flight/apolloFreeReturnClosure.test.ts app/lib/flight/apolloFreeReturnTargeting.test.ts
node node_modules/typescript/bin/tsc --noEmit --pretty false --incremental false
```

飞行、Astro、任务 Worker 与 Kerr CPU 参考测试共 61 个文件、452 项通过。全仓 TypeScript 和新 `.mts` 入口的独立类型检查通过。完整雅可比、正负扰动结果、积分收敛差、DE440 版本与哈希见 [报告 JSON](f7-apollo-free-return-closure-sensitivity-report.json)。

当前模型覆盖名义无推力弧段的局部灵敏度。导航协方差、燃烧执行误差和大气再入概率仍是单独的工程分析。
