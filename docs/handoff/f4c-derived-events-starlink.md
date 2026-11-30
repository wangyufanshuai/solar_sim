# F4-c′：/flight 推导事件与星链多星同屏

日期：2026-11-17。分支：`claude/f1-flight-visuals-a9-candidate`。路线图项：F4（Claude 侧），对应 `claude-next-plan.md` 的 F4-c′。

## 做了什么

1. **推导事件**：ISS · OEM 和 ISS · TLE 两项在导入时打开了 Codex 导入层的 `derivePeriapsis`。
   - 事件时刻由 `derivePeriapsisEvents` 求得：对插值后的源状态求径向速度的根，二分到 1 µs。
   - 这些是模型推导的事件，不是源文件里的标注。页面在三处标“推导”：事件列表（徽标）、时间轴刻度标签、场景里的事件标签。
   - 适配层把这类回放标为 `eventBasis: "derived"`，页面据此决定是否加标记。
2. **星链 · TLE**（`?traj=starlink-tle`）：
   - 主星是仓库 TLE 目录节选里的第一颗星链 NORAD 44714。从它自己的 TLE 历元起，用 SGP4 每 60 s 推算一次，共 6 小时。网格与 Codex 的 `real-starlink-sgp4-replay.json` 相同。
   - 节选里的其他对象在同一组 TDB 时刻用 SGP4 推算，作为**同屏卫星**。共 3 颗星链加 ISS，排序是星链在前、ISS 最后。
   - 密度控制：
     - 左栏“同屏卫星 n / 4”滑块，取值 0–4；
     - “同屏卫星轨道线”开关；
     - 图例列出每个对象的名称、NORAD 号和颜色。
   - 同屏卫星的画法：轨道线是细线，位置是小点。两者都做深度测试，所以在地球背后时会被遮住。位置插值用与主星相同的三次 Hermite。
   - 同屏对象画在地心组里，用 float32 场景单位。聚焦到航天器时会带上组偏移的 float32 舍入，量级是米，只影响显示，不进任何读数。代码注释里已标为近似。
3. 所有数值都来自 Codex 的导入层（`importMission`、`createMissionReplay`、`derivePeriapsisEvents`）。Claude 侧没有改任何位置、速度或事件时刻。

## 对照与验收

| 验收 | 结果 |
| --- | --- |
| 事件时刻等于导入层的值 | `flightTrajectories.test.ts`：ISS OEM 的 2 个事件与直接调用 `derivePeriapsisEvents` 的结果逐个严格相等，与 Codex 夹具 `real-iss-oem-replay.json` 相差 < 1e-5 s。页面上逐个点击事件后，时钟停在的时刻与夹具的差为 0 s（`f4c-events-check.json` 中的 `eventDtS`）。 |
| 标签与契约一致 | 事件 kind 都是 `periapsis`，bodyId 是 `earth`，标签是导入层给的“由源状态径向速度根推导”。页面另外加了“推导”徽标和后缀。 |
| 星链回放与 Codex 夹具一致 | 361 个样本：时刻差 < 1 µs，位置差 < 1e-6 km。4 个推导近地点与夹具相差 < 1e-5 s。 |
| 同屏卫星位置 | 页面最后一帧的位置（`window.__flightCompanions`）与 Node 端用同一份回放在页面同一 TDB 下算出的位置相比，最大差 1.5e-12 km。 |
| 密度控制 | 滑块设为 2：只画 44718 和 44723。设为 0：同屏卫星全部移除。 |

`scripts/flight/f4c-events-check.mts` 在无头 Edge 里检查了 8 项，全部通过。

## 截图（同机位、同时刻）

截图在 `docs/handoff/screenshots/f4c/`，PNG 不进 Git。

- ISS · OEM，12:10 UTC，默认地球视点。改动前是 `../f4/iss-oem.png`，改动后是 `iss-oem-after.png`。
  - 变化共 7858 个像素，只出现在以下位置：
    - 右栏事件列表；
    - 场景里的“近地点（推导）”标签和事件点；
    - 左栏新增的“下一事件”一行；
    - 底部时间轴刻度。
  - 地球和轨迹的像素没有变化。
- 星链，同一时间比例：`starlink-4.png`（4 颗同屏）、`starlink-0.png`（0 颗）。
- 回归检查：artemis-demo 和 f3-finite-thrust 与 F4-a 的截图同机位、同时刻比较，变化像素数为 0。
  - F3 第一次比较有 4116 个像素不同，原因是 Next 开发模式左下角的“Compiling…”提示浮层。重拍后为 0。

## 没做 / 等待

- **完整星链目录**：1.78 MB TLE，在仓库外，浏览器端怎么提供还要和 Codex 商定。在那之前，同屏卫星只有仓库节选里的 4 个对象。
- **进出影事件**：Codex 还没有交付。
- **ISS 质量的状态标注不一致，请 Codex 定**：
  - Codex 夹具 `real-iss-oem-replay.json` 标为 `measured`；
  - Claude 适配层标为 `modeled`，理由是这个值来自 OEM 注释里的常值，不是遥测。
- **F4-c 发射镜头**：仍然缺 Artemis/SLS 的真实数据。

## 验证命令

```
npx vitest run app/components/flight app/lib/flight app/lib/astro app/lib/kerr-v4/kerrReference.test.ts   # 34 个文件 277 项通过
PW_CHANNEL=msedge npx tsx scripts/flight/f4c-events-check.mts docs/handoff/screenshots/f4c http://127.0.0.1:3002
PW_CHANNEL=msedge npx tsx scripts/flight/f4-source-check.mts output/f4-recheck http://127.0.0.1:3002   # 11 项通过
PW_CHANNEL=msedge npx tsx scripts/kerr-v4/validate.mts   # 跑完后 git checkout 它改写的 GPU 结果 JSON
```
