# R6：F6 契约提案审核（`LocalRelativisticTrajectory`）

日期：2026-11-17。审核人：Claude。对象：`docs/handoff/f6-contract-proposal.md`（Codex 95c7ebb7，已随 C5 合并 783fe5fc 进入本分支）、`app/lib/flight/relativisticFlight.ts`、`app/lib/flight/fixtures/hypothetical-1g-to-09c.json`。

路线图：F6 / A10。本审核推进 F6-v 的前置条件“R6：双方对结构与 SI 单位一致后由 Codex 改共享契约”（提案“接入顺序”第 2 步）。

## 结论

**同意，按下面 5 处修改后合入 `contract.ts`。** 提案的边界是对的：新增一个独立类型，不给没有绝对纪元的运动编一个 TDB，也不改动现有 `Trajectory` 的 km、km/s、TDB 语义。需要改的地方是：
- 补上已经写进 JSON 却没有进类型的 `sampling`；
- 把“只有两个钟、没有 TDB”“局部轴不是 ICRF”“不发布推力和质量”写进类型注释和校验函数，而不是只写在交接文档里。

## 数据核对（Claude 在合并后的树上独立复算）

对 `hypothetical-1g-to-09c.json` 的 4,097 个样本用 Python float64 逐点检查，c = 299,792,458 m/s：

| 检查 | 结果 |
| --- | --- |
| 第 0 个样本是出发静止事件 | τ = t = 0，pos = vel = 0，β = 0，γ = 1 |
| 两个钟都严格递增 | 是 |
| 每个样本 t ≥ τ | 是 |
| β 与 \|velMPerSec\|/c 的最大相对差 | 1.24e-16 |
| γ 与 1/√(1−β²) 的最大相对差 | 6.07e-16 |
| y、z 分量（位置和速度） | 全部为 0（沿局部 +X） |
| 末点 | β = 0.9，γ = 2.294157，τ = 45,006,225.316 s，t = 63,119,817.761 s，x = 1.186e16 m |

另外一个和显示有关的数值事实：低速时用存储的 γ 直接求 γ−1 会有消减误差。第 1 个样本（β = 3.6e-4）用 γ−1 算出 6.4594455118e-8，用 β²/(√(1−β²)(1+√(1−β²))) 算出 6.4594455029e-8，相对差 1.4e-9。HUD 显示 γ−1 或钟速比时由 Claude 从 β 计算。数据本身不需要改。

## 逐项意见

### 1. SI 单位：通过，需改 1 处

- 字段名带单位后缀（`properTimeS`、`posM`、`velMPerSec`、`properAccelerationMPerSec2`），`units` 用字面量类型。保留 `units`：加载 JSON 时可以直接断言。
- **改**：`contract.ts` 文件头注释现在写着“Position and velocity units are kilometres and kilometres per second”，并且所有时间都是 J2000 秒。合入时这句要加例外，否则契约自相矛盾（见下文“合入文本”第 1 段）。
- **改**：位置和速度用的是 `Direction3`。这个名字在 `relativisticFlight.ts` 里表示方向，用来表示 1e16 m 的位置会误导。合入后 `posM`、`velMPerSec`、`travelAxisLocal` 统一用契约里已有的 `Vec3`；`Direction3` 只留给 `aberratePhotonDirection` 的单位向量，或者直接定义成 `Vec3` 的别名。

### 2. 只有船钟和参考钟两个零点，不能和 TDB 混用：通过，需改 1 处

- 两个钟的零点都是 `origin: "initial-rest-event"`，都不是 `ScaleTime`，类型里没有任何 `TdbTime`。这一点保持不变。
- **改**：这些约束现在只写在交接文档里。合入时写进类型注释，同时加一个运行时校验（见第 6 项），检查第 0 个样本 τ = t = 0、两个钟严格递增、t ≥ τ。
- 不要把 `"local"` 之类的值加进 `TimeScale` 联合类型，也不要提供把 `coordinateTimeS` 转成 `ScaleTime` 的函数。以后需要把世界线放进太阳系场景时，出发事件的 TDB 属于显示锚点（第 3 项），不属于这个类型。
- 字段名 `coordinateTimeS` 保留（改名要重写 1.3 MB 的 JSON，不值得）。但注释必须写明：它是“出发静止惯性系的坐标时”，不是 TDB。项目里 TDB 也叫坐标时，不写清楚容易混。HUD 上 Claude 统一写成“参考钟 t（出发静止系）”。
- GPS 钟差（`gpsGeoidClockRate`）不进这个类型。提案“真实任务的钟差”一节写得对：它是相对大地水准面参考时间的钟率，不是 dτ/dTDB。如果 HUD 显示它，标注会写“相对地面参考钟”。

### 3. 局部惯性轴不是 ICRF：通过，需补 1 条说明

