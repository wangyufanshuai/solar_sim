# C4：航天器近景视觉预研（Claude，2026-11-16）

分支 `claude/f1-flight-visuals-a9-candidate`，基于 8354b8a3。路线图 F3（航天器视觉），推进的验收项：近景跟随航天器时画面无抖动（抖动前后对比，同一机位）；轨迹带区分已飞 / 未飞和燃烧段；真实比例与显示放大可切换并持续提示；尾焰亮度由推力 / Isp 决定。只改了 Claude 负责的 `app/components/flight/`、`app/effects/`、`scripts/flight/`、相机与镜头，没有动 `app/lib/astro/`、`app/lib/flight/` 和物理部分。没有下载 glTF，航天器用的是程序生成的占位几何体。

数据：`app/lib/astro/fixtures/artemis-i-demo.json`（月球距离上合成的二体圆轨道，361 个采样点，每 3600 s 一个；`thrustN` 全为 0；事件有 burn-start T+0、staging T+1 h、burn-end T+2 h 等）。

## 改动

| 文件 | 内容 |
| --- | --- |
| `app/components/flight/floatingOrigin.ts`（新） | 渲染原点相对坐标：`relativeToOrigin` / `writeRelative` 先用 float64 做 (x − O) / km_per_unit，再写进 float32。`float32HalfUlp`、`pixelsForError` 用来估算误差。 |
| `app/components/flight/FlightScene.tsx`（重写） | 显式渲染原点 O = 当前焦点（地球、月球或航天器）。航天器、月球和局部轨迹带按 float64 算到相对 O 的坐标；地心组（地球、整条轨迹带、事件、行星标记）放在 (0 − O)。相机近平面随距离变：near = min(1e-3, max(1e-9, d·1e-3)) 单位。开对数深度缓冲。航天器焦点的最小距离从 20 km 改为 4 m。轨迹加密容差从 20 km 改为 1 km。新增 `__flightDebug.setView({distanceKm})`，`state()` 里加了 `originKm`。 |
| `app/effects/trajectoryBandMaterial.ts`（新） | 实例化的屏幕空间轨迹带着色器（每段一个四边形，宽度按像素算，在近平面处裁掉）。每个片元按时间和 `uNow` 判断已飞 / 未飞（未飞段透明度 0.45）。按段着色：滑行 / 燃烧（按推力占比从橙到亮黄）/ 不自洽段。 |
| `app/effects/exhaustPlumeMaterial.ts`（新） | 加法混合的尾焰着色器，是显示映射，不是辐射模型（见下）。 |
| `app/components/flight/Spacecraft.tsx`（新） | 占位航天器：Orion + 欧洲服务舱比例的基本几何体，单位米；喷口处挂尾焰。 |
| `app/components/flight/spacecraftDisplay.ts`（新） | 发动机状态（来源：轨迹数据 / 演示值 / 无）、尾焰映射、轨迹带分段类别、局部窗口采样时刻、显示放大倍数。 |
| `app/components/flight/FlightView.tsx` | “近景”按钮（距航天器 40 m）；“显示放大”“演示推力”“航天器位置标记”三个开关；放大或演示推力打开时，顶部数据来源栏一直显示说明（`flight-magnify-notice`、`flight-demo-thrust-notice`）；推力读数（`flight-engine`）；图例加上“亮：已飞过 · 暗：未飞过”。 |
| `scripts/flight/flightPage.mts`（新）、`screenshot-flight.mts`、`measure-jitter.mts`（新） | 截图脚本支持 `--focus`、`--distance-km`、`--event`、`--check`、`--uncheck`；抖动测量脚本见下。 |
| `app/components/flight/spacecraftDisplay.test.ts`（新） | 8 个测试：浮点原点精度、像素误差、发动机状态与 Isp 推导、尾焰映射、轨迹带分段、局部窗口、放大倍数。 |

## 算法

### 浮点原点

