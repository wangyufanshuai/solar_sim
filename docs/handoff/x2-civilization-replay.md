# X2-b 规则文明与种子重放

X2-b 在 X2-a 的静止参考系和信号传播计划上增加确定性规则型文明。当前规则版本为 x2-rule-v1，默认夹具使用种子 20261119、时间步长 0.1 儒略年和 [0, 12] 年窗口。

## 引擎入口

~~~ts
import {
  loadFictionCivilizationDemo,
  observationsFor,
  rerunFictionCivilizationReplay,
} from "../../lib/fiction/sim/fictionCivilizationReplay";

const replay = await loadFictionCivilizationDemo();
const received = observationsFor(replay, "fiction:civ/receiver", 11.3);
const repeated = rerunFictionCivilizationReplay(replay);
const alternate = rerunFictionCivilizationReplay(replay, replay.seed + 1);
~~~

`FictionCivilizationReplay` 包含初始信号 `initialEmissions`、文明状态快照、规则动作、接收事件、动态广播和每帧的 `stateHashAfter`。`observationsFor` 在闭区间内查询，只返回指定文明在模拟时刻已收到的 `signal-received` 事件。接收事件的 `timeJulianYears` 是实际光行时刻，`tick` 是最早呈现该观测的快照编号。

## 当前规则

- 每个规则步读取该文明尚待处理的已送达信号，按发送方去重后选择回复目标。规则生成的回复也经由相同的光速调度。
- 能量足够时执行 broadcast，每个回复目标消耗 5 个能量单位。
- 没有回复目标时，按种子、文明 ID 和 tick 得到确定性决策值，在 15% 情况下 go-silent，其余情况 research。
- 研究按时间步消耗能量，所有动作消耗少量水资源。
- 所有资源下限为零，动作、收件人和动态信号都会写入事件流。

规则只取得自身资源和分配给自己的已送达信号。给画面的 `signalReplay` 带有全部传播计划，可用来绘制波前。实际到达时刻介于两个规则步之间时，观测按到达时刻开放，动作在随后规则步执行。同地发射的信号在该帧可见，规则在下一步处理。重放以初始信号、初始文明状态、规则版本和种子为输入。

## 验收

- 默认种子 20261119 生成 121 帧、364 个事件，末帧哈希为 `202e1d0d`。同种子两次运行的完整对象逐项一致；改变种子会改变快照。
- t = 11.3 时，receiver 看到 A、B 两条信号，source-a 看不到 B，source-b 看不到 A。
- C 的到达时间为 13.3 年，12 年窗口内保持未送达。
- 0.25 光年的测试在 0.25 年公开信号，0.50 年发出回复，0.75 年公开回复，1.00 年产生回信。第三方始终查询不到这两条接收记录。能量不足时仍收到信息，传播计划保持一条信号。
- 同地测试验证起点观测和最后一帧的瞬时到达，及每帧文明所知与按时刻查询一致。
- 六项测试位于 `app/lib/fiction/sim/fictionCivilizationReplay.test.ts`。

Claude 的 X2-v 第二步可用 `loadFictionCivilizationDemo()` 读取夹具，用 `rerunFictionCivilizationReplay` 驱动种子控件，用 `observationsFor` 驱动文明观察面板。波前继续读 `signalReplay`。夹具生成入口是 `scripts/generate-x2-civilization-demo.mts`。

## X2-c 旱海气候与资源

`hourglass-climate.json` 使用 X1 的 64 AU 五体初值、固定自转轴和 32 个等面积纬带。轨道按 X1 的正则化链积分，在每个已接受的轨道步内以三次 Hermite 插值得到气候子步中点。气候沿用含纬向扩散的能量平衡，每儒略年 128 步，按 2 年间隔发布 5,001 个节点，覆盖第 0 至 10,000 年（含端点）。星光用各恒星在旱海位置的法向辐照（W/m²），温度用 K。星和纬带分别按 `starIds`、`latitudeDeg` 排列。

