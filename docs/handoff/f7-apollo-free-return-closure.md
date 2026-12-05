# F7-d DE440 自由返回连续事件打靶

达到路线图 F7-d 的返回近地点验收。以现有 CR3BP 夹具的 TLI 位置和 J2000 TDB 历元为起点，仅修正初始速度。地心 ICRF 传播采用地球点质量及 DE440s 月球、太阳差分引力，途中无机动。以下历元均为距 TDB J2000 的秒数。

## 目标与求解

固定历元试验把两个高度调到了指定值，但回程结束前没有定位到真正的近地点。连续打靶让月球和地球近点历元一起变化，并分别约束高度与径向速度。对每个中心求解 `h = |r| − R` 与 `vᵣ = r · v / |r|`，其中月球的 `r`、`v` 同时减去同历元的月球状态。

初值从 CR3BP 的月球近点出发生成。CSPICE/SciPy 将圆型月球状态以 25 级线性过渡替换为 DE440s 状态，并按相同比例加入太阳摄动。在月球近点，以 250 km 的高度和切向相对速度向后传播到原 TLI 位置，向前传播到 45 km 的地球真空近地点。随后使用 F3 DOP853 从 TLI 正向传播，复用 F10 有界微分修正器，同时求解地心 ICRF 的 `Δvx`、`Δvy` 和两个近点时刻。保留初值的 `Δvz` 以选定局部解。四个控制量均未触及边界。

最终 TLI 速度修正为 `[−48.22095150, −106.38951436, −36.88712334] m/s`，范数为 **122.493 m/s**。这是相对 CR3BP 夹具的初速度改变量。

## 独立事件与误差

同一初态、引力常数和星历内核用 CSPICE N0067 直接取星历，再用 SciPy 1.17.1 的 DOP853 独立传播。近点用径向速度负到正的过零定位，地球界面根用半径穿越定位。四个事件依次出现，积分到 534,000 s 时未检出地球或月球表面穿越。

| 事件 | TDB 秒 | 高度 | 相对速度 | 飞行路径角 |
| --- | ---: | ---: | ---: | ---: |
| 月球近点 | 265,846.487112 | 250.000000025 km | 2.605078 km/s | 0° |
| 地球界面入向 | 532,534.658787 | 121.92 km | 11.014265 km/s | −6.211081° |
| 地球真空近地点 | 532,662.732887 | 45.000000380 km | 11.080738 km/s | 0° |
| 地球界面出向 | 532,790.806991 | 121.92 km | 11.014265 km/s | +6.211081° |

对两个设计高度的残差为 **+0.025 mm** 与 **+0.380 mm**。893 个同历元状态的跨实现最大位置差为 **11.39 mm**，最大速度差为 **9.88 µm/s**。TypeScript 的地球近点稠密输出事件比独立根早 **1.01 µs**。报告保留积分设置、求解残差、事件顺序和已核验的内核 SHA-256。[误差报告 JSON](f7-apollo-free-return-closure-report.json)

模型采用真空延拓。入向的界面状态可供后续再入建模使用，真空近地点和出向穿越是同一几何轨迹的诊断量。当前精度数字衡量同一力模型的数值一致性。非球形引力、光压、大气、有限推力和导航误差均未纳入。

## 复跑

本地 DE440s 由 `SOLAR_SIM_EPHEMERIS_FILE` 或 `SOLAR_SIM_EPHEMERIS_DIR` 指定，默认读取 `D:/SolarSimData/ephemeris/de440s.bsp`。`SOLAR_SIM_PYTHON` 可选择已具备 SciPy 和 SpiceyPy 的解释器。先复算初值，再验证冻结结果。

```powershell
node --import tsx scripts/validate-apollo-free-return-closure.mts --derive-seed
node --import tsx scripts/validate-apollo-free-return-closure.mts --check
node node_modules/vitest/vitest.mjs run --maxWorkers=2 app/lib/flight app/lib/astro app/workers/missionSimulation.worker.test.ts kerrReference
node node_modules/typescript/bin/tsc --noEmit --pretty false --incremental false
```

飞行、Astro、任务 Worker 与 Kerr CPU 参考测试共 60 个文件、450 项通过。全仓 TypeScript 检查和两个 `.mts` 验证入口的独立类型检查均通过。Kerr 浏览器脚本使用本机 Edge / SwiftShader 以 96×96 运行完六组对照，高自旋 85° 算例有 3 个分类差异。
