# S4 默认太阳 GM 修正与十年误差

2026-11-16，分支 `codex/f1-time-scales`，根据 `docs/handoff/user-decisions.md` 中已批准的 IAU GM 决策实施。

默认太阳 GM 采用 IAU 2015 B3 的名义参数 `1.3271244e20 m³/s²`，现有 `G * mass` 积分器中的太阳质量由 `SOLAR_GM_NOMINAL / G_SI` 推导。入口为 `app/data/planetsJ2000.ts`，构造与 `resetFromEphemeris()` 都读取该默认值。采用这一名义参数是用户批准的模型选择。[IAU 2015 B3](https://www.iau.org/common/Uploaded%20files/IAUGA2015-Resolution-B3-recommended-nominal-conversion.pdf)

对照采用同一份 J2000 初态、101 个天体、Newton 引力和默认 J2 配置，比较旧舍入太阳质量与批准后的默认参数。参考为 `public/data/horizons-validation-j2000.json` 中的日心黄道几何位置，终点为 J2000 后 3652.5 日。

验证脚本已把长区间拆为最多一天的请求，每次验证实际积分模式为 DP 且推进完整请求时长。两次运行的回退数均为 0，分别完成 354140 和 354139 个接受步，拒绝步均为 3653。原脚本直接请求多年区间会进入交互路径的步数预算保护，本次参考比较采用完整自适应积分。

| 天体 | 旧参数误差 km | IAU 参数误差 km |
| --- | ---: | ---: |
| 水星 | 837901.862 | 561.947 |
| 金星 | 662837.812 | 261.961 |
| 地球 | 591223.469 | 8810.375 |
| 月球 | 1023685.221 | 721152.408 |
| 火星 | 477984.999 | 228.470 |
| 木星 | 320927.803 | 180.932 |
| 土星 | 140270.993 | 261.643 |
| 天王星 | 25079.884 | 2977.800 |
| 海王星 | 10470.605 | 565.146 |
| 冥王星 | 336581.545 | 331482.904 |
| 谷神星 | 367922.788 | 124.987 |

各天体残差来自当前完整积分模型。地球、月球、天王星和冥王星仍需独立的模型与初态分析，F2 的星历求值将使用 DE440 数据，并单独生成对匹配参考中心的误差报告。既有计划中的“修正后约 500 km”应按上表各天体实测值理解。

原始运行数据在 `solar-gm-legacy.json` 与 `solar-gm-iau.json`，包含各检查时刻的误差、实际太阳 GM、步数和耗时。

复跑命令如下。

```powershell
$env:S4_PART2 = '0'
$env:S4_MODES = 'newton'
$env:SUN_GM = 'legacy'
node node_modules/tsx/dist/cli.mjs scripts/s4-horizons-error.mts
$env:SUN_GM = 'iau'
node node_modules/tsx/dist/cli.mjs scripts/s4-horizons-error.mts
```

四个定向回归文件共 47 项通过，覆盖默认太阳 GM、重置、卫星引力、执行策略和 Kerr 参考。修改模块的严格 TypeScript 检查通过。

画面接续由 Claude 在集成 GM 提交后完成，受影响视图按新默认物理参数重拍同机位基线。当前 `/flight` 的行星仍来自临时星历，C3 的 DE440 接入使用后续 F2 提交。
