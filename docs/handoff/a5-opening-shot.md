# A5 首页开场镜头：直接落位加短推镜（2026-12-04）

路线图：A5“未做：首页开场镜头”。计划表：`claude-next-plan.md`“下一批分工（2026-12-04）”的空档项。设计草案见 `a5-opening-shot-design.md`。用户选了方案 A。

## 做了什么

- **落位**：开场不再从俯视轨道图 (−190, 330, 780) 滑过去。R3F 跑第一帧时，相机直接放到开场机位的射线上（目标 → 相机）。
  - 机位规则仍是 `orbitAtlasOpeningView`，和美 2 相同。
  - 地球方向优先用物理状态；物理状态还没到时，用 `SOLAR_SYSTEM_BODIES` 的历元种子位置。两者只差加载期间走过的一点轨道角，见“近似”。
- **短推镜**：参数在 `ORBIT_ATLAS_OPENING_DOLLY`（`app/lib/orbitAtlasPresentation.ts`）：
  - 起点是 1.25 倍距离，沿同一射线推到 1 倍；
  - 时长 4 s，smootherstep 缓入缓出；
  - 帧率门槛：从第一次拿到物理状态起，连续 10 帧都在 33 ms 以内才开始播；
  - 最多等 6 s，等不到就不播，相机停在 1.25 倍。草案写的是 3 s，实测桌面在物理就绪后约 2.7 s 才稳定，所以放宽到 6 s。
- **减少动态效果**：
  - 用 `matchMedia("(prefers-reduced-motion: reduce)")` 判断，相机直接放在 1 倍，之后不再动；
  - 运行中改了设置也会响应：正在等的推镜取消，正在播的推镜在当帧跳到终点。
- **打断**：window 上的 pointerdown、wheel、keydown 监听（capture 阶段）。推镜无论在等还是在播，有输入就停下，相机留在原地交给 OrbitControls。
- **不变的部分**：`?opening=0`、“重置视图”、“轨道俯视图”按钮都不变。

## 验收

脚本：`MOTION=1 npx tsx scripts/a5-opening-shots.mts <label>`，判据写在文件头。

- **测量方法**：每个 requestAnimationFrame 读一次 `__atlasBodyScreenV1` 的相机位置。只统计真正画了东西的帧，即这一帧有 WebGL draw 调用。加载前几秒 rAF 在跑，但 R3F 还没开始画，这些帧不算。
- **环境**：Edge，开发服务器。
- **数据**：前后两份原始数据为 `docs/screenshots/a5-opening-shot/{before,after}-motion.json`。

| 项 | 之前（滑动） | 之后（落位 + 推镜） | 判据 |
| --- | --- | --- | --- |
| 桌面第一张画面的相机 | (−190, 330, 780)，俯视图 | (229.05, −302.46, 90.72)，开场射线上 1.25 倍 | 不是俯视图 ✔ |
| 桌面动画 | 只有 1 个移动帧，一跳到位；33 ms 内 0 % | 445 帧，10.7–14.3 s；33 ms 内 99.3 % | ≥ 90 % ✔ |
| 手机动画 | 37 帧，33 ms 内 89.2 % | 569 帧，7.6–11.3 s；33 ms 内 99.5 % | ≥ 90 % ✔ |
| 桌面减少动态效果 | 动了 2 帧 | 第一张就是终点 (180.72, −228.19, 72.58)，0 帧移动 | 0 ✔ |
| 手机减少动态效果 | 动了 2 帧 | 0 帧移动 | 0 ✔ |
| 打断（推镜开始约 1 s 后拖动） | 拖动结束 1.5 s 后 0 帧移动 | 拖动结束 1.5 s 后 0 帧移动；终点离开场机位 253.6 单位，没有回到终点 | 只跟随拖动 ✔ |
| 横向溢出 | 1920 = 1920，390 = 390 | 1920 = 1920，390 = 390 | 相等 ✔ |
| 终点机位 | (180.72, −228.19, 72.58) | 同左 | 相同 ✔ |

- 拖动的起点放在空天区 (0.2w, 0.3h)，不在天体上，避免点中天体触发聚焦锁定。
- 之前那列的“拖动”是在旧滑动期间测的。

### 同机位截图

`SETTLE_MS=20000 npx tsx scripts/a5-opening-shots.mts`：桌面 1440×900@1.5，手机 390×844@3。在推镜结束后拍，前后终点机位规则相同。

| | 太阳半径 | 地球半径 |
| --- | --- | --- |
| 桌面 之前 / 之后 | 13.39 / 13.39 px | 6.79 / 6.79 px |
| 手机 之前 / 之后 | 12.55 / 12.55 px | 6.39 / 6.39 px |

- 两张终点画面只有时钟和行星位置不同：两次运行到点的物理时刻不一样，构图相同。
- 文件：`before-dolly-{desktop,phone}.jpg`、`after-dolly-{desktop,phone}.jpg`。草案阶段的 `before-{desktop,phone}.jpg` 保留。

## 近似和已知限制（已写进注释）

- 推镜参数（1.25 倍、4 s、10 帧 / 33 ms、6 s）是目测选的，不是推出来的。
- 帧率一直不稳时，推镜不播，相机停在 1.25 倍。这仍是一张完整的开场构图，只是远一些。
- 用历元种子落位时，地球方向和物理就绪时的方向差几小时的轨道运动，远小于 1°。推镜终点按种子方向算，不再修正。
- R3F 大约 6–8 s 后才开始画。在那之前画面是加载状态，本项没有改加载遮罩。
- “重置视图”在减少动态效果时仍有 80 ms 插值（`CAMERA_FOCUS_REDUCED_MOTION_MS`）。那是用户主动的操作，不在本项范围内。
- 银河带方位那一步没有做，等 A8 统一曝光，见草案。

## 测试

- `npx vitest run app/components/AtlasSceneFocusCameraBridgeM4.test.tsx app/components/AtlasSceneFocusCameraBridgeV638.test.tsx app/lib/orbitAtlasPresentation.test.ts`：88/88。
- 改动的文件，`tsc` 无报错。

## 文件

- `app/components/AtlasSceneFocusCameraBridge.tsx`
- `app/lib/orbitAtlasPresentation.ts`
- `scripts/a5-opening-shots.mts`
- `docs/handoff/a5-opening-shot.md`
- `docs/screenshots/a5-opening-shot/*`
