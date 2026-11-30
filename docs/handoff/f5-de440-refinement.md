# F5 DE440 全星历精化

## 当前实现

`app/lib/flight/lambertRefinement.ts` 用 Lambert 零圈解作为出发速度初值，在日心 ICRF 坐标中调用已有 DOP853。第三体位置和速度从 DE440 evaluator 读取，当前候选包括地球和火星质心。有限差分三维射击会迭代出发速度，使到达时刻的位置回到 DE440 的火星质心状态。

Lambert 的出发/到达点位于行星中心，而日心第三体点质量在行星中心奇异。当前接口因此支持 `distanceExclusionRadiusM`，在影响球内平滑排除该行星的直接吸引，只保留太阳因行星运动产生的间接项。这个参数是 patched-conic handoff 近似，必须进入 provenance，不能解释成近行星轨道动力学已经完成。

## 实际 DE440 验收

脚本 `scripts/validate-de440-refinement.mts` 复用 F5 网格最小点：2028-11-30 出发、2029-10-16 到达、320 天。中心为太阳，目标为地球到火星质心，第三体 μ 来自 DE440。地球排除半径为 924,000 km，火星排除半径为 577,000 km，采样 1 小时，DOP853 最大步长 1 小时。

报告 `docs/handoff/f5-de440-refinement.json` 的当前结果：

- 射击修正 3 次收敛；
- 到达位置残差 0.001914 km；
- 出发速度相对 Lambert 初值修正 0.09261 km/s；
- 到达火星 v∞ 3.27734 km/s；
- 星历版本 `de440s-c1c7feea`。
- 影响球排除半径：地球 924,000 km，火星质心 577,000 km；距离软化为 0。

位置残差是对 DE440 火星质心终点的数值验收。v∞ 是任务量，不是误差。排除影响球内的近行星段需要后续 patched-conic 出入球模型或任务级轨道源，当前结果用于窗口初筛和全星历日心段精化。

复跑：

```powershell
node node_modules/tsx/dist/cli.mjs scripts/validate-de440-refinement.mts
```
