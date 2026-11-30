# F5 地火发射窗口初筛

2026-11-18，F5 的 DE440s 零圈 Lambert 地火 C3 网格已按日心状态重算。Codex 工作树为 `D:\CodexWorktrees\solar-f0-f2-contract\next-web`，分支 `codex/f1-time-scales`。

## 网格定义

`validate-de440-launch-windows.mts` 使用仓库外 `D:\SolarSimData\ephemeris\de440s.bsp`，出发日期为 2026-01-01 至 2030-12-31，每 14 天一个点；飞行时间为 100–420 天，每 10 天一个点。总计 131 个出发日期、33 个飞行时间和 4,323 个网格格点。

状态取自 DE440s 的日心 ICRF，出发与到达速度也相对太阳取值。出发目标是 `earth`，到达目标是 `mars-barycenter`，因为当前短内核不含火星物理中心。中心 μ 使用 `DE440_GM[10] / 1e9`，即 132712440041.27942 km³/s²。每格保留 UTC 与 TDB 时刻、C3、出发/到达超额速度、Lambert 解、迭代次数或失败原因。报告为 `f5-earth-mars-grid.json`。

这是 Lambert 圆锥曲线初筛。它没有加入地球停泊轨道、发射场纬度、发射方位、有限推力、深空修正、火星捕获或引力辅助，因此网格最小值不能直接当作火箭任务的可执行 C3。

## 当前结果

网格有 4,323 个可求解格点，没有丢弃失败格点。最小点为：

| 出发 | 到达 | 飞行时间 | C3 | 出发 v∞ | 到达 v∞ |
| --- | --- | ---: | ---: | ---: | ---: |
| 2028-11-30 | 2029-10-16 | 320 d | 9.0189 km²/s² | 3.0031 km/s | 3.2620 km/s |

旧网格以太阳系质心为坐标原点，却使用太阳的引力参数。改用日心状态后，最低格点仍为 2028-11-30、320 天，初筛 C3 由 9.075467 变为 9.018890 km²/s²。高 C3 区域对参考中心更敏感，最大变化在 2030-10-03、140 天。同日的 310/320/330 天格点及该高 C3 格点，用独立固定步长 RK4 传播 Lambert 初值，900 s 步长下最大到达位置差 0.312 m，最大到达速度差 4.04e-11 km/s。1800 s 与 900 s 的步长复核见 `f5-lambert-validation.json`。Claude 的现有静态资产可随下一次 F5 联调从新版日心网格重建。

NASA/JPL 教学资料给出的理想 Hohmann 地火转移约 259 天，并明确说明真实任务会使用 Hohmann 变体；NASA/JPL 任务资料中的任务案例把 C3=11.4 km²/s²作为一个实际任务术语示例，NASA 的火星任务参考案例给出 C3=17、低时可到约 11 km²/s²。它们的任务约束和年份与本网格不同，只用于数量级检查，不能作为逐点误差真值。参见 [NASA/JPL 地火窗口说明](https://www.jpl.nasa.gov/edu/resources/lesson-plan/lets-go-to-mars-calculating-launch-windows/)、[JPL 的 C3 示例](https://www.jpl.nasa.gov/blog/2007/9/september-3-2007) 和 [NASA/JPL Mars Formulation 参考案例](https://tdglobal.ksc.nasa.gov/servlet/sm.web.Fetch/Mars_KSC_Woolley.pdf?did=940307&rhid=1000&type=released)。

按同一份 NASA/JPL 圆轨道假设独立计算的 Hohmann 基线在 `f5-earth-mars-hohmann.json`：飞行时间约 258.3 天、发射相位约 44.6°、C3 约 8.579 km²/s²。它用于检查公式和单位，不能要求实际 DE440 窗口在有限日期/飞行时间网格中恰好命中该值。

## 下一步

1. 以网格低 C3 区域为初值，调用现有有限推力/受力积分器做全星历精化。
2. 用同一个目标中心和时标加入地球停泊轨道、火星到达 v∞ 与发射窗口约束。
3. 再做引力辅助候选。每个候选保存行星序列、飞越时刻、近拱高度、v∞ 变化和失败原因。
