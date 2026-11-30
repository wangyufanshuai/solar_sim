# F10-a 任务运行时与 Worker

## 当前接口

`app/lib/flight/missionScript.ts` 定义可序列化的 `MissionScript`。初始状态、推力、比冲与质量使用 m、m/s、N、s、kg。历元用 J2000 起算的 TDB 秒。每段的 `endS` 从任务历元起算，段起点继承前一段终点。时段可用 `sampleStepS` 或显式 `sampleTimesS`。显式样本从段起点起算，需包含 0 和 `(epochTdbS + endS) - (epochTdbS + startS)`，绝对 TDB 严格递增。轨迹结果沿用 `Trajectory` 的 km、km/s、kg、N。

`await runMissionScript(script, context)` 返回分段轨迹、顺序事件、总 Δv、逐段诊断、推进剂账本和脚本 SHA-256。运行前校验 ID、时序、积分选项和整段序列的燃料预算。物理段包括 `propagate`、`impulsive-burn` 和 `finite-burn`。带 `target-vary-achieve` 的任务由 `runMissionProgram` 解析和打靶。[打靶与 Worker 接口](f10-c-targeting.md#任务脚本与-worker)

- 滑行和有限推力段可分别设置 `origin`、`forceModel` 和 `integrator`。未填写的字段各自采用脚本级值，覆盖项使用完整配置。进入新原点时，在段起点用星历平移 km、km/s 状态，保留边界的两侧样本。脉冲段沿用当前原点，起止时刻相同。同刻查询取到达段的状态。
- 有限推力的 `ignitionS` 和 `cutoffS` 从任务历元起算，默认是段起点和终点。段内点火前和关机后继续滑行，F3 DOP853 使用同一套采样时刻和推力不连续边界。固定推力使用 `thrustN` 向量，`steering` 设为 `prograde` 或 `retrograde` 时使用该向量的模作为推力大小。`attitude: "velocity"` 使滑行姿态沿速度方向，燃烧时沿推力方向。
- `forceModel.radiationPressure` 接受 `areaM2` 和可选的 `coefficientOfReflectivity`，用太阳星历和 F3 的球形遮挡计算光压。`circularThirdBody` 接受 `id`、`distanceM`、`timeUnitS` 和两条 ICRF `axes`。该 `id` 的 GM 取自 `thirdBodies`，圆轨道以任务历元为零相位，按 F7 的运算顺序在 km、km/s 中计算后转换为 SI。
- 原点转换、星历第三体和光压需要覆盖任务时段的求值器。`missionEphemerisBodyIds(script)` 给出所需天体，`ephemerisRevision` 记录实际使用的资产版本。只使用圆轨道第三体的脚本可直接运行。

## 浏览器接入

在客户端以模块方式创建 Worker，URL 指向 `app/workers/missionSimulation.worker.ts`。

1. `missionEphemerisBodyIds(script)` 非空时，先用现有 `loadDe440Asset` 取得已校验的 `ArrayBuffer`，以 `{ type: "load", requestId, bytes, revision }` 发送并转移 buffer。收到 `loaded` 后提交任务。Worker 从全部时段收集原点、DE440 第三体和太阳 ID。
2. 发送 `{ type: "run", requestId, script }`。请求 ID 在同一个 Worker 中保持唯一。
3. `progress` 给出已完成段数。 `chunk` 含 `segmentId`、样本起始下标和可转移的 `Float64Array`。每行 15 个数，依次为 TDB、位置三轴、速度三轴、质量、推力三轴和姿态四元数 xyzw。每块至多 256 行。
4. 收到同一请求的 `done` 后发布轨迹。此消息提供段原点、样本数、诊断、事件和推进剂账本。Worker 完成积分及分块准备后一次发布各块与 `done`。
5. `{ type: "cancel", requestId }` 可在积分和分块准备期取消，返回 `cancelled` 且产生 0 个轨迹块。收到 `cancelled` 后可在同一 Worker 发起下一次运行。卸载界面时终止 Worker。

## 段事件

滑行和有限推力段可用 `events` 声明需要报告的事件。每项的 `id` 在段内唯一，作为结果的 `label`。省略列表时使用原有自动事件，空列表关闭该段的事件记录。所有历元均为绝对 TDB 秒。同历元事件按声明顺序输出。

| 声明 `kind` | 参数及结果 |
| --- | --- |
| `periapsis` | 径向速度由负转正时输出近点 |
| `soi` | `radiusM` 为中心球半径。输出进、出两个方向的交点 |
| `entry-sphere` | 使用 `radiusM`，仅记录向内穿过的交点。输出 `kind: "soi"` 和所声明的 ID，与已有回放兼容 |
| `eclipse` | 中心体产生的 `eclipse-in` 和 `eclipse-out`。有光压模型时沿用其遮挡几何。仅请求事件时使用有限日盘外接触 |
| `burn-start`、`burn-end` | 标记有限推力段的实际点火和关机时刻 |
| `staging` | 在滑行段从段起点计 `timeS`，丢弃 `massDropKg` 的干硬件。沿用分离前的位置、速度和推进剂质量 |

几何根由已接受积分步内的稠密输出定位。几何事件只记录时刻，传播继续到段的 `endS`。针对指定球面的打靶可以传入 `event: "soi"` 和 `eventLabel`。以直线穿越两个球面与日盘切线为解析对照，事件偏差均低于 5 µs。Edge 与 Node 对分离及有限推力标注的三个事件逐项一致，两块中的 105 个 Float64 值逐位一致。[真实浏览器验证入口](../../scripts/validate-f10-runtime.mts)

## 验收

Claude 集成基线是 `506567c1`，正式 Mars 2020 PDS 对照随后提交于 `2967c932`。在同一 Codex 工作树复跑 Apollo、Artemis I、毅力号 Horizons 和 PDS、2028 地火的现有校验。原 Artemis I 数值传播与 GMAT 的 24 小时滑行差约 0.312 m，2028 地火与 CSPICE／SciPy 的全程最大位置差为 5.674 m。

```powershell
node --import tsx scripts/validate-f10-runtime.mts --check
node node_modules/vitest/vitest.mjs run app/lib/flight/missionRuntime.test.ts app/workers/missionSimulation.worker.test.ts --maxWorkers 1
node node_modules/typescript/bin/tsc --noEmit --strict --skipLibCheck --esModuleInterop --target ES2017 --module ESNext --moduleResolution Bundler --lib ESNext,DOM,DOM.Iterable app/lib/flight/missionScript.ts app/lib/flight/missionRuntime.ts app/lib/flight/missionRuntime.test.ts app/workers/missionSimulation.worker.ts app/workers/missionSimulation.worker.test.ts scripts/validate-f10-runtime.mts
```

工作台调用 `await loadMissionPreset(id)` 取得可编辑副本。预设 ID 为 `apollo-free-return`、`artemis-opf`、`earth-mars-2028`、`mars2020-tcm3`。Edge 158.0.4370.45 的六次完成运行覆盖四个预设、一版改了推力的 OPF 和三段参考任务。共 4,827 个样本、72,405 个 Float64 值逐位一致，事件、推进剂账本和脚本散列也一致。取消长滑行段产生 0 个块，同一 Worker 随后可继续运行。六次计算和取消期间观测到 0 个超过 50 ms 的主线程长任务。这项运行在独立浏览器验证页内，实际工作台的渲染耗时另行验证。

## Artemis I OPF 预设

`app/lib/flight/fixtures/f10-artemis-opf.json` 使用 F7 的公开 OPF 时刻、已拟合的惯性推力方向和一致的地心受力。脚本依次滑行、执行有限推力、再滑行，保留原档案的不等间隔节点。它是根据档案重建的飞越算例，可由任务工作台编辑和重算。

```powershell
node --import tsx scripts/validate-f10-artemis-preset.mts --check
node --import tsx scripts/validate-f10-runtime.mts --check
```

同历元的 303 个状态与 F7 工程算例最大位置差 0.026 mm、速度差 2.24×10⁻⁸ m/s、质量差 1.46×10⁻¹¹ kg。点火和关机时刻逐值相同。Edge Worker 的 305 条记录包含两个分段端点各自的两侧状态。4,575 个 Float64 值、事件和推进剂账本与 Node 一致。独立 GMAT 对照仍来自原 F7 算例。

## 其余三个预设

| 预设 | 同配置迁移对照 | 结果 |
| --- | --- | --- |
| Apollo 式自由返回 | 1,603 个滑行状态与 F7 地心惯性 DOP853 | 最大位置差 0.313 mm。与原冻结圆型 CR3BP 共转积分最大差 66.277 mm |
| 2028 地火 | 2,198 个样本和五段原点 | 位置、速度和质量逐值一致 |
| 毅力号 TCM‑3 | 重建脉冲后态、B 平面 T/R、入口时刻和入口状态 | 对原 Horizons 导航基准的比较项逐值一致 |

为保持 Apollo 的浏览器确定性，合成月球的正余弦使用相同的固定算式与舍入次序。TLI 的 450 s 比冲及质量参数用于展示推进剂账本。TCM‑3 的推进剂和光压使用原导航报告的假设，收入账本的只有这一段等效脉冲。

```powershell
node --import tsx scripts/validate-f10-presets.mts --check
```