float32 在 |x| 处的半个 ulp ≈ |x|·2⁻²⁴。地心坐标下月球距离约 384 单位（1 单位 = 1000 km），半 ulp 约 15–30 m。three.js 用 float64 组合 Object3D 矩阵，只把 modelView 乘积作为 float32 上传，所以真正的误差来自顶点缓冲里写成 float32 的绝对坐标。旧代码里网格已经挂在 −focus 的组下，但航天器标记是一个绝对坐标的 Points 顶点，轨迹带是 drei `Line` 的绝对 float32 顶点。旧版 FlightScene 头注释写的“2.4 cm”算错了 1000 倍，实际约 24 m；这段注释已经换掉。

现在每帧取 O = 焦点（float64）。离 O 近的东西（航天器、月球、当前时刻 ±1800 s 的局部轨迹带）都先在 float64 里减去 O 再写 float32，所以航天器本身恰好在 0。整条轨迹带仍是地心坐标的静态缓冲，在当前时刻前后 ±1800 s 处留一个空洞（`uHole`），由每帧重建的局部带补上。局部带 256 段，时间按 t = now + W·sign(u)·u² 分布，越靠近当前时刻越密。

### 轨迹带

段类别来自 `bandPiece`：该段 `thrustN > 0` 时算燃烧，强度为 F / F_ref；没有推力数据但落在 burn-start…burn-end 事件区间内时，也画成燃烧色（强度 1）；采样不自洽的段画成不自洽色。所以 fixture 推力全为 0 时，燃烧段照样能看出来。

### 尾焰（显示映射）

- 亮度：I = clamp(F / F_ref, 0, 2)，F_ref = 26.69 kN。
- 长度：L = 8 m × Isp / 316 s，与排气速度 Isp·g₀ 成正比。
- 着色器：I · gain · exp(−3a) · |n·v|^1.5 · (0.88 + 0.12·闪烁)，a 为沿轴坐标。|n·v| 是光程的近似替代：轴线上亮，轮廓处暗。颜色从喷口处的暖白过渡到尾部的紫色。这是近似，不是辐射传输。
- 有推力数据时，Isp 由契约里的质量历程推出：Isp = F / (ṁ g₀)，ṁ 取相邻采样点质量的差分。
- **演示值**：`DEMO_ENGINE = 26.69 kN、Isp 316 s`，为 Orion 服务舱主发动机（AJ10-190）的量级。只在打开“演示推力”、且时刻落在燃烧事件区间内时使用；不影响轨迹，界面会一直标注“演示推力”。

### 显示放大

放大倍数 M = max(1, 目标像素 / 真实像素)，目标是让 18.1 m 的占位模型在屏幕上约 60 px。M 只作用于模型的缩放，位置和轨迹仍是真实比例。打开时，顶部数据来源栏一直显示当前倍数，例如 40,000 km 处约 ×122,052。

## 近似与未决项

- **机体轴是本视图的假设**：+X 为机头和推力方向，尾焰沿 −X。契约目前没有规定推力轴，需要 Codex 在契约里明确。场景姿态 = Q(ECLIPTIC_FROM_ICRS)·q_att；fixture 的姿态让 +X 指向径向。
- 占位几何体不是真实模型：乘员舱为截锥 Ø5 × 3.3 m，服务舱为圆柱 Ø4.1 × 4.0 m，喷口 1.2 m，四片 7 × 2 m 太阳翼呈 X 形。40 m 近景里服务舱上的深色斜块是背光的深蓝色太阳翼。
- 航天器不接收地球或月球的阴影（日食事件 T+120 h 期间仍然受光）。
- 尾焰亮度、长度、颜色都是显示映射，见上。
- fixture 里没有近地（LEO）段，所以近地情况没有实测。机制相同，按 LEO 半径估算地球的平移误差约 0.4 m。

## 抖动测量（同一机位）