第 0 节点是初值辐照和该时刻的平衡温度。后续节点记录截止于节点时刻的两年平均，辐照用子步中点积分，温度用逐子步梯形积分。按 X1 当前质量和初值半长轴计算，内双星名义开普勒周期约 24.62 年，外轨道约 362.04 年，外周期的 1/50 约 7.24 年。两年平均对 24.62 年正弦分量的振幅保留约 98.9%，每周期约 12.3 个发布节点。年内季节起伏经过子步积分后在发布时做平滑。

### 画面接入

~~~ts
import {
  loadHanhaiCivilizationDemo, observationsFor, rerunFictionCivilizationReplay,
} from "../../lib/fiction/sim/fictionCivilizationReplay";
import { loadHourglassClimate, readHourglassClimate } from "../../lib/fiction/sim/hourglassClimate";

const replay = await loadHanhaiCivilizationDemo();
const frames = replay.snapshots;
const series = replay.climateSeries!;
const node = readHourglassClimate(series, 16, 12);
const observations = observationsFor(replay, "fiction:civ/receiver", 11.3);
const identical = rerunFictionCivilizationReplay(replay);
~~~

`loadHourglassClimate()` 单独读取气候。`loadHanhaiCivilizationDemo()` 返回 `x2-rule-v2`，默认种子 20261119、规则步长 2 年，示范的 `fiction:civ/receiver` 放在旱海北侧第 16 纬带（约北纬 1.79°）。`runFictionCivilizationReplay()` 接收显式的 `climateSeries` 和各文明的 `latitudeBandIndex`，可对同一数据做更短的场景或更细的规则步。气候序列须覆盖整个规则窗口。任一时刻取该时刻或之前的最后一个节点。

| 每帧文明字段 | 含义 |
| --- | --- |
| `energy`、`water` | 计入当步产出后的资源余额，使用规则单位 |
| `action` | 当前规则动作，初帧为 `null` |
| `latitudeBandIndex` | `climateSeries.latitudeDeg` 的零基下标，外部文明为 `null` |
| `climate.nodeIndex`、`climate.nodeJulianYears` | 本步采样节点下标和时刻 |
| `climate.temperatureK`、`climate.irradianceWm2ByStar` | 本步采用的纬带温度和三颗星的辐照，外部文明的 `climate` 为 `null` |

规则使用相同前态和已送达信号做决策，当步气候产出计入余额供下一步使用。以 `w = clamp((T − 230 K) / 80 K, 0, 1)` 作为温度系数。每儒略年的水产出为 `0.4w`，能量产出为 `总辐照 × (0.25 + 0.75w) / 1000`。系数是示范参数，固定前态和动作时提高温度或辐照会使对应产出单调不减。旧的 `loadFictionCivilizationDemo()` 提供 12 年的 X2-b 夹具。

### 生成与验收

~~~powershell
node --import tsx scripts/generate-x2-hanhai-climate.mts
node --import tsx scripts/generate-x2-hanhai-climate.mts --check
node node_modules/vitest/vitest.mjs run app/lib/fiction
~~~

- 完整积分在发布节点的最大相对能量误差为 3.256e-13。前 64 年用每年 256 个气候子步和强制轨道中点重新积分，发布值对该参考的最大温差为 1.095e-3 K，单颗星辐照最大相对差为 1.492e-4。
- 万年示范有 5,001 帧、3 个文明、15,097 个事件。同种子逐项重放一致，末帧哈希为 `74b1a3a2`。改变种子会改变快照。第 11.3 年仅收件方看到同时到达的两条信号，第 13.3 年收件方可读到第三条。
- 定向回归通过 30 个测试文件、258 项测试。X2-c 覆盖边界节点、缺数据和非法纬带、气候产出单调性、所有帧的气候字段、确定性和观测隔离。新增引擎、测试、生成脚本及其依赖通过定向严格 TypeScript 检查。旧 12 年夹具复跑与发布数据完整一致。A7 通过 96/96，Kerr GPU 检查通过。
- 夹具 SHA-256 为 `b757a5f44811cae4e0106298fa3292ac289e91a18be9b300e72181295d110b4c`。
