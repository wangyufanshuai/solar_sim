# F7/F8 地月与地火回放读取器

飞行页可从 [flightPlayback.ts](../../app/lib/flight/flightPlayback.ts) 读取状态和时间轴。读取器返回 `clock`、`startS`、`endS`、`segments` 与按时间排序的 `events`。状态带时钟、帧、原点和分段 ID，位置和速度分别为 km、km/s。

| 使用场景 | 入口 | 数据与时钟 |
| --- | --- | --- |
| Apollo 式自由返回 | `await loadApolloFreeReturnPlayback(frame?)` | 仓库夹具。TLI 起算秒，原点是圆型 CR3BP 模型的地月质心。可选 `ICRF` 与 `earth-moon-synodic` |
| SLS 上升和分级 | `await loadSlsAscentPlayback()` | 仓库夹具。地心 ICRF，J2000 TDB 秒。事件用 `missionEvents`，入轨样本由 `archive.insertion` 指出 |
| Orion 执飞 | `await loadArtemisPlayback()` 或 `createArtemisPlayback(archive)` | 同源静态紧凑二进制或已批准的本机 `D:/SolarSimData/missions/artemis-i/artemis-i-replay.json`。地心 ICRF，J2000 TDB 秒 |
| 2028 地火任务 | `await loadEarthMarsPlayback()` | 仓库夹具。分段地心、日心和火星系统质心 ICRF，J2000 TDB 秒。通过 `archive.bPlane` 和 `archive.insertionElements` 读取设计量 |
| 毅力号和天问一号 | `createMarsCruisePlayback(archive)` | 使用各自本机比较档案。两条轨迹同为日心 ICRF，J2000 TDB 秒。一次 `stateAt(t)` 返回 `model` 与 `reference`，误差曲线直接读 `archive.comparisonRows` |

毅力号和天问一号的文件分别为 `D:/SolarSimData/missions/mars2020/mars2020-transfer-comparison.json` 和 `D:/SolarSimData/missions/tianwen-1/tianwen-1-transfer-comparison.json`。外部档案构造器接受已经载入的 JSON。浏览器接入时由调用方提供本机数据服务或资产 URL。源文件和大夹具保存在项目外。

## 读取约定

- `stateAt(timeS, segmentId?)` 在原始节点返回该行的原始向量和 `exactSample`。节点之间返回插值位置、速度及 `exactSample: null`。质量、推力、姿态和其它离散字段留在原样本，Orion 的不可用标记见 `archive.importInfo.ancillary`。
- 轨迹首尾或分段空档以 `null` 表示。Mars 2028 各段保留各自原点，在公用端点默认选择后一段，指定 ID 可读取任一侧的原始状态。
- `eventsAt(timeS)` 读取恰在该时刻的全部事件。`eventsBetween(fromS, toS)` 读取 `(fromS, toS]`，同刻事件保持原顺序。首次定位可先用 `eventsAt`，向前播放时用开闭区间避免重复触发。每项事件的 `source` 保留原夹具字段。
- Orion 的 15 项时间轴事件全部可查询，覆盖外五项仍可画在时间轴上。2020 巡航对照返回模型出发和目标边界，天问一号另带档案修订日末。参考轨迹覆盖保持各自独立。

```ts
import { loadEarthMarsPlayback } from "@/app/lib/flight/flightPlayback";

const playback = await loadEarthMarsPlayback();
const ignition = playback.events.find(({ source }) => source.kind === "capture-ignition");
const state = ignition ? playback.stateAt(ignition.timeS, ignition.source.legId) : null;
```

Apollo 在共转系用位置、速度和 CR3BP 加速度作五次 Hermite 插值，ICRF 结果按查询时刻转换。近地加密后首个间隔为 30 s，首段位置差为 0.0191 mm，全轨七点密度复验最大 Jacobi 误差 1.944×10⁻⁷。其余读取器沿用源数据的三次 Hermite。[F10-v1 加密与数据入口](f10-v1-data-channel.md)

## 复验

| 对照 | 实测 |
| --- | --- |
| 轨迹节点 | 42,391 个轨迹行逐项一致，另核对 Apollo 共转系 1,603 行 |
| 时间轴 | 45 项事件保持原时刻，Orion 覆盖内 10 项插值状态与原验收 JSON 完全一致 |
| 2028 分段 | 四个公用端点两侧均可读，模拟空档返回空值，同刻事件顺序通过 |
| 两条巡航误差 | 9,681 个公开档案历元的模型位置差和速度差与原比较行一致 |

```powershell
node --import tsx scripts/validate-flight-playback.mts --check
```

可用 `SOLAR_SIM_ARTEMIS_DIR`、`SOLAR_SIM_MARS2020_DIR` 和 `SOLAR_SIM_TIANWEN_DIR` 覆盖三个本机目录。

自由返回、SLS、Orion、2028 地火和两套 2020 巡航的原验证脚本均已复跑。挂载现有 Orion 模型后，astro、flight 和飞行组件 53 个测试文件、399 项全过。全仓 TypeScript 和三份交付脚本的定向类型检查通过。