`PW_CHANNEL=msedge npx tsx scripts/flight/measure-jitter.mts <out.json> [url] --focus craft --distance-km D --speed S`：相机焦点放在航天器上，与航天器的相对位置保持不变；时钟以 S 模拟秒 / 实际秒播放。每帧从 WebGL 缓冲里读出画布中心 160 × 160 px，求品红色位置标记的质心，按 tdb 去重后取 180 帧。标记是点精灵，光栅化时会对齐到整像素，所以测量分辨率是 1 px。

| 情况 | 相机距离 | 速度 (s/s) | 帧数 | RMS (px) | 最大 (px) | 峰峰值 x, y (px) |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| 改动前 | 20 km | 0 | 180 | 0 | 0 | 0, 0 |
| 改动前 | 20 km | 60 | 180 | 1.02 | 1.75 | 3, 1 |
| 改动前 | 20 km | 3600 | 180 | 0.95 | 1.94 | 3, 1 |
| 改动后 | 20 km | 0 | 180 | 0 | 0 | 0, 0 |
| 改动后 | 20 km | 60 | 180 | 0 | 0 | 0, 0 |
| 改动后 | 20 km | 3600 | 180 | 0 | 0 | 0, 0 |
| 改动后 | 40 m | 60 | 180 | 0 | 0 | 0, 0 |
| 改动后 | 40 m | 3600 | 180 | 0 | 0 | 0, 0 |

改动前的代码无法测 40 m：航天器焦点的最小距离是 20 km，近平面是 1 km。按 20 km 处的实测误差外推，40 m 处 RMS 误差约 18.8 m，约合 510 px。原始数据在 `docs/handoff/screenshots/c4/jitter-*.json`。

## 截图（同一机位、同一时刻）

`docs/handoff/screenshots/c4/`，由 `PW_CHANNEL=msedge npx tsx scripts/flight/screenshot-flight.mts <out.png> [url] [滚轮次数] [选项]` 生成（无头 Edge，1440×900）。每张图旁的 JSON 记录相机位姿和该帧的 float64 状态。

| 场景 | 改动前 | 改动后 | 说明 |
| --- | --- | --- | --- |
| 默认地心视角 | `before-default.png` | `after-default.png` | 轨迹带改为实例化着色器，已飞 / 未飞分开显示 |
| staging 时刻，航天器焦点，40,000 km | `before-craft-default.png` | `after-craft-default.png` | 同一机位 |
| staging 时刻，航天器焦点，20 km | `before-craft-20km-burn.png` | `after-craft-20km-burn.png` | 改动前，标记明显偏离自己的轨迹线（20 km 加密容差加上 float32 绝对坐标）；改动后，标记落在线上 |
| 显示放大 + 演示推力，40,000 km | —（旧代码没有） | `after-craft-default-magnify-demo.png` | 顶部一直显示放大倍数和演示推力说明 |
| 近景 40 m，staging，演示推力 | —（旧代码最近 20 km） | `after-closeup-40m-demo.png` | 占位模型加尾焰；位置标记关闭 |
| 近景 40 m，T+60 h 滑行 | — | `after-closeup-40m-coast.png` | 滑行，无尾焰 |

## 验证

- `npx vitest run app/components/flight`：5 个文件、34 个测试通过。
- `npx vitest run kerrReference`：6 个文件、23 个测试通过。
- `PW_CHANNEL=msedge npx tsx scripts/kerr-v4/validate.mts`：退出码 0，五组配置全部完成。
- `PW_CHANNEL=msedge npm run validate:visual-physics`：96/96 通过（RTX 4060 Laptop，ANGLE D3D11）。
- 跑完后用 `git checkout` 还原了这两个脚本改写的报告 JSON。
- `npx tsc --noEmit`：改动的文件没有新错误（仓库原有的错误不变）。

## 场景标签避让（C4 补充，2026-11-17）

问题：航天器附近几个事件的锚点在屏幕上挤在一起，各自的 drei `<Html>` 标签互相压住，航天器位置标记的标签也被压住。

### 做法

