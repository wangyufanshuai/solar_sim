# F0–F2 阶段短简报

## 任务边界

本简报对应路线图中的阶段 0、F1 和 F2。当前 Codex 分支为 `codex/f0-f2-contract`，开发端口为 3002。Claude 的画面分支使用 3001。两边通过 `app/lib/astro/contract.ts` 和契约数据交接。

本轮 Codex 负责类型契约、假数据、时间尺度、坐标转换和 DE440 插值。画面侧读取契约数据，负责航天器、轨迹、时间轴、相机和物理状态到渲染坐标的转换。浮点原点属于画面侧，Codex 输出 float64 状态向量。

## 契约审核修订

Claude 的审核记录见 [`f0-contract-review-claude.md`](./f0-contract-review-claude.md)。B1–B4 和 N7 的契约修订已完成，修订后的契约采用以下约定。

| 审核项 | 修订结果 |
| --- | --- |
| B1 时间精度 | TAI、TT、TDB 使用带 scale 标签的 J2000 秒数，JD 保留为显示和外部交换格式 |
| B2 参考中心 | `StateVector` 增加 `center`，状态请求显式传入 `SSB` 或 `{ bodyId }` |
| B3 worker 边界 | `prepareWindow` 异步加载 worker 时间窗，返回主线程同步求值的 `EphemerisEvaluator` |
| B4 假数据一致性 | fixture 使用 3,600 秒采样的地心圆轨道，位置、速度和 Hermite 中点通过验证 |
| N7 反向时间 | `fromTdb` 返回 UTC、TAI、TT、TDB，UTC 日历支持闰秒的 `second >= 60` |

验证入口为 `scripts/validate-astro-fixture.mts`。它检查时间递增、半径、速度、径向速度、事件时间和 Hermite 中点误差。

## 第一个交接物

- [`app/lib/astro/contract.ts`](../../app/lib/astro/contract.ts) 定义 `EphemerisService`、`StateVector`、`Trajectory`、时间、坐标、单位和四元数约定。
- [`app/lib/astro/fixtures/artemis-i-demo.json`](../../app/lib/astro/fixtures/artemis-i-demo.json) 提供一条 Artemis I Orion 画面 fixture，来源标记为 `fixture`，包含 361 个 3,600 秒采样点。
- [`docs/handoff/io-shadow-timing.md`](./io-shadow-timing.md) 记录 A11 木卫一影子时刻问题的原因、修复结果和不能外推的范围。

假数据的 `provenance.source` 为 `fixture`，没有 `errorVsRefKm`。它用于画面联调和契约验证，真实任务精度等待 F2/F4 数据。

## 契约审核点

Codex 的 F1 实现和 Claude 的契约适配可按以下字段并行推进。Claude 同步复核修订，后续契约改动由双方确认。

| 审核点 | 当前约定 |
| --- | --- |
| 时间 | TAI、TT、TDB 是带 scale 标签的 J2000 秒数；UTC 使用 `Date` 或支持闰秒的日历对象 |
| 惯性状态 | `posKm` / `pos` 为 km，`velKmPerSec` / `vel` 为 km/s，生产者保留 float64 |
| 坐标系 | `ICRF`、`ECLIPJ2000` 和 `IAU_<body>`；状态和轨迹额外声明 `center` / `origin` |
| 轨迹原点 | `SSB` 或 `{ bodyId }`，假数据使用地心 ICRF |
| 姿态 | 四元数顺序为 `[x, y, z, w]`；姿态表示航天器本体到轨迹坐标系的主动旋转 |
| 事件 | 带 scale 的 `tdb`、固定 `kind`，可选 `bodyId` 和显示用 `label` |
| 可信度 | 只有拿到独立参考比较结果时才填写 `errorVsRefKm`；`fixture` 永远不携带误差声明 |

如果画面需要显示事件所属天体、轨迹原点或单位，这些字段已经在第一版契约中保留。新增字段仍需双方共同修改 `contract.ts`。

## 旧账与前置门

| 项目 | 当前事实 | F0–F2 处理 |
| --- | --- | --- |
| 天空图 | `public/textures/sky/sky-icrs-display-{1k,8k}.jpg` 已存在，内容包路径仍需部署线复核 | 记录内容包旧账，由部署线验证清单和线上回退 |
| A11 交接 | 原 `docs/handoff/` 不存在，A11 结果已另写入本目录 | 已完成文档化，详见 `io-shadow-timing.md` |
| IAU GM | 用户已批准，默认参数修正提交为 `366a023e` | 十年误差见 `docs/s4/solar-gm-validation.md`，Claude 接续画面基线 |
| E0 磁盘 | 本轮开工实测 C 盘约 20.10 GiB、D 盘约 55.92 GiB、E 盘约 53.29 GiB | DE440 已在仓库外就绪，实验按实际峰值占用复查 |
| S3 NR | 完整 8³ binary64 与长期研究仍是独立未完成项 | 按当前安排暂停，不占用 F 线工作集 |
| 线上部署 | `codex/mainline-a-server-candidate` 已有部署材料，但尚未完成服务器实机验收 | 不把部署状态写成 F 线已完成 |

