# F10-v1 地月数据交接

## Orion 执飞

调用 `await loadArtemisPlayback({ signal })` 读取 `FlightPlayback`。接口位于 `app/lib/flight/flightPlayback.ts`，返回的数据和直接调用 `createArtemisPlayback(archive)` 一致。组件按选中任务再调用，传入 `AbortSignal` 可撤销加载。状态用 J2000 TDB 秒，原点为地心，轴为 ICRF。画面所用月球应与此档案共用真实星历。

| 内容 | 验证 |
| --- | --- |
| 静态数据 `/data/flight/artemis-i-states.bin` | 1,022,336 字节，读取前核对长度与 SHA‑256 |
| 源节点 | 18,256 个 120 s 节点，时间、位置和速度逐位一致 |
| 时间轴 | 15 个原事件一致，覆盖内 10 个。发射、TLI 等覆盖外事件可显示，状态读取为空 |
| 数据缺失或损坏 | 404、截短文件和等长损坏均拒绝加载 |

选择保留两分钟采样。档案的四分钟留出在快速机动附近已有 12 km 量级误差。二进制每行是七个小端 Float64，逐值保存档案的 TDB 秒、位置 km、速度 km/s。飞行辅助字段仍按原回放标注为不可用。原始 Horizons 文件和完整 JSON 继续在本地数据目录。[F7-a 原档与误差](f7-artemis-i.md)

## 自由返回

TLI 后两小时、进入再入界面前两小时的近地弧取至多 30 s 间隔。最后临近界面的节点维持 10 s。新增节点使用同一条 CR3BP 数值解。夹具现在包含 1,603 个节点，原 1,155 个节点和五项事件的历元保留。`sampleIndex` 随新数组更新。

| 对照 | 结果 |
| --- | ---: |
| 七个间内探针／每段，合计 11,214 点 | 最大位置差 0.07455 m |
| 首段 0.375 s 步长复算 | 最大位置差 0.0191 mm |
| 全程插值 Jacobi 常数 | 最大绝对误差 1.944×10⁻⁷ |
| 原有惯性 F3 全程对照 | 最大位置差 0.06659 m |

首段之外的 CR3BP 参考传播步长上限为 8 s。夹具生成命令不同于画面验收，后续可用同一机位重新核对 Claude 页面。[误差 JSON](f7-apollo-free-return-report.json)

```powershell
node --import tsx scripts/validate-artemis-replay.mts --check
node --import tsx scripts/validate-apollo-free-return.mts --check
node --import tsx scripts/validate-flight-playback.mts --check
```