`app/components/flight/SceneLabels.tsx` 取代了逐个事件的 `<Html>`、航天器标签和行星标记标签，改成画布上方的一层 DOM。它在每帧回调里命令式更新，顺序在场景定位和轨道控制之后、后处理渲染之前。锚点用 float64 投影，位置和网格用的是同一个渲染原点相对坐标。布局逻辑在 `app/components/flight/labelLayout.ts`：

1. **合并**：屏幕上相距不到 18 px 的事件锚点按单链接合并（并查集）。合并后的标签写当前时刻最近的那个事件，加“等 N 个事件”。鼠标悬停时列出全部成员，点击某一项就把时钟跳到该事件。航天器标签和行星标记标签不参与合并。
2. **排布**：按优先级贪心放置。顺序是航天器标签，然后事件（按与当前时刻的时间差，近的优先），最后行星标记。每个标签先试锚点周围的 6 个相邻位置（右、右上、右下、左、左上、左下；航天器标签从右上开始），再试向右和向左两列、上下各 8 行的堆叠位置。取第一个满足以下条件的位置：在视口内，不压已放好的标签，也不压别的锚点的点。都不行就忽略锚点再试一遍；还不行就隐藏这个标签，锚点仍然画出。用了堆叠位置的标签，会画一条从锚点到标签的引线。
3. 贪心排布不是最优装箱。它保证显示出来的标签两两不重叠，但不保证每个标签都显示。

事件面板的点击跳转没有改动。

顺带修掉的问题：旧代码对相机背后的天体也画了标签，因为 drei `<Html>` 没有判断背面，画出的是镜像投影的位置。默认机位下顶部的“土星”就是这样来的：土星方向与视线方向的夹角余弦为 −0.93，也就是在相机背后。新代码对 NDC z > 1 的锚点不画标签，所以改后少了这一个标签。

### 测量

`PW_CHANNEL=msedge npx tsx scripts/flight/measure-label-overlap.mts <out.json> [url] [选项]` 读出每个可见场景标签的屏幕矩形，统计两两相交（x、y 方向都超过 0.5 px）的对数。新代码按 `[data-flight-label]` 找标签；旧代码没有这个属性时，退回旧的 `<Html>` 标记（事件标签框、航天器标签、行星标签）。原始数据在 `docs/handoff/screenshots/c4/labels-{before,after}-*-overlap.json`。

| 机位 | 改前：可见标签 / 重叠对数 | 改后：可见标签 / 重叠对数 |
| --- | ---: | ---: |
| 默认地心视角 | 2 / 0 | 1 / 0（少的是相机背后的“土星”，见上） |
| staging，航天器焦点，40,000 km，显示放大 + 演示推力 | 8 / 7 | 6 / 0 |
| staging，航天器焦点，20 km | 7 / 2 | 5 / 0 |
| staging，近景 40 m，演示推力，位置标记关 | 6 / 2 | 4 / 0 |

改后可见标签变少的原因有两个：两个日食事件合并成“fixture eclipse marker 等 2 个事件”；“土星”不再画。

### 截图（同一机位、同一时刻）

| 机位 | 改前 | 改后 |
| --- | --- | --- |
| 默认地心视角 | `labels-before-default.png` | `labels-after-default.png` |
| 40,000 km，显示放大 + 演示推力 | `labels-before-craft-40000km-magnify-demo.png` | `labels-after-craft-40000km-magnify-demo.png` |
| 20 km | `labels-before-craft-20km.png` | `labels-after-craft-20km.png` |
| 近景 40 m，演示推力 | `labels-before-closeup-40m-demo.png` | `labels-after-closeup-40m-demo.png` |

验证：`npx vitest run app/components/flight` 6 个文件、40 个测试通过（新增 `labelLayout.test.ts`，6 个测试）；`npx vitest run kerrReference` 23 个测试通过；改动文件没有新的 tsc 错误。在浏览器里试过：悬停合并标签会列出成员，点击“fixture eclipse exit marker”后时钟跳到 T+121 h。

