# F3 航天器动力学加固交付

2026-11-17，分支 `codex/f1-time-scales`。本提交整理 F3 内核、独立数值对照和可供 `/flight` 接入的合成轨迹。它没有修改 Claude 的视觉组件或现有发射场景。

## 内核

- `spacecraftDynamics.ts` 提供 SI 单位的有限推力轨迹积分。
- `dop853.ts` 使用 SciPy 同源 DOP853 数值表，含嵌入式误差估计和连续输出。
- `spacecraftForces.ts` 分离受力模型，包含中心点质量、未归一化 J2–J20、可配置中心极轴、第三体潮汐、Schwarzschild 1PN、太阳光压和大气阻力。
- 燃料耗尽会在干质量根处截断积分，燃烧开始/结束、近拱点、SOI、地影和分级事件通过内部步连续输出定位。
- 已知推力不连续点通过 `maneuverTimesS` 作为积分边界。分级会实际扣除 `massDropKg`，并保持位置和速度连续。
- 第三体适配器要求参考坐标系与积分坐标系一致。attitude 是机体到轨迹坐标的主动单位四元数，F3 合成数据的名义主发动机轴是机体 +X，输出仍遵守 Trajectory 契约。

## 合成轨迹

这些数据用于画面联调，名称明确为 synthetic，不代表真实 Artemis I 任务。

- `app/lib/astro/fixtures/synthetic-finite-thrust.json`
  - 241 个采样点，30 秒间隔。
  - 地心 400 km 起步，50000 kg 初始质量，20000 N、Isp 450 s，900 s 后分级。
  - 事件包含燃烧、分级和近拱点，分级实际扣除 4000 kg。
  - thrustAxisBody 明确为 [1, 0, 0]，推力方向与姿态通过自动测试逐样本核对。
- `app/lib/astro/fixtures/synthetic-lunar-perturbation.json`
  - 48 小时、2881 个采样点，60 秒间隔。
  - 月球位置和速度来自 DE440s，作为地月第三体潮汐源。

`generate-spacecraft-fixtures.mts` 是唯一生成入口，避免旧的 Artemis 命名让合成数据被误读为真实任务。

## 数值验收

`docs/handoff/f3-dynamics-validation.json` 保存逐样本结果。

| 对照 | 结果 |
| --- | ---: |
| Kepler 偏心轨道，3 周期 | 最大位置差 1.65e-6 m，最大速度差 5.30e-10 m/s，最大相对能量差 1.51e-14 |
| 事件根 | 3 次近拱点，最大时刻差 2.97e-8 s |
| SciPy Radau 独立受力实现，6 小时低轨 | 最大位置差 9.66e-4 m，最大速度差 1.08e-6 m/s |
| 有限推力轨迹 Hermite 中点 | 最大差 0.030 m |
| 月球摄动轨迹 Hermite 中点 | 最大差 0.383 m |
| ISS Horizons 短弧 | 最大位置差 0.838 km，最大速度差 9.17e-4 km/s |
| Juno Horizons 30 天 | 最大位置差 83.429 km，最大速度差 6.42e-5 km/s |
| New Horizons Horizons 30 天 | 最大位置差 4.013 km，最大速度差 3.10e-6 km/s |

ISS、Juno 和 New Horizons 的残差是受力模型与任务真实动力学之间的差异，不能被解释为积分器误差。当前报告明确记录了模型缺项。

独立外部对照已经补齐。GMAT R2026a 纯点质量模型的 121 个 60 秒状态最大位置差为 0.100346941 m，最大速度差为 0.000119430 m/s，逐状态记录见 `docs/handoff/f3-gmat-pointmass-validation.json`。Vallado SGP4 标准向量的正常 603 行最大位置差为 8.122e-9 km，最大速度差为 8.529e-10 km/s；官方 Lyddane 边界案例单独记录，最大差约 0.964 km，无效输入按预期拒绝，完整报告见 `docs/handoff/f4-sgp4-vallado-validation.json`。GMAT 的 PrimaryBodies/JGM2 谐波资源路径仍是后续高保真重力模型对照的独立事项。

## 回归

本轮已通过：

- F2、F3 相关 Vitest 113 项。
- 严格 TypeScript 检查。
- Kerr reference 定向回归和 `scripts/kerr-v4/validate.mts`，报告保存在 `f3-kerr-regression.json`。
- A7 96/96，报告保存在 `f3-a7-regression.json`。

浏览器报告 JSON 是测量证据，后续运行会改写它们。复跑后应检查 diff，并在需要时恢复基线报告。