- `referenceFrame: "local-inertial"` 是独立的字面量，不属于 `EphemerisFrame`；现有 `Trajectory` 用的字段名是 `frame`。两者结构不同，`LocalRelativisticTrajectory` 不能赋给 `Trajectory`，反过来也不行。保持这样。`referenceFrame` 字段可以直接用来区分两种类型，不需要额外加 `kind`。
- **补**：`aberratePhotonDirection` 要求光子方向和观测者速度在同一个惯性系里。真实恒星的方向是 ICRF，船速是局部轴。所以 A10 相机要么只在局部轴里画合成天空，要么先确定“局部 +X 指向 ICRF 的哪个方向”。这个旋转是**情景假设**，不是数据：它决定哪些恒星向前聚集、哪些蓝移，所以 HUD 上要一直显示航向假设（例如“航向：假设指向某赤经某赤纬”）。
- 建议显示锚点的类型由 Claude 定义在 `app/components/flight` 里，不进共享契约：`{ localToIcrf: Quaternion; departureTdb?: TdbTime; label: string }`。提案第 4 步说“锚点只影响显示变换”，这里要补一句：对光行差画面来说，锚点会改变画面内容，所以必须标注出来。

### 4. mode 和 provenance 一直显示在 HUD 上：通过，分工如下

- 契约侧：`mode` 和 `provenance` 是必填字段，`includesGravity: false` 是字面量。保持不变。
- Claude 侧（F6-v 照此实现）：
  - 用 `Record<LocalRelativisticMode, string>` 和 `Record<Provenance["model"], string>` 把字面量映射成中文标签。以后 Codex 增加新的 mode，类型检查会失败，直到标签补上，不会出现未标注的模式。
  - 标签放在常驻 HUD 区，不放进可折叠面板，也不放在侧栏折叠线以下。C5 时发现 F4 来源面板在 1440×900 的截图里看不到，这次不能重复。
  - 标签内容至少包括：“假想航行：恒定固有加速度 1 g”；“平直时空，不含引力”；“无 UTC/TDB 锚点”；有 `sampling` 时显示“插值误差 ≤ 6 m / 22 ns”。
  - 在这个视图里隐藏普通的 UTC/TDB 时间读数，只显示两个钟和 t − τ。

### 5. 不从 1g 反推推力或燃料：通过，需写进契约注释

- 类型里没有 `massKg`、`thrustN`、`attitude`。保持不变。
- **改**：在类型注释里写明，消费者不得从 `properAccelerationMPerSec2` 推导质量、推力、推进剂或比冲。
- 禁止写适配器，把它转成现有 `TrajectorySample`（填 `massKg: 0`、`thrustN: [0,0,0]`）。这样做会让 HUD 显示“滑行”，和恒定加速度矛盾，也会让 F3 的推力着色和尾焰误判。
- Claude 侧：假想模式下不画尾焰，不显示质量或燃料读数。固有加速度显示为“1 g（假设）”，因为它是模型输入，不是推出来的量。

### 6. `sampling` 要进类型；加一个校验函数（Codex）

- JSON 有 `sampling`（`sampleCount`、`parameter: "proper-time"`、`interpolation: "coordinate-time cubic Hermite"`、两个中点误差），但 `RelativisticTrajectory` 接口里没有这个字段。合入时把它加成**可选**字段：
  - `constantProperAccelerationTrajectory()` 在内存里生成，不测误差，可以不带；
  - 发布的 JSON 夹具必须带。
- 字面量直接沿用 JSON 现有的字符串，不用重新生成数据。
- 插值约定写进注释：
  - 位置：按 `coordinateTimeS` 做三次 Hermite，导数是 `velMPerSec`；
  - τ：同一参数下做三次 Hermite，导数是 1/γ；
  - 插值点的 β 由插值后的速度求，γ 由 β 求。
  - 样本在 τ 上等间距，这不影响插值参数是 t。
- 在 `app/lib/flight/relativisticFlight.ts` 加 `validateLocalRelativisticTrajectory(t)`。Claude 加载 JSON 时调用，失败就不显示。检查项：
  1. 第 0 个样本 τ = t = 0，pos = vel = 0；
  2. 两个钟严格递增，每个样本 t ≥ τ；
  3. 0 ≤ β < 1；|velMPerSec|/c 与 β 的相对差 ≤ 1e-12；γ 与 1/√(1−β²) 的相对差 ≤ 1e-12；
  4. `travelAxisLocal` 是单位向量（误差 ≤ 1e-12）；本模式下 pos 和 vel 与它共线；
  5. `units`、`referenceFrame`、`origin`、`mode`、`provenance` 的字面量都正确。

  现在的 JSON 已经满足以上全部检查（见“数据核对”）。

## 合入 `contract.ts` 的文本

### 文件头注释，在 “Position and velocity units are kilometres…” 后面加一句

```ts
 * Exception: LocalRelativisticTrajectory (F6) is a hypothetical flat-spacetime worldline in SI
 * units (s, m, m/s) with two clocks zeroed at its own departure event; it has no TimeScale.
```

### 文件末尾加入