## F3 有限推力轨迹接入（2026-11-17）

`/flight` 左上角新增“轨迹”菜单，也可以用 `?traj=<id>` 选择（`app/components/flight/flightTrajectories.ts`）：

| id | 数据 | 默认速度 |
| --- | --- | --- |
| `artemis-demo`（默认） | `artemis-i-demo.json`，合成二体圆轨道 | 1 时/秒 |
| `f3-finite-thrust` | Codex F3 积分：400 km 圆轨道起步，20 kN、Isp 450 s 燃烧 900 s | 1 分/秒 |
| `f3-lunar-perturbation` | Codex F3 积分：48 h，月球摄动来自 DE440s，无推力 | 10 分/秒 |

- 每条轨迹单独设定时间范围、星历窗口和顶部来源说明。
- 打开时的时刻为 t0 + min(0.3 天, 0.25 × 时长)。所以 Artemis 演示仍从 T+0.3 天开始，2 小时的 F3 弧从四分之一处开始。

### 尾焰、推力、质量来自轨迹数据

F3 轨迹的 `thrustN` 不为零，所以推力读数来源显示为“轨迹数据”。燃烧段的读数是 20.0 kN、Isp 450 s、ṁ 4.53 kg/s，其中 Isp 由契约里的质量历史反推，与 F3 交付文档一致。质量也直接读轨迹。

### 推力方向与姿态不一致（需要 Codex 处理）

- F3 fixture 的姿态全程是单位四元数 [0, 0, 0, 1]，推力却沿轨迹系 +Y。
- 本视图假设机体 +X 是推力轴（契约没有规定推力轴）。按这个假设，两者相差 90°（`maxThrustAttitudeMismatchDeg`，有测试）。
- 画面处理：
  - 模型按轨迹姿态摆放。
  - 尾焰从喷管出口出发，沿“推力的反方向”画。方法是用姿态的共轭把推力转到机体系（`thrustDirectionBody`）。
  - 顶部常驻提示“姿态为占位值……最多相差 90°”。
  - 演示推力仍沿机体 −X。
- **请 Codex 在 F3 下一轮：**
  1. 在契约里写明机体推力轴，建议 +X。
  2. 让 fixture 的姿态与推力方向一致，例如燃烧段沿速度方向。
- 一致以后，提示会自动消失。

### 标签重叠修正

在 F3 默认视角下，“burn-end 等 3 个事件”和“periapsis”的标签重叠了（`measure-label-overlap.mts`：1 对）。

- 原因：标签尺寸只在文字变化时测量。图层还没挂到页面上的前几帧，测得宽高都是 0；文字不再变的标签（如 periapsis）就一直按 0 宽排版。
- 修正（`SceneLabels.tsx`）：
  - 测得 0 时，下一帧重测。
  - 网页字体加载完成后，全部重测。
- 修后 0 对；Artemis 默认视角仍是 0 对。

### 截图（`docs/handoff/screenshots/f3/`）

| 机位 | 文件 | 说明 |
| --- | --- | --- |
| Artemis，staging，近景 40 m，演示推力 | `artemis-closeup-40m-demo.png` | 与 C4 的 `labels-after-closeup-40m-demo.png` 同一机位、同一时刻。3D 画面里的差异只在尾焰范围内（同一份代码连拍两次，差异也同样落在尾焰范围内，是尾焰着色器随时间变化）。左栏多出轨迹菜单；TDB−TT 读数从 −1244.4 µs 变为 −1270.4 µs，来自上一提交改用 F1 SOFA 时间尺度 |
| F3，默认地心视角，T+0.5 h | `f3-default.png` | 滑行，推力 0，质量 45,921 kg |
| F3，burn-start，近景 40 m | `f3-burn-closeup-40m.png` | 读数为 20 kN / 450 s（轨迹数据）；顶部有姿态提示 |
| 同上，相机拖到黄道北方俯视（`--orbit 0,400`） | `f3-burn-closeup-40m-top.png` | 尾焰与机体轴约成 90°（屏幕上量得约 88°），方向与燃烧段轨迹带（速度方向）相反 |
| F3，periapsis，近景 40 m | `f3-coast-closeup-40m.png` | 滑行，无尾焰 |

