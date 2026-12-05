# F10 积分收敛基准

本基准复用四个现有任务预设，在保持力模型、DE440 版本、样本历元、输出样本时刻、事件定义和绝对容差不变的情况下，只改变 DOP853 的相对容差。每个任务使用 `1e-9`、`1e-11`、`3e-13`、`3e-14` 四档，最紧的一档作为数值收敛参考。

参考结果用于测量积分误差随容差变化的趋势。它属于同一物理模型的数值参考，任务档案和 GMAT 对照仍承担独立参考的职责。

## 末状态和事件收敛

| 任务 | 1e-9 位置差 | 1e-11 位置差 | 3e-13 位置差 | 基线脚本到参考位置差 | 3e-13 事件时刻差 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Apollo 自由返回 | 0.0000724837 m | 0.0000724837 m | 0.0000724837 m | 0.000326655 m | 0.0944128 µs |
| Artemis OPF | 0.00000375981 m | 0.00000627868 m | 0.00000869757 m | 0.0000302109 m | 0 |
| 2028 地火 | 45.0643 m | 1.52161 m | 0.169644 m | 0.169644 m | 40.4120 µs |
| Mars 2020 TCM-3 | 0.0850810 m | 0.0164240 m | 0.0206216 m | 0.0442298 m | 1.54972 µs |

位置差表中的参考是同一任务最紧容差结果，Artemis 的纳米级非单调变化已保留为实际浮点结果。2028 地火任务在 `1e-9 → 1e-11 → 3e-13` 阶段显示出明显的数值收敛，末状态位置差由 45.0643 m 降到 0.169644 m。Mars 2020 任务的误差已经进入厘米级，最后两档受样本边界和浮点舍入影响，不能用单调性推断物理模型误差。

## 运行配置

- 内核：DE440s，版本和 SHA-256 沿用任务工作台的冻结输入
- 任务：`apollo-free-return`、`artemis-opf`、`earth-mars-2028`、`mars2020-tcm3`
- 比较量：所有样本位置和速度、每段末状态、质量、事件时刻、总 Δv、推进剂用量和剩余量
- 运行脚本：`scripts/validate-f10-integrator-convergence.mts`
- 数值模块：`app/lib/flight/missionConvergence.ts`
- 报告：`f10-integrator-convergence-report.json`

复跑命令如下。

```powershell
node --import tsx scripts/validate-f10-integrator-convergence.mts
node --import tsx scripts/validate-f10-integrator-convergence.mts --check
node node_modules/vitest/vitest.mjs run app/lib/flight/missionConvergence.test.ts app/lib/flight/missionRuntime.test.ts
```

## 解释边界

这组数字给出积分器和容差选择带来的变化。它没有替代地面轨道确定、发动机执行误差、未建模姿态、非球形场截断、辐压和大气模型误差。任务对档案或 GMAT 的差值继续使用各自的 F10 交接报告。
