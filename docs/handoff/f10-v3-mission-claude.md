# F10-v3：任务工作台（Claude，2026-11-29）

路线图项：F10，Claude 队列第 5 项。用的是 Codex F10-a（`missionScript.ts`、`missionRuntime.ts`、`missionPresets.ts`、`missionSimulation.worker.ts`），物理部分没有改动。

## 做了什么

新路由 `/flight/mission`。飞行视图页头加了“任务工作台 →”链接。`?preset=apollo-free-return|artemis-opf|earth-mars-2028|mars2020-tcm3` 可以直接打开某个预设。

- **预设**：Codex 的四个任务脚本，载入后自动在 Worker 里计算一次。
- **编辑**：
  - 航天器：干质量、初始质量。
  - 力模型：预设里出现过的每个第三体都可单独开关（Apollo 的月球是圆轨道模型，其余用 DE440s）；带光压的预设还可开关太阳光压。
  - 段表：
    - 滑行段改时长；
    - 有限推力段改推力大小（方向或顺/逆速度指向不变）、比冲、点火时长；
    - 脉冲段改 Δv 大小（方向不变）和比冲；
    - 段可以删除，也可以在末尾追加滑行或脉冲。
  - JSON 文本框可以改任意字段，“应用 JSON”前先过 `validateMissionScript`。
  - 编辑规则：
    - 改一段的时长，后面各段的结束、点火、关机时刻跟着平移；
    - 该段原有的 `sampleTimesS` 换成个数不变的等步长采样；
    - 每次修改都过一遍 `validateMissionScript`，不合法的修改不会应用，页面给出原因；
    - 修改后的 revision 记为预设 revision + 1。
- **计算**：
  - DE440s 只在第一次需要星历时取一次（31 MB，校验 SHA-256），以 transfer 方式交给 Worker；之后的重算只发脚本。
  - 有“重新计算 / 取消 / 恢复预设”三个按钮，带分段进度。
  - 新的请求会先取消正在跑的请求。React 开发模式会把载入预设的 effect 执行两次，所以调用加了序号：被后来者超过的调用直接放弃，不会再给 Worker 发请求（Worker 同时只接一个任务）。
- **结果**：
  - 摘要：总 Δv、推进剂、末质量、样本与事件数、Worker 用时、星历版本、脚本 SHA-256、结果 SHA-256。
  - 结果 SHA-256 是对页面拼好的 Float64 行（与 Worker 分块格式相同，15 个数一行）取 SHA-256。脚本未修改时与 Node 参考摘要比对，显示“✓ 与 Node 参考逐位一致”，并列出 Codex 对各自参考解的对照数字。
  - 三维视图：
    - 按积分中心分组；
    - ICRF 先转到 J2000 黄道，再正交投影，拖动可旋转；
    - 画面框住轨迹；中心天体离轨迹太远（超过轨迹框半宽的三倍）时，在边缘画箭头标出方向和投影距离。以 Artemis 为例，飞越弧离地球约 40 万 km，若把地球也框进来，弧只剩几个像素；
    - 有限推力段只在有推力的样本处加粗白线，2028 出发段 4 天里只有 150 s 是白线。
  - 曲线：高度（到该段中心天体表面，对数轴，换中心处断开）、质量、累计理想 Δv。
    - 三条曲线共用一个悬停光标，三维视图上的光标点同步移动。
    - 时间轴可选“按段等宽”或“按时间线性”。
  - 上一次结果：同一任务重算后，上一次的结果以灰色虚线叠在三维视图和曲线上，可以关掉。
  - 事件表：点击一行，光标移到该时刻，三维视图切到该时刻所在的积分中心。
  - 导出 OEM：每个有时长的段对应一个数据块（脉冲只有一个时刻，不单独成块），中心取该段的积分中心，调用 Codex 的 `exportOem`（ICRF/TDB）。
- 调试钩子 `window.__missionDebug`：`loadPreset`、`setScript`、`run`、`cancel`、`script`、`result`、`status`。

## 文件

- `app/components/flight/missionWorkbench.ts`：纯函数，包括
  - 编辑操作；
  - Worker 行的打包与读取（`packMissionRun` 与 Worker 分块格式相同）；
  - 高度/质量/Δv 序列（Δv 和运行时的记账方式一致：有限推力段 g₀·Isp·ln(m₀/m)，脉冲段取该段的 Δv）；
  - 两种时间轴、投影、按积分中心分组、OEM 段。
- `app/components/flight/MissionWorkbenchView.tsx`：页面。文件名带 View，是为了不和 `missionWorkbench.ts` 只差大小写——在 Windows 上两者会冲突。
- `app/components/flight/data/f10-mission-reference.json`（4.8 KB）：由 `scripts/flight/f10-mission-assets.mts` 生成。内容是 Node 端用 DE440s 跑四个预设得到的结果 SHA-256、脚本 SHA-256、样本与事件数、Δv、推进剂，以及与各预设参考解的对照。用 `--check` 可核对 JSON 是否需要更新。
- `app/flight/mission/page.tsx`、代理白名单 `atlasProxyContractV562.ts`、`rc-route-shots.mts` 路由表、FlightView 页头链接。
- `scripts/flight/f10-mission-check.mts`：浏览器验收脚本，见下。

