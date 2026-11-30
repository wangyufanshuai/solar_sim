# F5 Lambert 与发射窗口

2026-11-17，F4 已闭合，F5 从纯数值转移求解开始。Codex 工作树为 `D:\CodexWorktrees\solar-f0-f2-contract\next-web`，分支 `codex/f1-time-scales`。

## 第一里程碑

`app/lib/flight/lambert.ts` 实现零圈 universal-variable Lambert。输入是两个 ICRF 几何位置、飞行时间、中心 μ 和顺/逆行与长/短路选择，单位固定为 km、s、km³/s²。输出包括出发/到达速度、转移角、universal variable、半长轴、比能量、迭代次数和分支标记。

`app/lib/flight/launchWindows.ts` 对出发日期 × 飞行时间做确定性网格。每格保留 TDB 时刻、C3、出发/到达超额速度、Lambert 解或失败原因，并发布星历来源、版本、参考中心、坐标系和 μ。无解格点留在结果里，画面层不能把它们当成低代价方案。

当前求解器明确拒绝共线奇异几何和多圈分支。近似抛物线的 Stumpff 函数使用级数展开，负 universal variable 使用双曲函数。全星历精化、引力辅助和多圈 Lambert 属于后续里程碑。

## 数值验收

`scripts/validate-lambert.mts` 用独立固定步长 RK4 传播 Lambert 出发状态，不调用生产 DOP853。一个 7,000 km 地球轨道出发、3,600 s、非共线到达状态的端点位置差要求小于 0.02 km，速度差要求小于 1e-4 km/s。报告为 `docs/handoff/f5-lambert-validation.json`。单元测试覆盖 Stumpff 极限、端点传播、顺行/逆行/长路和输入拒绝。

## 接续

1. 用 DE440 地球和火星系统质心状态生成 2026–2030 的 C3 网格，固定记录地火目标采用 `mars-barycenter`，因为当前 de440s 不含火星物理中心。
2. 对网格最小值与公开地火发射窗口参考做同单位比较，报告日期采样、飞行时间网格和误差。
3. 加入全星历精化，把 Lambert 圆锥曲线作为初值交给已有受力积分器，再做引力辅助候选。

当前接续项已分别落在 `f5-de440-refinement.md` 和 `f5-gravity-assist.md`。全星历射击使用显式影响球排除边界，真实 DE440 报告已通过；引力辅助候选已通过地球/木星双曲飞越不变量检查。

复跑入口：

```powershell
node node_modules/tsx/dist/cli.mjs scripts/validate-lambert.mts
node node_modules/vitest/vitest.mjs run app/lib/flight/lambert.test.ts app/lib/flight/launchWindows.test.ts
```
