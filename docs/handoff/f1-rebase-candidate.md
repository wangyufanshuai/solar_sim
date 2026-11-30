# F1 画面重放候选

## 当前基线

| 项目 | 值 |
| --- | --- |
| 共同基线 | `codex/f0-f2-a9-base`，提交 `768fcd26` |
| A9 主线 | `codex/solar-sim-mainline-a`，提交 `5659bb82` |
| F0 修订 | `codex/f0-f2-contract`，提交 `cfe25ace` |
| Claude 候选 | `claude/f1-flight-visuals-a9-candidate` |
| Claude 候选 worktree | `D:\CodexWorktrees\claude-f1-flight-visuals-a9\next-web` |
| C1 提交 | `cbb99927` |
| C2 提交 | `219cfe58` |

## 重放结果

C1 和 C2 已从原 `claude/f1-flight-visuals` 重放到共同基线，Git cherry-pick 无冲突。原 `claude/f1-flight-visuals` 分支和工作目录保持原样。

## Claude 侧适配项

F0 修订把 `TrajectorySample.tdb` 从单个 JD number 改为带 `scale` 的 J2000 秒数对象。候选画面代码仍在以下位置按旧 JD number 运算。

- `app/components/flight/FlightView.tsx`
- `app/components/flight/FlightScene.tsx`
- `app/components/flight/trajectoryMath.ts`
- `app/components/flight/trajectoryMath.test.ts`
- `app/components/flight/provisionalEphemeris.ts`
- `app/components/flight/provisionalTimeScales.ts`
- `app/components/flight/timeDisplay.ts`

Claude 需要建立一个画面侧的标量适配函数，把 `TdbTime.secondsSinceJ2000` 转成当前组件使用的连续秒数。显示 JD 时再调用明确的秒数到 JD 转换。轨迹插值、时间轴和事件定位统一使用 J2000 秒数。

`provisionalTimeScales.ts` 可以继续作为 F1 前的临时实现，输入改为 `TdbTime` 或连续 TDB 秒数。F1 的 SOFA 服务接入后，显示层读取 `EphemerisService.fromTdb`。

## C3 并行工作

C3 可以先读取现有 `provisionalEphemeris` 和当前行星位置。它的输出继续标记为临时数据。F2 通过后，C3 的数据入口切换到 `EphemerisEvaluator`，组件字段和镜头接口保持稳定。

## 验收门

- 画面组件通过新的 `TdbTime` 类型检查。
- 轨迹插值在采样点上逐分量一致。
- 同一时刻、同一机位的截图保留 C1/C2 的测量方法。
- `prepareWindow` 和 `fromTdb` 的契约读取方式进入调试信息。
- Codex F1 时间误差报告和 Claude C2 截图使用相同的 TDB 秒数。
