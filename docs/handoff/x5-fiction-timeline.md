# X5 科幻统一时间线

调用 [loadFictionTimeline](../../app/lib/fiction/sim/fictionTimeline.ts) 取得可拖动的数据。历元为 `hourglass-era-zero`，时间单位为儒略年。默认脚本规则使用种子 20261119，范围为第 0 至 32 年。脚本模式可指定其他种子。选 `mode: "recorded-model"` 会离线重放原种子的 DeepSeek 记录。

- `frameAt(t)` 在同一时刻给出沙漏系统状态、已经开始扩张的信号波前、最近一个已执行刻的文明状态及该刻的提议和裁决。轨道按位置与速度插值，离散状态持有到下一刻，信号半径按光速连续增长。
- `events` 是按时刻排序的事件流，同一时刻用固定 ID 排序。每帧的 `eventCursor` 给出截至该时刻的事件数。`deliveredAt(civId, t)` 只给该文明截至此时收到的信号。
- `counterfactual` 固定为 `true`，供页面维持原有的「虚构 · 反事实参数」标识。系统轨道仍是 `FICTION_HOURGLASS` 中的 AU，文明位置和波前仍是 `FICTION_INTERSTELLAR` 中的光年。

公开的两年沙漏轨迹保留原 1,025 个节点。原初值和气候模型继续积分到第 32 年，以每年 512 节点为参考，把后 30 年整理为 [7,680 个追加节点](../../app/lib/fiction/fixtures/hourglass-timeline-extension.json)，每年 256 点。原两年逐项一致，延长期最大位置差出现在旱海卫星，为 13.481 km。旱海最大差 0.598 km，纬带温度最大差 0.00938 K。资源输入仍按 X2-c 的气候读数及时间步更新。

验收对照了现有轨道全部节点、X2 文明状态、信号的发送及接收边界，以及两套 X3 决策各 48 条。更换种子后重放同一个事件游标序列，比对完整帧数据。[数值回执](x5-fiction-timeline-report.json)

```powershell
node --import tsx scripts/validate-fiction-timeline.mts --check
node --import tsx scripts/validate-fiction-timeline.mts --check --regenerate-orbit
```

第二条命令重跑 32 年积分。开发画面时可按需加载整段，追加文件展开约 6.3 MB。