- 截图脚本新增 `--orbit dx,dy` 选项：在画布中心按像素拖动轨道相机。
- 验证：
  - `npx vitest run app/components/flight`：6 个文件、44 个测试通过（新增 3 个推力方向测试）。
  - `kerrReference`：23 个测试通过。
  - `scripts/kerr-v4/validate.mts`：通过，a0.99-i85 的状态一致率为 0.99976。
  - 改动文件没有新的 tsc 错误。

## 事件标注收尾（2026-11-17）

路线图项：C4“事件标注”。验收点：事件在轨迹带、时间轴、事件列表三处一致，可点击跳转；标签不重叠。

改了什么（`flightEvents.ts`，纯函数，5 个测试）：

- **中文事件名**：点火 / 熄火 / 分级 / 影响球边界 / 进入阴影 / 离开阴影；近拱点按 `bodyId` 叫近地点、近月点。
  - 轨迹带上的标签改用这些名字（原来显示 `label`，没有 `label` 时显示 `burn-start` 这类原始代码）。
  - 事件自带的 `label` 仍在事件列表里显示（灰色小字）。
- **时间轴标记**（`FlightView.tsx`，滑条上方）：
  - 每个事件一条竖线，点击跳到该时刻。相距小于时间轴 0.6% 的事件共用一条，悬停提示里列出全部（如“熄火 · 分级”）。
  - 燃烧区间画成橙色条：取燃烧事件区间与“采样带推力”区间的并集。
  - 竖线按滑块圆心的行程（两端各内缩 8 px）摆放，跳到事件后滑块圆心正对竖线。
  - 下一个事件的竖线更亮。
- **事件列表**：按时间排序；已过的事件变暗；下一个事件加框并显示倒计时；状态栏多一行“下一事件 近地点 · T−1.57 h”。
- **左栏高度**：限制在视口内并可滚动。改前在 900 px 高的窗口里，左栏一直延伸到底部时间栏下面。
- 截图脚本 `--event <文字>` 改为在事件列表里按“包含”匹配（类型名或事件自带的 label 都可以，例如 `--event 分级`、`--event "fixture staging"`）。

### 截图（`docs/handoff/screenshots/c4-events/`，同一机位：默认地心 30,000 km）

| 文件 | 说明 |
| --- | --- |
| `before-*.png` / `after-*.png` | 三条轨迹默认视角的改前 / 改后。画布中间区域只有轨迹带上的标签文字不同（像素差的包围盒都落在标签上）；左右栏和底栏是本次的界面改动 |
| `after-f3-staging.png` | F3 跳到“分级”（T+0.25 h）：滑块正对“熄火 · 分级”竖线，0–0.125 是橙色燃烧条，列表里近地点加框、倒计时 T−1.57 h |
| `labels-*.json` | `measure-label-overlap.mts`：Artemis 1 个可见标签，F3 3 个，月球摄动短弧 8 个，重叠都是 0 对 |

### 给 Codex：月球摄动短弧的采样太稀

`artemis-f3-lunar-perturbation.json` 的 49 个采样间隔 3600 s，而这条轨道 |r| 6,759–6,778 km，周期约 5,554 s：
一个采样段跨 0.65 圈。契约审核 B4 的一致性检查判定 48/48 段不自洽，页面按直线连接，弦线穿过地球（T+7.2 h 时显示高度 −1,635 km）。
页面已经如实标出“不自洽段”，但数据本身需要加密：建议间隔 ≤ 60 s（与有限推力那条一致），至少 ≤ 周期 / 50 ≈ 110 s。

验证：`npx vitest run kerrReference app/components/flight` 14 个文件 74 个测试通过；改动文件 eslint、tsc 无新问题。
