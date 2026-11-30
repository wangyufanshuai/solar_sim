# F10-c 通用打靶与 2028 地火连续窗口

对应 F10-c 的有界连续出发日、航时搜索和独立传播复验。目标为两次有限燃烧的总理想 Δv。搜索沿用 F8 的停泊轨道、牛顿点质量受力、DE440s 星历和火星捕获分支。[F8 六格基线](f8-earth-mars-windows.md)

## 接口与搜索范围

`optimizeEarthMarsMissionWindows(evaluator, departuresTdbSeconds, flightDays, inputs, options)` 以原网格每轴的最小值和最大值为闭区间。出发时刻为 J2000 起算的 TDB 秒，标称航时以 86,400 s 为一天。`grid` 保存原排序和指标，`selected` 提供最低目标值的可行点、设计和五段轨迹。每个候选均经 `designEarthMarsMission` 和完整传播求解，捕获约束沿用网格判据。目标值相等时保留较早评估的候选。[窗口优化接口](../../app/lib/flight/earthMarsOptimization.ts)

先复算原网格，再将相邻网格坐标各二等分一次，补采样边缘和内部。随后从最优可行样点启用一次局部模式搜索。每轮沿两轴及对角方向试算，全部坐标投影到同一矩形。初始步长为各轴跨度的 1/4，未改进则减半，直到 1/512 或达到 16 轮预算。`local-resolution` 表示在最小步长的采样轮未找到更低目标值。全域证据仅覆盖粗网格，局部证据仅覆盖已试算的方向和步长。

`feasible` 要求传播后的近、远火点高度误差均小于 1 m，且保有正的推进剂余量及采样火星离地高度。原求解器的显式推力或推进剂约束随试算返回。未闭合或模型域错误返回 `unresolved`。整个搜索未找到可行种子时也返回 `unresolved`，保留各点状态供复查。

`solveTargetedMission` 提供独立的有界微分修正，可接收有名称和单位的控制与目标、可选 STM 雅可比、取消信号和让步回调。连续窗口优化对既有有限燃烧打靶结果做外层搜索。窗口接口是同步函数，逐点试算，保留网格胜出轨迹和当前最优轨迹，适用于离线脚本或独立 Worker。[微分修正接口](../../app/lib/flight/missionTargeting.ts)

## 复算结果

六个原格点、九个补采样以及 24 个局部试算均满足该窗口的捕获约束。最优试算为 2028-11-23 00:00 UTC 出发、标称航时 310 天，位于搜索域边界，与原格点最优值相同。总理想 Δv 为 4.988483431 km/s，剩余推进剂为 213.249 kg。选中的捕获解在 28 kN 下燃烧 195.949 s，达到 400 × 12,000 km 设计轨道。搜索沿用 F8 的捕获分支，报告覆盖该分支上已闭合的解。

独立 CSPICE/SciPy 从同一停泊初态连续复算五段，最大位置差 5.674 m、速度差 3.844 mm/s。独立传播的近、远火点高度残差为 −0.094 m 和 −0.506 m。将可用推进剂改为 1,500 kg 或地球推力上限改为 10 kN 时，验证分别得到推进剂和推力约束状态。[候选、约束与误差 JSON](f10-c-targeting-comparison.json)

## 任务脚本与 Worker

`MissionProgram` 接受与 `MissionScript` 相同的物理段，并可插入 `kind: "target-vary-achieve"` 指令。指令的 `endS` 等于前一物理段终点，`controls` 和 `goals` 只引用已出现的段。指令按顺序对当前可见前缀求解，后续指令使用前次结果继续修正。每次的 `targeting` 诊断记录该次求解结束时的残差。修改航时会平移其余时间段和相对点火窗口，保持后续段原有时长。

控制范围及差分步长均以 SI 表示。`departure-epoch` 是 J2000 起算的绝对 TDB 秒，`ignition-time` 从所在段的起点计时。位置、速度、近点半径、远点半径及 B 平面分量都在目标段的末状态求值，使用该段原点及惯性轴。近点、远点和 B 平面采用当前受力模型的参考 GM，读数为瞬时密切根数推得的量。`event-time` 以事件实际 TDB 秒求值，缺少事件时试算报告 `evaluation-error`。

Worker 接收 `{ type: "run-program", requestId, program }`。成功走现有 `progress`、`chunk`、`done`，附加 `done.program.targeting` 和 `done.program.resolvedScript`。后者为可直接重放和导出的 `MissionScript`，其散列与 `done.scriptSha256` 一致。不可达或未收敛时返回 `targeting-failed`，携带 `status` 和 `targeting`。取消仍返回 `cancelled`。失败与取消均不会发布轨迹数据。星历预读窗口覆盖出发时刻与航时边界。

在真实 Edge 中，以 150 s 为初值，按相同 DE440s 受力反求 210 s 时的横向位置。结果为 209.999999984 s，位置残差 0 m，120 个浮点数与 Node 重放逐位一致。取消试算发布 0 个数据块。可用 `node --import tsx scripts/validate-f10-runtime.mts` 复验。[任务程序接口](../../app/lib/flight/missionProgram.ts) · [Worker 协议](../../app/workers/missionSimulation.worker.ts)

## 复跑

```powershell
node --import tsx scripts/validate-f10-targeting.mts --check
node node_modules/vitest/vitest.mjs run app/lib/flight/missionTargeting.test.ts app/lib/flight/earthMarsMission.test.ts app/lib/flight/planetaryConics.test.ts --maxWorkers 1 --cache=false --configLoader runner
```

验证脚本复算 F8 六格，检查所有试算坐标、捕获可行性及目标值排序，并以更严的 TypeScript 积分和本机 CSPICE/SciPy 从同一停车初态复验五段。`--write` 执行同一套验收并更新对比 JSON。数据路径沿用 F8 的 `SOLAR_SIM_EPHEMERIS_FILE`、`SOLAR_SIM_EPHEMERIS_DIR`、`SOLAR_SIM_CSPICE_DLL` 和 `SOLAR_SIM_PYTHON`。[验证入口](../../scripts/validate-f10-targeting.mts)