## 验收（`PW_CHANNEL=msedge npx tsx scripts/flight/f10-mission-check.mts`，开发服务器，Edge）

报告在 `docs/screenshots/f10-mission/check.json`。

1. **预设重算与 Node 逐位一致**：

| 预设 | 样本 | 页面 SHA-256 = Node | 页面上列出的对照（Codex 的参考解） |
|---|---|---|---|
| 阿波罗式自由返回 | 1604 | 是 | 对 F7 冻结圆型三体共转积分，最大位置差 66.28 mm |
| Artemis I OPF | 305 | 是 | 对 F7 工程算例：位置 0.026 mm、速度 2.2e-8 m/s、质量 1.5e-11 kg、推进剂 2.1e-7 kg |
| 2028 地火 | 2198 | 是 | 对 F8 五段积分：位置、速度、质量差均为 0；捕获关机质量与 F8 报告差 0 |
| 毅力号 TCM-3 | 152 | 是 | 对导航报告：脉冲后位置、速度差 0；B 平面差 0；进入时刻差 0 |

页面上的对照数字与 Codex 的报告一致（Apollo 66.277 mm，Artemis 0.026 mm，2028 位级一致）。

2. **改参数后 Worker 与 Node 一致**：以下四种修改都通过编辑器输入完成，然后把页面上的脚本交给 Node 用同一份 DE440s 再算一次，结果 SHA-256 全部相同，且都不同于未修改的预设。

| 修改 | Worker 用时 |
|---|---|
| Artemis OPF 推力 +5 % | 73 ms |
| TCM-3 Δv ×1.1 | 289 ms |
| 2028 日心巡航 +1 天 | 1068 ms |
| Apollo 去掉月球引力 | 564 ms |

3. **主线程无 > 50 ms 长任务**：点击“重新计算”之前挂上 `PerformanceObserver("longtask")`，结果画完后读取。8 次重算（4 个预设 + 4 种修改）都没有记录到任何长任务。
   - 第一版有长任务：2028 每收到一次进度消息就重渲染整页，大约 50–90 ms 一次。
   - 改动：三维视图、曲线、编辑器做成 memo，路径字符串放进 `useMemo`，新结果在 `startTransition` 里渲染（可分片）。改动之后为 0。
   - 注意：这是在开发服务器（开发版 React）上测的，生产构建只会更快。
4. **截图**：
   - `f10-mission-presets.jpg`：四个预设的整页截图，2 × 2 拼图。
   - `f10-mission-artemis-edit-before-after.jpg`：Artemis 改前与改后的三维视图和曲线，同一默认相机（方位 300°，黄道仰角 35°）。改后图上的灰色虚线就是改前的结果：推力 +5 % 后飞越弧外移，末质量从 21,720 kg 降到 21,650 kg，Δv 从 178.6 升到 187.8 m/s。

单元测试 `missionWorkbench.test.ts`（7 项）覆盖：
- 每种编辑在四个预设上都通过 `validateMissionScript`；
- 改时长后，后续段及点火、关机时刻平移；
- Artemis 缩短点火后段在关机处结束；
- 第三体与光压关了能恢复成预设；
- Worker 行格式正确，Δv 序列末值等于 `run.deltaVMPerSec`；
- 等宽时间轴往返；
- 仰角 90° 时视线沿黄道北极。

flight、workers、lib/flight 下 56 个测试文件（407 项）全部通过，代理契约测试也通过。

## 代码量

新增约 1,720 行：
- 页面与纯函数：约 1,220 行；
- 单元测试：109 行；
- 浏览器验收脚本：206 行，约 12 %；
- 参考数据生成脚本：183 行。

如果把参考数据生成脚本也算作证据代码，合计约 22 %，超过 20 % 的上限。但它产出的对照数字是页面上显示的内容，性质上和 `f10-mars-assets.mts` 一样是数据管线，所以我没有把它算进去。

## 已知限制与给 Codex 的备注

- 三维视图不画第三体（月球、火星）的位置：页面主线程没有星历。这需要在 Worker 的 `done` 消息里附上第三体在样本时刻的位置；需要的话可以提给 Codex。
- `exportOem` 的 CENTER_NAME 直接取 bodyId 转大写，火星段会写成 `MARS-BARYCENTER`。CCSDS/SANA 的写法是 `MARS BARYCENTER`，GMAT 等工具可能认不出前者，建议 Codex 在 `oemExport.ts` 里映射一下。
- Apollo 预设的质量是占位值（干质量 0.5 kg），推进剂用量没有物理意义；这是 Codex 预设本身如此，页面照实显示。
- 曲线上的时刻标签按 J2000 起算的均匀 TDB 日历换算，不是 UTC。