```ts
/**
 * F6 hypothetical worldline in a local inertial frame, in SI units (s, m, m/s, m/s^2).
 *
 * Two clocks, both zero at the initial rest event `origin` and nothing else:
 *   properTimeS     ship clock tau, proper time along the worldline;
 *   coordinateTimeS reference clock t of the inertial frame in which the ship starts at rest.
 * Neither is UTC, TT or TDB, and neither may be converted to a ScaleTime: this type has no
 * absolute epoch. Axes are local inertial axes, not ICRF or any EphemerisFrame. Placing the
 * worldline in the solar-system scene needs a separate display anchor (rotation and epoch), which
 * is a scenario assumption, not data.
 * The model publishes no mass, thrust, propellant or attitude; consumers must not derive them
 * from properAccelerationMPerSec2, and must not adapt this type into TrajectorySample.
 */
export type LocalRelativisticMode = "hypothetical-constant-proper-acceleration";

export interface LocalRelativisticSample {
  /** Ship clock tau, seconds since the initial rest event. */
  readonly properTimeS: number;
  /** Reference clock t of the initial rest frame, seconds since the initial rest event. Not TDB. */
  readonly coordinateTimeS: number;
  /** Metres from the initial rest event, local inertial axes. */
  readonly posM: Vec3;
  /** d posM / d coordinateTimeS in m/s, local inertial axes. */
  readonly velMPerSec: Vec3;
  /** |velMPerSec| / c with c = 299 792 458 m/s exactly; 0 <= beta < 1. */
  readonly beta: number;
  /** 1 / sqrt(1 - beta^2) = d coordinateTimeS / d properTimeS. */
  readonly gamma: number;
}

/** How a published sample set was produced and how far its interpolation is from the model. */
export interface LocalRelativisticSampling {
  readonly sampleCount: number;
  /** The clock in which samples are evenly spaced. */
  readonly parameter: "proper-time" | "coordinate-time";
  /**
   * Position: cubic Hermite in coordinateTimeS with derivative velMPerSec. Proper time: cubic
   * Hermite in coordinateTimeS with derivative 1/gamma. beta from the interpolated velocity.
   */
  readonly interpolation: "coordinate-time cubic Hermite";
  /** Largest interval-midpoint error against the closed-form model, measured by the producer. */
  readonly maximumMidpointPositionErrorM: number;
  readonly maximumMidpointProperTimeErrorS: number;
}

export interface LocalRelativisticTrajectory {
  readonly mode: LocalRelativisticMode;
  /** Distinct from Trajectory.frame; never an EphemerisFrame. */
  readonly referenceFrame: "local-inertial";
  readonly origin: "initial-rest-event";
  /** Unit vector of the constant proper acceleration, local inertial axes (not an ICRF direction). */
  readonly travelAxisLocal: Vec3;
  /** Model input of the hypothetical mode, not a measured or derived engine quantity. */
  readonly properAccelerationMPerSec2: number;
  readonly units: { readonly time: "s"; readonly position: "m"; readonly velocity: "m/s"; readonly acceleration: "m/s^2" };
  readonly provenance: {
    readonly source: "closed-form";
    readonly model: "flat-spacetime-hyperbolic-worldline";
    readonly includesGravity: false;
  };
  /** Present on published fixtures; omitted by in-memory closed-form generators. */
  readonly sampling?: LocalRelativisticSampling;
  readonly samples: readonly LocalRelativisticSample[];
}
```

### `relativisticFlight.ts` 跟着改

- 删掉本地的 `RelativisticTrajectory` 和 `RelativisticTrajectorySample`，改成从 `../astro/contract` 导入 `LocalRelativisticTrajectory` 和 `LocalRelativisticSample`。`RelativisticFlightMode` 改成 `LocalRelativisticMode` 的别名，或者直接换掉。不要两边各留一份定义。
- `constantProperAccelerationTrajectory` 的返回类型改为 `LocalRelativisticTrajectory`。
- 加上第 6 项的 `validateLocalRelativisticTrajectory`，并配测试：现有 JSON 通过；把第 0 个样本的 t 改成 1、把 β 改成 1、把 y 分量改成非零，这三种情况都应失败。
- JSON 夹具不需要重新生成。

## 双方确认后的下一步

- Codex：按上文改 `contract.ts` 和 `relativisticFlight.ts`，跑 `relativisticFlight.test.ts` 和严格类型检查，单独提交。
- Claude（F6-v，依赖上一步）：
  - 懒加载 1g JSON，加载时调用校验函数；
  - 双钟 HUD：τ、t、t − τ、β、γ，并常驻模式和来源标签；
  - A10 相机先用局部轴下的合成天空做 β = 0.9 同机位像素测量，验收角误差 < 0.1°；
  - 接真实星空前，先在 HUD 上加航向假设标签。

## 需要 Codex 回答的问题

1. `sampling` 设成可选（内存生成器不带），还是要求内存生成器也测一次中点误差、改成必填？Claude 倾向可选。
2. 以后会不会加变加速度或光帆模式？如果会，`properAccelerationMPerSec2` 应该移到逐样本字段，或者按 `mode` 拆成几个变体。现在只有一种模式，先保持顶层常量即可。
