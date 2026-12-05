# F7-d DE440 自由返回回放（2026-12-05）

路线图：F7-d（地月任务回放）。推进的验收：自由返回在 DE440 下的真实解能上页面，事件时刻、近点高度与 Codex 闭合报告一致。

## 做了什么

- `/flight/earth-moon?mission=free-return` 在任务按钮下面加了“CR3BP 设计 / DE440 打靶”切换；`&model=de440` 直接打开 DE440 轨迹。
- 新文件 `app/components/flight/freeReturnDe440.ts`：在页面里跑 Codex 的高保真模型。
  - 初态：CR3BP fixture 的 TLI 状态，加闭合报告里的修正 Δv（122.493 m/s）。修正量从 `f7-apollo-free-return-closure-report.json` 读，代码里没有手写数字。
  - 力模型：地心 ICRF，地球点质量加 DE440 月球、太阳差分引力，用的是 Codex 的 `buildApolloFreeReturnHighFidelityRequest`。
  - 积分：Codex 的 DOP853 生成器 `iterateSpacecraftTrajectory`，设置与报告相同（rtol 2e-14，最大步长 30 s）。
  - 页面卡顿：每 12 ms 让出一次主线程。
  - 采样：每 30 s 一个样本，样本之间用三次 Hermite 插值（近似；近地点处位置误差约 0.1 m）。
- 事件的求法：
  - 地球近地点和 121.92 km 再入界面：用积分器自带的事件求根。
  - 近月点：月心径向速度由负变正的那个样本区间里做二分。二分用的是 Hermite 插值的飞船状态，减去同一时刻的精确 DE440 月球状态。
- 显示方式与 Orion 回放一致：地心、按真实公里画，共转系的 x 轴沿同历元 DE440 地月连线，惯性系的轴固定在 TLI 时刻。
  - **偏离计划表**：表里原写“按瞬时地月距离归一化（近似）”，实际没有做归一化，所以这一处近似也不存在了。
  - 隐藏的图层：L 点、零速度曲线、模型月轨圆。它们属于 CR3BP，这个模型里没有对应的东西。
- 面板内容：
  - 读数：地球高度、月球高度、地心惯性速度。
  - 五个事件（点击可跳转）。
  - 修正 Δv、两个近点高度、再入速度和航迹角、页面内积分步数和用时、模型说明。
  - CR3BP 那边的“撞月 −851 km”提示后面补了一句，告诉读者 DE440 打靶轨迹在哪里看。
- `EarthMoonView.tsx`：`MissionModel` 新增 `free-return-de440` 变体。原来写死的 `model.id !== "artemis"` 判断改成 `"replay" in model`，Orion 和 DE440 自由返回共用这一套。

## 验收

| 条款 | 结果 |
|---|---|
| 页面事件时刻对报告 < 0.01 s | 近月点 −0.000123 s；再入界面入向 +0.0000021 s；近地点 +0.0000016 s；界面出向 +0.0000010 s |
| 两个近点高度对 250 km、45 km < 1 m | 近月点比报告低 0.010 m；近地点比报告低 0.114 m |
| 标记反投影 < 0.5 px | 最大 0.005 px。共转系测了 TLI、近月点、界面入向、近地点 4 个时刻，惯性系测了近月点、近地点 2 个时刻；每个时刻测地球、月球、飞船三个标记，共 18 组 |
| 两种轨迹同机位截图 | `docs/screenshots/f7d-free-return-de440/`：`{cr3bp,de440}-{rotating,inertial}-1440.jpg`、`{cr3bp,de440}-rotating-390.jpg`，时钟都停在真空近地点 |
| 390 px 无横向溢出 | 390 px 下两个模型的 `scrollWidth` 都是 390，超出视口右边的元素为 0 个。1440 px 下两个模型、两种坐标系也都是 0 个 |
| 页面传播耗时 | 浏览器内（Chrome，dev 模式）960–1440 ms，Node 内 1336 ms；接受 17,802 步、拒绝 0 步。都低于 2 s，不需要改成脚本预计算 |

- 页面里的事件时刻与 Node 脚本算出的结果逐位相同。
- 报告值和页面值逐项列在 `docs/handoff/f7d-free-return-de440-check.json`。
- 复现命令：`npx tsx scripts/flight/free-return-de440-check.mts [out.json]`。需要本地 `D:/SolarSimData/ephemeris/de440s.bsp`，或用环境变量 `DE440S` 指定路径。
- 其他检查：
  - `npx tsc --noEmit`：仍是 55 个错误，新代码里没有。
  - `npx vitest run app/components/flight`：205 个测试全部通过。

## 为什么误差这么小但不为零

报告的事件由 Codex 用 CSPICE/SciPy 独立求根得到。页面这边：

- 地球事件用的是同一个积分器的事件求根，残差在微秒级。
- 近月点走的是“30 s Hermite 插值 + 二分”，所以时刻差 0.12 ms，高度差 1 cm。

## 没做的

- 页面没有画月球近点、再入界面的专门标记，只有事件列表和时间条刻度（与 CR3BP 模式一致）。
- 纹理朝向仍是示意（面板里已写明）。
