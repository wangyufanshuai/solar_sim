# F7-d 高保真自由返回重新打靶

本里程碑把 CR3BP 自由返回夹具的 TLI 初态放入 DE440 月球和太阳第三体受力模型，在固定 TDB 历元上做二维 TLI 速度修正。控制量是地心 ICRF 的 `Δvx` 与 `Δvy`，单位为 `m/s`。`Δvz` 固定为零。

## 目标定义

求解器使用两个固定历元目标。

- `271,200 s TDB` 的月面高度为 `250 km`
- `495,464.84560178476 s TDB` 的地球高度为 `45 km`

月面目标是固定历元高度，报告没有把离散采样中的最低高度当作连续近月点。传播在地心 ICRF 中进行，包含地球点质量与 DE440 月球、太阳的直接差分点质量引力，省略地球谐场、大气、推进执行误差和导航不确定度。

## 结果

有界微分修正收敛，TLI 控制量为 `Δvx = 1.3369608171 m/s`、`Δvy = 0.4982490915 m/s`，两项控制均未触及边界。高精度复传播的目标量为 `249.9999668440 km` 和 `45.0001921606 km`，相对目标 `250 km` 与 `45 km` 的残差分别为 `−0.0000331560 km` 和 `+0.0001921606 km`。

高精度复传播使用 DOP853，相对容差 `2×10^-13`，最大步长 `30 s`，接受步 `16,518`，拒绝步 `0`。再以相对容差 `2×10^-14`、最大步长 `15 s` 的同模型传播作为数值参考，两项目标量差为 `+8.15×10^-9 km` 和 `−4.04×10^-5 km`。这组差值是积分收敛误差指标，不是与真实任务档案的误差。

高精度传播检出 `495,455.28273016185 s TDB` 的地球界面入向穿越。本次传播在回程目标历元截止。连续近月、返回近地点及完整回程拓扑仍待事件打靶验证。

## 复跑与检查

```powershell
node --import tsx scripts/validate-apollo-free-return-targeting.mts
node --import tsx scripts/validate-apollo-free-return-targeting.mts --check
node node_modules/vitest/vitest.mjs run --maxWorkers=2 app/lib/flight/apolloFreeReturnTargeting.test.ts app/lib/flight/missionTargeting.test.ts app/lib/flight/apolloFreeReturnHighFidelity.test.ts app/lib/flight/apolloFreeReturn.test.ts
```

F7 打靶、传播和积分器 5 个测试文件共 36 项通过，全仓 TypeScript 检查通过。完整数值、控制量、目标残差、DOP853 接受/拒绝步数、事件时刻和 DE440 内核 SHA-256 见 [报告 JSON](f7-apollo-free-return-targeting-report.json)。

## 证据边界

本报告证明了给定力模型和两个冻结历元下的局部数值打靶收敛。它没有证明真实任务可飞、再入气动可行、制导可执行或与 Apollo 导航档案一致。后续若要把目标改为连续近月点、入口界面和飞行路径角，需要新增事件定位与相应的三轴或时刻控制，并单独提交误差报告。
