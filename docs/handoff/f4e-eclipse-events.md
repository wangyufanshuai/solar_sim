# F4-e：/flight 接入进出影事件（2026-11-18）

路线图：F4 画面侧（`claude-next-plan.md` “2026-11-18 之后”表的 F4-e）。验收：28 个事件时刻等于 Codex 夹具，顺序、方向一致。结果：28 个全部逐值相等（差 0 s），顺序、方向、边界、事件后的照明状态全部一致。

## 做了什么

- **事件来源**：`missionReplays.withEclipseEvents` 读 Codex 的 `scripts/fixtures/f4-eclipse-events.json`，把半影和本影的进出事件并进 ISS · OEM、ISS · TLE、星链 · TLE 三个回放的事件表。
  - 直接用夹具里的结果，页面不重新计算。所以无论页面当时用 DE440s 还是临时星历，事件时刻都等于参考值。
  - 先核对夹具条目的 `passed`、航天器编号，以及起止时刻与回放首尾采样是否相差在 1 µs 以内。任何一项不符就不加事件，左栏写明原因（如“夹具航天器 X ≠ 回放 Y”）。
  - 每个事件的标签写“有限日盘 · 本影边界 · 对 CSPICE ±x.xx ms”。名称是“进入/离开 + 半影/本影”。列表、时间轴和场景标注都带“推导”。
- **照明状态**：`flightEvents.illuminationSpans` 以夹具的起点状态 `initialPhase` 为起点，按时间顺序走过每次穿越，得到整个回放的照明分段。
  - 跨越 b 的“进入”事件进入 b 状态；“离开”事件退到外面一层：本影或伪本影 → 半影 → 日照。
  - 某次穿越的出发状态与推算不符时，结果标为不一致（页面显示红字），不会悄悄跳过。
  - 页面在时间轴上画本影段（靛蓝）和半影段（灰），左栏显示当前照明。
  - 星链回放开始时已在本影中，左栏写“回放开始时已在本影中（起点状态，不是进入事件）”。事件表里没有虚构的“进入”。
- **地球影锥**：开关“地球影锥（示意）”，有夹具时默认打开。几何在 `earthShadow.ts`：
  - 与事件同一模型：球形地球 6378.137 km、太阳 695,700 km、有限日盘、直线光线。
  - 本影锥顶点在地后 R_E·d/(R_S−R_E) ≈ 136.9 万 km；半影锥顶点在地球朝太阳一侧 R_E·d/(R_S+R_E)。
  - 画法：两锥各 12 条母线加若干圆环，线框，不画半透明面（叠加的面会把地球夜面提亮）。
  - 尺寸按回放起点的日地距离取一次。每帧按页面星历的太阳方向转向，所以只是示意：用临时星历时方向与 DE440s 略有差别，渲染的地球球体是平均半径 6371 km。

## 验证

- `npx vitest run app/components/flight app/lib/flight app/lib/astro app/workers kerrReference`：47 个文件、358 项通过。新增：
  - `flightTrajectories.test.ts`：三个回放的事件时刻与夹具逐值相等，方向、边界一致，原有近地点不变，事件有序，照明分段自洽且覆盖整个回放；还有夹具不匹配的两种情况。
  - `flightEvents.test.ts`：名称、完整的进出链、从本影开始、不一致的情况。
  - `earthShadow.test.ts`：两锥母线同时与地球（偏差在 float32 精度内）和太阳（相对差 < 1e-4）相切；本影顶点约 138 万 km；地后半影比本影宽。
- `PW_CHANNEL=msedge npx tsx scripts/flight/f4e-eclipse-check.mts docs/handoff/screenshots/f4e`（Edge，1440×900，3002 开发服务，DE440s）：24 项检查全部通过，结果在 `f4e-eclipse-check.json`。
  - 列表里的进出影条目分别为 6、6、16 个，共 28 个，与夹具一致。
  - 逐个点击后，时钟与夹具 TDB 的差都是 0 s；左栏照明都等于该次穿越后的状态。
  - 时间轴色段为 5、5、13 段，与夹具推出的影内区间一致。
  - 影锥轴与“背向页面太阳”方向的夹角 ≤ 2.1e-8 rad。
- `f4c-events-check.mts`：列表现在也有进出影条目，改为只点击近地点条目。8 项检查仍全部通过，近地点时刻差 0。
- `tsc`：`app/` 下 29 个错误，与 C8 相同，都在早已存在的旧测试里。改动的文件没有错误。
- Kerr：`kerrReference` 23 项通过。`scripts/kerr-v4/validate.mts`：常规配置一致率 100%；a = 0.99、i = 85° 为 99.9756%，有 1 条光线耗尽步数预算，与基线相同。报告 JSON 已还原。

## 同机位对照

两张图都是上为改前（HEAD e3d5f691），下为改后。机位相同：地球视点，相机距 60,000 km，相同时刻（回放进度的同一比例）。

- `docs/handoff/screenshots/f4e/iss-oem-before-top-after-bottom.jpg`：ISS · OEM，进度 0.25，ISS 在本影中。改后多了影锥线框、时间轴色段、左栏照明行和事件表里的 4 个进出影条目。
- `docs/handoff/screenshots/f4e/starlink-tle-before-top-after-bottom.jpg`：星链 · TLE，进度 0.03，起点就在本影中。

截图都由 `screenshot-flight.mts --fraction` 生成。`flightPage.mts` 新加了 `--fraction` 选项，在设视点之前先拨时间滑块。两组截图的相机位置和 TDB 逐值相同。

## 没有做的

- 不画伪本影：三个回放都没有伪本影穿越。
- 不在 3D 场景里给航天器加上影内变暗。场景的光照仍只有一盏平行光，不考虑地影，FlightScene 的头注释原本就这样写。
- 太阳与地球的半径取自 Codex 的模型，没有放进页面的星历选择里。
