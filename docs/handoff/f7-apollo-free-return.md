# F7-d Apollo 式自由返回

从 200 km 地球圆停泊轨道一次注入，经过月球远侧，约 5.73 天后返回地球。轨迹是平面地月圆型限制性三体问题的设计解。NASA 的 Apollo 13 飞前自由返回近月点为 210 海里，Apollo 8 的再入界面为 400,000 英尺。本模型选择 250 km 近月点，并沿用 121.92 km 界面高度。 [Apollo 13 审查 §4](https://www.nasa.gov/wp-content/uploads/static/history/afj/ap13fj/pdf/report-of-a13-review-board-19700615-19700076776.pdf) · [Apollo 8 任务报告](https://www.nasa.gov/wp-content/uploads/static/history/alsj/a410/A08_MissionReport.pdf)

[轨迹夹具](../../app/lib/flight/fixtures/apollo-free-return.json)按 [ApolloFreeReturnFixture](../../app/lib/flight/apolloFreeReturn.ts) 提供 1,603 个样本。每个样本都有共转与 ICRF 状态、距两表面的高度及 Jacobi 常数。共转系主星坐标见 `primaries`，ICRF 原点是模型地月质心。参考历元方向取 DE440s 的 J2000 地月状态，随后按圆模型转动。所有事件的 `sampleIndex` 和 `timeS` 可直接用于时间轴。

用地心 Lambert 转移估计月球来向的超额速度，再用拼接圆锥关系得到远侧切向速度初猜。沿 CR3BP 从近月点射击，调整速度直到回程真空近地点达到 45 km。利用平面共转方程的镜像时间反演，从 200 km 交点取得注入后状态，随后从该状态连续积分。TLI 脉冲为 3.461117 km/s。月球偏心、太阳摄动、非球形重力、大气和导航误差均超出该模型范围。

| 量 | 结果 |
|---|---:|
| 近月点 | TLI 后 247,641.08 s，250 km，设计差 −0.018 mm |
| 地球真空近地点 | TLI 后约 495,464.85 s，45 km，设计差 +0.195 mm |
| 地球界面入段 | TLI 后 495,336.68 s，11.010245 km/s、飞行路径角 −6.209° |
| 地球真空界面内窗口 | 495,336.68–495,593.01 s，约 256.34 s |
| Jacobi 峰峰漂移 | 4.201×10⁻¹¹ |
| F3 地心传播独立实现 | 全轨最大位置差 6.659 cm，速度差 0.0581 mm/s，返回近地点时刻差 7.15 µs |

TLI 后两小时和再入界面前两小时的近地弧加密到 30 s，界面附近保留 10 s 节点。11,214 个插值探针的最大位置差为 0.07455 m、最大 Jacobi 绝对误差为 1.944×10⁻⁷。首段用 0.375 s 步长传播对照，位置误差 0.0191 mm。[插值验证与复跑](f10-v1-data-channel.md)

进入界面后仍按真空方程传播到另一侧界面，用来标示几何窗口和比较近地点。画面播放实际回程可停在 `earth-interface-in`。F3 对照在惯性系中重算地球和月球引力，含地心坐标的月球间接项，使用相同的圆轨道假设。 [对照报告](f7-apollo-free-return-report.json)

```powershell
$env:SOLAR_SIM_EPHEMERIS_DIR = 'D:/SolarSimData/ephemeris'
node --import tsx scripts/validate-apollo-free-return.mts --check
node node_modules/vitest/vitest.mjs run app/lib/flight/apolloFreeReturn.test.ts
```
