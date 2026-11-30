# X5 时间线查询优化

送达事件现在在 `indexFictionSignalDeliveries()` 中按接收文明建立有序索引。`deliveredSignalsAt()` 通过 `WeakMap` 复用索引，X5 的 `createFictionTimeline()` 也复用同一索引。查询结果仍按每个文明在全局送达计划中的顺序返回，同一时刻的并列送达保持原有顺序。

X2 规则文明的 5,001 帧模拟使用 `createFictionDeliveryCursor()`。规则时钟单调前进时，游标只把新到达的信号追加到各接收方的累计列表。文明发出动态回复后，模拟器重排送达计划并建立新游标，再从当前时刻继续。这样既避免每一帧复制历史送达数组，也保留了动态广播的因果边界。

`observationsFor()` 现在通过 `createFictionCivilizationObservationIndex()` 按文明和事件时间二分查询，并缓存同一回放对象的索引。现有 11.3 年并列送达、跨刻送达和未知文明错误边界保持不变。

时间线的波前和探测器帧查询先用二分找到已经发出的对象，再计算活动对象的状态。非时间有序的输入自动退回原来的筛选路径，保持接口对旧夹具的兼容。

基准脚本使用 100,000 条按时间排序的送达记录和 50,000 次查询，分别执行旧的全表筛选和新的索引查询。两种路径返回总数相同。运行环境与具体耗时写入命令输出，比较指标是索引路径相对全表筛选的加速比。

本机两次完整复测分别得到全表筛选 33,992.4 ms / 索引查询 351.1 ms，以及 31,216.9 ms / 328.8 ms。两次均返回 593,719,375 条结果，测得加速比范围为 94.9–96.8×。这是查询组织的基准，不代表浏览器帧时间。

```powershell
node --import tsx scripts/benchmark-fiction-signal-index.mts
node --import tsx scripts/validate-fiction-timeline.mts --check
```

## X5/X6 冷加载与跳转

`loadFictionTimeline()` 和 `loadFictionProbeTimeline()` 在扩展轨道中二分定位节点，只缓存两个已展开节点。非节点时刻先做原有 Hermite 插值，再计算该时刻的入射光。`loadFictionTimelineOrbit()` 仍可读取全量节点。

两个回放入口使用从 X2 气候档案逐点抽取的 0–32 儒略年窗口。完整档案 6,836 点、2,434,411 字节，叙事夹具 17 点、6,961 字节。`sourceNodeOffset` 让回放继续输出原档案节点序号。验证脚本可加 `--write-narrative-climate` 单独重新生成这个窗口。

在 Windows、Node v24.22.1 下，每条路径运行五次，各次启动独立进程，加载后显式进行垃圾回收。随机跳转使用同一组 4,096 个时刻，轨道位置校验和一致。

| 中位数指标 | 全量轨道和气候 | 按需轨道和叙事窗口 |
| --- | ---: | ---: |
| 冷加载 | 212.51 ms | 145.49 ms |
| 加载后保留堆 | 62.28 MiB | 36.79 MiB |
| 4,096 次随机跳转 | 19.37 ms | 25.94 ms |

冷加载减少 31.5%，保留堆减少 40.9%，本组随机跳转平均每次多 1.60 µs。数值来自 Node 数据层基准，浏览器性能需随页面接入实测。

X5 检查中 17,413 次查询均与全量路径逐字段一致，覆盖所有归档节点、区间中点及接缝两侧。原 X5 回执、文明快照和 X6 的 273 帧离线回放一致。叙事气候夹具 SHA-256 为 `c665af35953b43b41cd392541e707b8524db2be0546f362297e55c4345cbd5dc`。

```powershell
node --import tsx scripts/benchmark-fiction-timeline-load.mts
node --import tsx scripts/validate-fiction-timeline.mts --check
node --import tsx scripts/validate-fiction-probes.mts --check
```
