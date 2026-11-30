# X5/X6：科幻统一时间线页面（Claude，2026-11-29）

路线图项：X5 统一时间线、X6 星际探测器，Claude 队列第 6 项。数据和物理全部来自 Codex：
- `fictionTimeline.ts`（`loadFictionTimeline`、`createFictionTimeline`、`frameAt`、`deliveredAt`）；
- `fictionProbeReplay.ts`（`loadFictionProbeTimeline`、`loadFictionProbeDemo`）；
- `fictionProbe.ts`（`sampleFictionProbeFlight`）。

`app/lib/fiction` 没有改动。

## 做了什么

新路由 `/fiction/timeline`，右上角常驻“虚构 · 反事实参数”标识。

- **数据集**：三个可切换。
  - X6 探测器航次（默认）：58 个事件；
  - X5 脚本规则：71 个事件；
  - X5 DeepSeek 录制（离线重放）：66 个事件。
- **URL**：`?dataset=probes|scripted|recorded&t=年`。
- **时间控制**：播放 / 暂停，0.25–4 年/秒，拖动条；←/→ 跳到上一个/下一个事件，空格播放。
- **单一读数**：页面上所有面板读的都是同一个 `timelineReadout(timeline, t)`，即 `frameAt(t)` 加上每个站点的 `deliveredAt(site, t)`。
- **面板**：
  - **沙漏系**：质心系俯视，单位 AU。三颗星有全程淡轨迹和最近 4 年的亮轨迹。右侧小图以衡为中心，画旱海最近一年，边缘箭头指向伴火；下面列出旱海–衡距离和三颗星的照度。
  - **星际**：静止虚构系俯视，单位光年。
    - 三个站点按文明状态着色：白 = 活跃，黄 = 本回合广播，灰 = 静默。
    - 每个信号画成光球与 z = 0 平面交出的圆环（`planeRingRadiusLy`）。
    - 探测器画在两站之间的直线上，旁边标出 β 和阶段。
  - **时间轴**：
    - 上半部分是两条探测器世界线：离出发站的距离对坐标时；虚线是出发时刻发出的光；圆点是每个整固有年。
    - 下半部分是泳道：信号发出、信号送达、三站的裁决（✓/✗），以及两次航次。
    - 在轴上按住拖动即可调整时刻。
  - **探测器**：每艘一张卡，显示阶段、β、坐标时、固有时、已行距离、质量，以及航次常数：
    - 核脉冲：有效排气速度；
    - 光帆：发射与制动光束的能量、峰值功率、制动光束发出时刻。
  - **文明**：当前回合每个站点的能量、水、已收信号、纬带温度，以及本回合的裁决。被拒的提议会给出中文原因。“提议原文”可以展开查看。
  - **事件流**：显示截至当前时刻的事件，点击某一行跳到该时刻。
- **信号短名**：基础信号显示为 A/B/C。回复信号的 id 是 `fiction:signal/reply/<发送方>/<回合>/<父信号>`，每嵌套一层多一次 URI 编码；页面显示成“接收站#6←A”，即发送方、回合号和最初那条信号。同一站点、同一回合发出的两个圆环完全重合，它们的标签上下错开。
- **调试钩子** `window.__fictionTimeline`：`setDataset`、`setTime`、`readout()`（返回 readoutText 的 SHA-256）、`text()`、`status`、`drift`。

## 跨引擎发现：X6 录制日志在 Chromium 里严格重放失败

`loadFictionProbeTimeline()` 会重放录制好的提议，要求重算出的决策日志与夹具的 JSON 文本完全相同。这一步在 Node 里通过，在 Edge 158 里抛出 `RangeError: Decision log differs from the validated replay`。

逐叶比对发现只有 2 个数相差 1 ulp：
- `entries[21].launchedProbe.arrivalMassKg`：Node 278.55681952557404，Edge 278.5568195255741；
- `entries[27].launchedProbe.launchBeamPeakPowerW`：Node 3518612555034.644，Edge 3518612555034.6436。

原因是 Node 24（V8 13.6）的 `Math.exp` 对 exp(5.6296220583986027) 和 exp(3.1754031483824590) 各差 1 ulp。我用 Python Decimal 算了正确舍入值，Edge 的结果是正确舍入的；也就是说，夹具是用一个舍入有误的引擎写出来的。

页面的处理（`TimelineView.tsx` 中的 `loadProbeTimeline`）：
- 只针对上面这一条错误信息，用同一场景、同一舰队、按录制顺序的同一批提议再跑一遍 `runFictionAgentGateway`；
- 然后用 `compareWithinUlp` 比对：非数值字段必须完全相同，数值允许在 4 ulp 以内；
- 通过后，用本机的日志构建时间线，并在页面顶部用琥珀色提示列出这两个值；
- 其他任何错误照常抛出。

**给 Codex 的建议**（这部分属于 `lib/fiction`，我没有改）：二选一。
- `replayFictionAgentDecisionLog` 对派生浮点数按 ulp 容差比较；
- 或者录制比较只比较不经过超越函数的字段（提议文本、结论、拒绝原因、tick），派生量在重放时重算。

