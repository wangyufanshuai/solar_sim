# X6 星际探测器裁决与回放

[loadFictionProbeTimeline](../../app/lib/fiction/sim/fictionProbeReplay.ts) 读取 [离线夹具](../../app/lib/fiction/fixtures/fiction-probe-demo.json) 并复查其中的裁决，返回与 X5 一致的时间轴。此夹具使用旱海纪元、种子 20261119 和第 0 至 32 儒略年的窗口。`probeFlights` 给出航次，`events` 加入 `probe-launched` 和 `probe-arrived`，`frameAt(t).probes` 给出此刻的探测器。

画面可以用 `phase` 区分加速、减速和抵达。位置 `positionLy`、速度 `velocityMPerSec` 均使用 X2 的 `FICTION_INTERSTELLAR` 轴。双钟读 `coordinateTimeS` 和 `properTimeS`，A10 相机可用同一个样本的 `beta` 与速度方向。抵达以后的样本停在目的地。

## 提议与物理约束

```json
{"action":{"kind":"launch-probe","probeId":"fiction:probe/sail","destinationId":"fiction:civ/source-b"},"citedSignalIds":[]}
```

场景以 `probeFleet` 启用发射。提议者只读己方可用探测器和已收信的目标列表，网关按当回合的状态独立验算。通过后该探测器退出可用清单，其航次记录在裁决的 `launchedProbe`。JSON 中的航时、速度、质量等额外声称会触发格式拒绝。

两类示范都使用 S6 平直时空的 1g 世界线，从静止出发，在距离中点转为减速并以静止抵达。两段的快度变化绝对值相加得到 `deltaRapidity`，`deltaVRapidityMPerSec` 表示乘以光速后的推进量。峰值速度读 `peakBeta`。地月引力、目标运动及非瞬时转向均超出该模型。

- 核脉冲以反事实的有效排气速度作为输入。Ackeret 火箭方程对两段一起计算质量比，质量不足则拒绝。夹具中的 11.3 光年航次将约 (10^{10}) kg 初始质量降到 278.56 kg，包括可用余量。[JPL 相对论火箭推导](https://ntrs.nasa.gov/citations/19620001503)
- 光帆使用理想全反射和两端固定光源。两端分别检查预留能量和发射功率，探测器的机载推进剂消耗为零。3 光年航次的加速与制动能量下界分别为 1.749×10¹⁹ J、3.575×10¹⁸ J。制动光束在第 20.771 年发射，晚于发射时刻、早于发射消息在第 23 年抵达目的地，故需提前约定时刻。衍射、传输损失和帆面热限制会增加实际要求。[相对论光帆反射动力学](https://arxiv.org/abs/1704.04310)

## 数值对照

| 方式 | 距离 | 坐标航时 | 固有航时 | 峰值 β |
|---|---:|---:|---:|---:|
| 核脉冲 | 11.3 ly | 13.094882 年 | 5.055597 年 | 0.989231 |
| 光帆 | 3 ly | 4.541429 年 | 3.076061 年 | 0.919796 |

15 条发射提议中，13 条违规样本全部拒绝，2 条有效航次通过。逐点及到达时刻对闭式解比较，最大到达时差 59.61 ns。核脉冲末质量和光帆能量另作独立对照，最大相对差 3.89×10⁻¹⁵。17 个文明刻及航段采样共 273 帧，重新裁决和直接读取夹具逐帧一致，网络请求 0。[误差与拒绝清单](x6-fiction-probe-report.json)

```powershell
node --import tsx scripts/validate-fiction-probes.mts --check
node node_modules/vitest/vitest.mjs run app/lib/fiction/sim/fictionProbe.test.ts app/lib/fiction/sim/fictionAgentGateway.test.ts
```

## 跨引擎重放（2026-12-02）

`replayFictionAgentDecisionLog` 重新裁决录制的每次提议。日志的键、提议文本、顺序、裁决、标识和输入均严格匹配。只有指定的指数、对数及双曲函数派生量允许相差最多 4 ULP。返回值取自重新裁决的结果。测试覆盖 4 ULP 通过、5 ULP 拒绝，以及航次输入、缺失字段和非有限值被拒绝。

在本机用 Node 24.22.1 和 Edge 158 对照。三个数据集共检查 571 个时刻，非数值差异、可见字段差异、页面错误和旧回退调用均为 0。最大标记反投影差为 6.16×10⁻¹⁴ px。

| 数据集 | 逐位一致 / 检查时刻 | 最大数值偏差 |
|---|---:|---:|
| X6 探测器 | 143 / 186 | 1 ULP |
| X5 脚本 | 196 / 196 | 0 ULP |
| X5 录制 | 189 / 189 | 0 ULP |

X6 的差异位于核脉冲抵达质量、光帆峰值功率与飞行中的固有时和质量。Claude 静态审核通过后，CC 将 `TimelineView` 改为直接调用 `loadFictionProbeTimeline()`，移除旧回退和提示。3001 同脚本复测仍为 571 个时刻、最大 1 ULP，99 组整年 DOM 读数均一致。同一视口、数据集和时刻的 9 对截图中，变化限于页头的载入计时文字及 1 个页头像素。

```powershell
$env:PW_CHANNEL = 'msedge'
node --import tsx scripts/fiction/x5x6-timeline-check.mts http://127.0.0.1:3002 .tmp/x6-cross-engine
```