## F1 实现简报

### 交付

1. 在 `app/lib/astro/` 实现 UTC、TAI、TT、TDB 转换，闰秒表作为明确的数据输入。
2. 实现 ICRF、ECLIPJ2000 和 IAU 固连系之间的转换，并让 `bodyOrientation` 的方向约定与契约一致。
3. 在 `scripts/validate-*` 下增加面向 SOFA 参考值的验证入口，输出每个样例的绝对时间误差和坐标系误差。
4. 将需要长计算的服务放入 `app/workers/`，主线程只接收契约对象。

### 验收

- SOFA 时间样例的绝对误差小于 1 µs。
- 闰秒前后、普通日期和 TDB 周期项各有覆盖。
- 旋转矩阵或四元数的正交性、单位长度和往返变换误差均有报告。
- `kerrReference.test.ts` 和 `scripts/kerr-v4/validate.mts` 继续通过。

F1 保持轨迹组件的契约边界。astro worker 使用 `prepareWindow` 返回主线程 evaluator，现有 `physics.worker.ts` 的太阳系积分消息保持独立。若需要 worker 消息，新增 astro 专用消息类型，再由契约对象交给画面侧。

## F2 实现简报

### 数据门

用户已批准 DE440 下载，Claude 已完成下载。Codex 已核对文件 SHA-256 和 14 条 SPK 段摘要。数据目录通过 `SOLAR_SIM_EPHEMERIS_DIR` 指定，Git 保存解析器和清单。

2026-11-16 通过 NASA/JPL 官方服务器的 HTTP HEAD 核实以下文件大小。

| 文件 | 字节数 | 大小 |
| --- | ---: | ---: |
| `de440s.bsp` | 32726016 | 31.21 MiB |
| `de440.bsp` | 119799808 | 114.25 MiB |

当前 F2 使用已下载的 `D:\SolarSimData\ephemeris\de440s.bsp`，SHA-256 为 `c1c7feeab882263fc493a9d5a5b2ddd71b54826cdf65d8d17a76126b260a49f2`。文件来自 NASA/JPL 官方目录。[NASA/JPL NAIF 行星星历目录](https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/planets/)

E0 的 100 GB 是后续实验和资源整理目标。F1 时间转换与固定惯性参考系已由 `e974b42d` 交付，Claude 的 C1′/C2′/C3 已完成。接续任务为 F2 解析器、worker 与 Horizons 对照，Claude 可同时进行 C4 航天器画面开发。

### 交付

1. 读取 DE440 的 Chebyshev 段并用 float64 完成分段选择、归一化时间和多项式求值。
2. 将行星状态转换为 `EphemerisEvaluator.bodyState` 返回的 `StateVector`，明确记录中心、参考系和时间尺度。
3. 在 worker 中缓存只读星历段，避免画面线程承担解析和插值。
4. 输出 Horizons 对照数据，包含采样时刻、目标天体、参考状态、DE440 状态、位置误差和最大误差。

### 验收

- 选定的行星和采样时刻对 Horizons 的位置误差小于 1 km。
- 同一个 `tdb`、`id` 和 `frame` 重复请求得到逐分量一致的状态。
- 轨迹组件只使用契约对象，不 import Chebyshev、SPK 或积分器内部模块。
- 同时刻同机位截图由画面侧提供，Codex 只提供状态数据和误差报告。

## 后续路线

| 阶段 | Codex 交付 | 画面侧交付 | 进入条件 |
| --- | --- | --- | --- |
| F3 | 中心引力、J2…Jn、第三体、光压、大气阻力、有限推力、DOP853、事件检测 | glTF、姿态、尾焰、轨迹带、近距离浮点原点 | F2 < 1 km 报告和契约冻结 |
| F4 | TLE/SGP4、OEM、Horizons 航天器星历导入 | 发射、分离、地月转移回放和事件标注 | F3 的 `Trajectory` 样例通过 |
| F5 | Lambert、porkchop、引力辅助和全星历精化 | 窗口热力图和转移轨道预览 | F3 参考轨迹稳定 |
| F6 | GPS 钟差、Shapiro 延迟、光行时、1g 双曲运动 | A10 相机、双钟 HUD、假想航行标识 | F3/F4 轨迹和时间尺度稳定 |
| X1–X4 | 延后到 F3 之后，按确定性模拟、光锥、LLM 网关、集合统计分段 | 依次接入光照、信息波前、叙事界面和分布图 | F 线主线完成或用户另行安排 |

## 交付节奏

每个阶段先交契约和假数据，再并行开发。每个里程碑单独提交，并附误差报告。联调时先用本 JSON 验证字段和镜头，再用真实 `EphemerisService` 或 `Trajectory` 替换数据源。画面便利性只能在显示层开关中实现，并在界面中标注，不修改物理状态。

DE440 下载和 IAU GM 默认切换已获批准并执行。X3 付费 API 与预算在该阶段由用户决定。当前续接入口为 `docs/handoff/codex-next.md`。