另外，探测器在飞行中的 `properTimeS` 和 `massKg` 会经过 exp/log/双曲函数，所以 Edge 与 Node 在这些字段上同样会差 1 ulp（见下表）。这一点不影响任何显示值。

## 验收（`PW_CHANNEL=msedge npx tsx scripts/fiction/x5x6-timeline-check.mts`，开发服务器，Edge 158）

报告：`docs/screenshots/x5x6-timeline/check.json`。

1. **逐帧一致**：
   - **检查时刻**：每个数据集取以下时刻（窗口内去重后，每个数据集 186–196 个）：
     - 每个事件时刻，以及它的 ±1e-6 年；
     - 相邻事件之间的中点；
     - 每个快照时刻；
     - 0–32 年每 0.25 年一个点。
   - **比较方法**：在每个时刻，对页面的 `readoutText` 取 SHA-256，与 Node 用 Codex 自带加载器（严格重放）算出的 SHA-256 比较。不相同时取回页面全文逐叶比对。

| 数据集 | 检查时刻 | SHA-256 逐位相同 | 只差 ulp | 最大 ulp | 差异字段 |
|---|---|---|---|---|---|
| X6 探测器航次 | 186 | 143 | 43 | 1 | 上面两个日志值；飞行中的 `probes.*.properTimeS`、`probes.*.massKg` |
| X5 脚本规则 | 196 | 196 | 0 | — | — |
| X5 DeepSeek 录制 | 189 | 189 | 0 | — | — |

   所有时刻的键、字符串、布尔值和数组长度都完全一致；差异只出现在上表列出的数值字段里。

2. **DOM 与 Node 一致**：在 0–32 的每个整年（每个数据集 33 个时刻），用页面自己的格式化函数作用于 Node 的读数，生成期望文本，与页面上的字段逐字比较，三个数据集都是 0 处不同。比较的字段：
   - 每个站点的能量、水、已收信号、裁决；
   - 每艘探测器的阶段、β、坐标时、固有时、已行距离、质量。
3. **标记反投影**：把站点、探测器、天体和小图上旱海这些圆点的 cx/cy，按各自面板的平面投影反算回光年或 AU，再与 Node 的位置比较。最大误差 6.2e-14 px，也就是同一个仿射变换只差舍入。
4. **同机位截图**：同一视口 1440 × 1460。
   - `x6-probe-milestones.jpg`：X6 数据集的 6 个时刻，依次为核脉冲出发 16.000、光帆出发 20.000、光帆翻转 22.271、核脉冲翻转 22.547、光帆抵达 24.541、核脉冲抵达 29.095；
   - `x5x6-datasets-t12.5.jpg`：三个数据集在第 12.5 年的画面；
   - 单张 PNG 留在本地（已加入 gitignore）。
5. 页面没有报错。三个数据集的载入时间分别为：X6 238 ms（含跨引擎重放）、脚本 10 ms、录制 12 ms。

单元测试 `timelineDisplay.test.ts`（6 项）覆盖：
- `ulpDistance` / `compareWithinUlp`：结构严格，数值按 ulp；
- 平面投影：居中、等比例、y 轴向上；
- 上标格式；
- 信号短名在脚本数据集里互不重复；
- 固有时二分：一半固有时落在翻转时刻，全部固有时落在抵达时刻，误差 < 1e-9 年；
- 事件跳转与读数。

fiction 组件测试 5 个文件加代理契约测试，共 57 项，全部通过；`hourglassDisplay.test.ts` 的导入隔离检查（fiction 组件不得直接引用 `lib/astro`、`lib/flight`）也通过。

## 文件

- `app/components/fiction/TimelineView.tsx`：页面，包括跨引擎回退和调试钩子。
- `app/components/fiction/timelineDisplay.ts`：纯函数，包括读数、名称与格式、平面投影、轨迹采样、固有时二分、事件跳转、ulp 比较。
- `app/components/fiction/timelineDisplay.test.ts`。
- `app/fiction/timeline/page.tsx`；代理白名单 `atlasProxyContractV562.ts`；`rc-route-shots.mts` 路由表。
- `scripts/fiction/x5x6-timeline-check.mts`：浏览器验收脚本。

## 代码量

新增约 1,395 行：
- 页面与纯函数：约 1,060 行；
- 单元测试：85 行；
- 浏览器验收脚本：247 行，约 18 %。

调试钩子约 30 行；把它也算作证据代码的话约 20 %，在上限之内。跨引擎回退是页面能在浏览器里载入的前提，不计入证据代码。

## 已知限制

- 探测器在星际图上画在两站连线上，用的是 S6 平直时空 1g 世界线（中点翻转、静止抵达）。不含引力，不含目标运动，翻转也是瞬时的。这些都是 Codex 模型本身的设定。
- 沙漏系主图要同时容纳游瞳（约 −74 AU），所以衡–旱海只占几个像素，靠右侧小图来看。
- 时间轴上的世界线是 64 样本/年的折线，两个样本之间用直线代替曲线；整固有年圆点由二分法精确定位。
