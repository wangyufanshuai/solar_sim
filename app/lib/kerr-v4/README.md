# Kerr v4：逐像素 Kerr 光线追踪（路线图 A1）

这一版用真正的 Kerr 零测地线替换 `KerrRayTraceRendererV3` 里的 2D 启发式着色器。屏幕上每个像素都从相机出发积分一条光线。GPU 结果和 float64 参考逐像素比对过，Cinematic 和 Science 两种显示用的是同一套几何、红移和颜色。

## 文件

| 文件 | 作用 |
| --- | --- |
| `kerrMetricKS.ts` | Kerr–Schild 笛卡儿坐标下的度规、解析导数、哈密顿方程；ISCO、光子轨道、圆轨道 E/L/Ω |
| `kerrDiskModel.ts` | Page–Thorne 通量表（数值积分）、黑体 CIE → 线性 sRGB 颜色表 |
| `kerrCameraV4.ts` | 观测者（静止或圆轨道）的正交标架（float64 度规 Gram–Schmidt），像素 → 初始动量，天空多普勒因子 |
| `kerrReferenceTracer.ts` | float64 参考：Dormand–Prince 5(4)，rtol 1e-10，割线法定位赤道面穿越 |
| `kerrShaderV4.ts` | GLSL ES 3.00 着色器（与参考同一组方程，float32 + RK4）、uniform 打包、两个预设 |
| `kerrWebGLRendererV4.ts` | 不依赖框架的 WebGL2 驱动；`KerrCinematicPipelineV4` 负责 HDR、bloom 和 ACES |
| `kerrThreeV4.ts` | three.js 材质与 uniform 绑定（three 0.170 实测与原生 WebGL 路径逐像素一致） |
| `../../components/KerrRendererV4.tsx` | R3F 组件 |
| `kerrReference.test.ts` | 解析校验（vitest） |
| `validation/validation-128-step0.04.json` | GPU 对 float64 的验证记录 |
| `../../../scripts/kerr-v4/` | 交互演示的源码与构建脚本、验证脚本 |
| `../../../public/kerr-v4-demo.html` | 构建好的单文件演示（开发服务器下访问 `/kerr-v4-demo.html`，也可直接双击打开） |

## 物理与数值

- 坐标：Kerr–Schild 笛卡儿坐标，G = c = M = 1，自旋沿 +z。外视界在该坐标下正则。
- 光线：哈密顿形式 H = ½(−k_t² + |k|²) − ½ f L²，L = −k_t + l·k。k_t 守恒。
- 相机：默认是 KS 静止观测者 u ∝ ∂_t（必须位于能层外）；也可以是赤道圆轨道观测者（见下文 S7 一节）。按构造 k·u_obs = 1，所以 g = 1 / (k·u_em)，对任何观测者都成立。
- 吸积盘：赤道面薄盘，不透明，从 ISCO 延伸到 rOut。发射体沿顺行开普勒圆轨道运动。通量用 Page–Thorne 公式，T ∝ F^¼，观测温度 T_obs = g·T。
- 颜色与亮度：取观测温度 T_obs 下黑体的 CIE Y 亮度和色度。对黑体盘来说这正是可见光波段的观测结果，所以多普勒增亮和颜色偏移会自动出现，不需要另外编写。
- 捕获判据：r < r₊ + 0.02。逃逸判据：r > max(8D, 20 rOut, 600)，并且光线向外运动。CPU 和 GPU 用的是同一份常量。

## 验证结果

`kerrReference.test.ts` 共 9 项，全部通过：

- r、f、l 的解析导数与中心差分之差 < 1e-7。
- 光线初始为零矢量（|H| < 1e-14），沿强弯曲光线 |H| 保持在 1e-9 以下。
- Schwarzschild 阴影角半径与 sin α = 3√3·√(1−2/D)/D 的相对误差 < 1e-6（D = 1000）。
- a = 0.9、侧视时，阴影左右边缘与 α = −λ(r_ph) 的误差 < 0.01 M，且顺行一侧在左边。这一项同时检查了自旋方向。
- 正视时盘面红移等于 1/(√(1−f_obs)·u^t)，误差 < 1e-8。
- Page–Thorne 通量在 ISCO 处为零，并已归一化；黑体颜色随温度从红经白到蓝。

GPU 与 float64 参考的逐像素比对（128×128，stepScale 0.04，SwiftShader）：

| 工况 | 分类一致 | 红移 max \|Δg\|/g | 红移 p99 |
| --- | --- | --- | --- |
| a 0.9 · i 75° | 100% | 1.0e-4 | 1.1e-6 |
| a 0 · i 60° | 100% | 2.9e-5 | 5.5e-7 |
| a 0.99 · i 85° | 99.976% | 3.4e-5 | 5.6e-6 |
| a −0.6 · i 45° | 100% | 3.1e-5 | 4.4e-7 |

不一致的 4 个像素都落在近极端自旋的临界曲线上。路线图里 A1 的验收标准是分类一致 ≥ 99%、红移误差 ≤ 1e-3，这一组结果已经满足。帧率那一项（RTX 4060 上 1080p ≥ 60 fps）还需要在你的电脑上实测。

## 运行

```powershell
npx vitest run app/lib/kerr-v4                    # 解析校验
npx tsx scripts/kerr-v4/validate.mts               # GPU 对 float64；默认调用真实 GPU，设 SOFTWARE=1 则复现上面的记录
node scripts/kerr-v4/build-demo.mjs               # 重新生成 public/kerr-v4-demo.html
```

## 接入现有场景

```tsx
import { KerrRendererV4 } from "./KerrRendererV4";
import { KERR_V4_CINEMATIC, KERR_V4_SCIENCE } from "../lib/kerr-v4/kerrShaderV4";

// 例如在 KerrBlackHole.tsx 里替换 <KerrStrongGravityRendererV299 …/> / <KerrRayTraceRendererV3 …/>
<KerrRendererV4
  spin={aOverM}
  center={[0, 0, 0]}
  sceneUnitsPerM={radiusScene / kerrOuterHorizonRadiusM(aOverM)}   // 场景里 1 M 对应的长度（该函数已在 KerrBlackHole.tsx 中导入）
  resolutionScale={0.5}
  settings={strongGravityRenderMode === "science" ? KERR_V4_SCIENCE : KERR_V4_CINEMATIC}
/>
```

组件把场景 +Y 当作自旋轴，只在相机或参数变化时才重新追踪。`output="linear-hdr"` 会输出线性 HDR，交给现有的后处理管线做 bloom 和色调映射。

## 仍属展示层的部分（Science 预设全部关闭）

- `diskDetail`：随开普勒流剪切的湍流纹理，以及外缘渐隐。
- `luminanceGamma < 1`：压缩亮度动态范围，颜色不变。
- bloom。
- 星空是程序生成的，不是星表。

## 帧率实测（2026-11-05，RTX 4060 Laptop，Chrome，ANGLE D3D11）

`PW_CHANNEL=chrome npx tsx scripts/kerr-v4/benchmark.mts`，演示页默认机位（a = 0.9，i = 83°，D = 110 M），每帧计时到 1 像素读回为止（Chrome 里 `gl.finish()` 不会阻塞），记录在 `validation/benchmark-2026-11-05.json`：

| 追踪分辨率 | Cinematic 中位数 | Science 中位数 |
| --- | --- | --- |
| 1920×1080 | 43 ms（23 fps） | 46 ms（22 fps） |
| 1280×720 | 20 ms（50 fps） | 21 ms（47 fps） |
| 960×540 | 11.6 ms（86 fps） | 12.6 ms（79 fps） |

原生 1080p 逐像素追踪达不到 A1 的 60 fps。`KerrRendererV4` 因此在视角变化时以 `resolutionScale`（默认 0.5）追踪并放大显示，视角静止 `settleMs`（250 ms）后再以 `stillResolutionScale`（默认 1）追踪一帧原生分辨率。动画盘面（`animateDisk`）始终用交互分辨率。

## 已接入主场景

`KerrBlackHole.tsx` 的 Cinematic 模式改用 `KerrRendererV4`（替换 V3 二维近似和 V299 cinematic 分支），自旋轴取场景 +Z，与测地线轨迹、教学粒子一致；Science 模式仍用 V299 及其科学载荷。黑洞按展示半径 `horizonScene` 缩放，1 M = horizonScene / r₊ 个场景单位，是展示比例，不是物理尺寸。V4 自己画阴影，所以 Cinematic 模式不再叠加代理视界球和能层网格。画质档位：mobile-safe 0.35、interactive 0.5、science-still 1。

同机位前后对照（sandbox 路由 → 导航器 → “Kerr 相对论工作室”，1280×720）：`docs/screenshots/a1-kerr-v4/before-kerr-studio.jpg`、`after-kerr-studio.jpg`；`intermediate-wrong-spin-axis.jpg` 是自旋轴尚取 +Y 时的错误画面（盘面和轨迹不在同一平面），留作记录。

## 真实 GPU 校验（2026-11-05）

`PW_CHANNEL=chrome npx tsx scripts/kerr-v4/validate.mts` 在 RTX 4060 Laptop（ANGLE D3D11）上运行，记录在 `validation/validation-128-step0.04-gpu.json`：分类一致 100% / 100% / 99.976% / 100%，红移最大相对误差 1.5e-4 / 1.7e-5 / 3.5e-5 / 1.1e-5，均满足 A1 的 ≥ 99%、≤ 1e-3。

## 入口

默认 Orbit Atlas 界面：右上“工具” → “Kerr 黑洞 · 光线追踪”（`docs/screenshots/a1-kerr-v4/atlas-default-entry.jpg`），Esc 退出。sandbox 路由的导航器入口“Kerr 相对论工作室”保留。

## 美术第二轮（A1，2026-11-12）

只改展示层，几何、红移、颜色和 uMode 1 诊断输出不变（`validate.mts` 真实 GPU：分类一致 100% / 100% / 99.976% / 100%，红移最大相对误差 1.5e-4 / 1.7e-5 / 3.5e-5 / 1.1e-5，与改动前相同；`kerrReference.test.ts` 9/9 通过）。

- 主场景机位：从自旋轴 80° 倾角、约 48 M 处观看，自旋轴朝上，盘面水平，顺行增亮侧在左。
- 盘面纹理（`diskPattern`）：在 (ln r, 角度) 空间生成的程序噪声，不是湍流模拟。包含拖尾螺旋走向的脊状丝、低频团块和暗环带。动画时两份图样交替重置并交叉淡化，避免差速转动把纹理卷成越来越细的同心环。
- 星空：星点按局部透镜雅可比映射回像素，用固定的 σ 0.6 px 高斯 PSF 绘制，乘以点源放大率（显示上限 40）。流量服从 N(>S) ∝ S^-1.25（300:1 范围），颜色取 3300–12000 K 黑体色度。银河带是噪声云加尘带，同样只是展示。
- 静帧时序超采样：视角静止后用 R2 序列抖动累积 8 帧（R3F 组件）或 16 帧（演示页），取运行均值。
- bloom 各级按 0.55^k 衰减，强度 0.22；合成时加 ±1 级三角抖动，减少暗部色带。
- Cinematic 曝光 0.5，亮度压缩 γ = 0.42。Science 预设不变。
- Cinematic 模式下，测地线引导轨迹不透明度降为 0.45 倍，作为标注而不盖住光追图像。

同机位前后对照：`docs/screenshots/a1-kerr-v4/round2/`（before-/after-atlas、-atlas-orbit、-demo，另有 after-demo-close）。重拍方法：`PW_CHANNEL=chrome npx tsx scripts/a1-kerr-art-shots.mts <标签>`（`BASE_URL` 指定开发服务器），以及 `PW_CHANNEL=chrome npx tsx scripts/kerr-v4/demo-shot.mts <标签>`（直接打开构建好的演示页，不需要服务器）。

## 真实星空（路线图 A9，2026-11-12）

通过 http 访问时（开发服务器或应用内），背景不再是程序星空，而是真实天空：

- 恒星：8,885 颗，即 V ≤ 6.5 的全部肉眼可见星，来自本地 HYG v4.1（`tools/asset-cache/hygdata_v41.csv`，Hipparcos + Yale BSC，J2000 位置，V 星等，B−V），由 `scripts/a9/build-sky-assets.mts --stars-only` 生成 `public/data/sky-bright-stars-v1.json`。离 Hipparcos 星 15″ 以内、没有 HIP 编号的 Gliese 伴星（35 颗，如五车二 B、北河二 B）已去掉，因为 Hipparcos 星等已包含它们的光。14 颗没有 B−V 的星按光谱型取典型 B−V（近似值）。名字取 HYG 的专名，缺名的再从 `brightStarCatalog` 按位置补。按立方体面切分为 6×256×256 个格子，每格存两颗星（`kerrSkyV4.ts`）；有 7 颗暗星因所在格子已满而被丢弃（A7 门限为星数的 0.5%）。绘制方法沿用程序星空：每颗星是点源，经局部透镜雅可比映射到像素，用 σ 0.6 px 的高斯 PSF 画出并乘以放大率。颜色取 T_eff 对应的黑体色，T_eff 由 B−V 按 Ballesteros 公式换算。
- 银河：NASA SVS Deep Star Maps 2020 的弥漫银河图，按透镜后的像素足迹做 textureGrad 采样，所以银河作为扩展源被透镜成像。
- 坐标系：`app/lib/skyFrame.ts` 只用真旋转矩阵（行列式 +1）。应用内把场景当作 J2000 黄道坐标系，与行星位置一致；独立演示页选用“银心在黑洞正后方、银道面沿吸积盘方向”的朝向，这是一个选定的视角，不对应某个真实位置。
- 以 file:// 打开演示页时无法加载资源，会回退到程序星空。

验证（A7 套件，`npm run validate:visual-physics`）：从 10⁵ M 处远离黑洞的方向看猎户座一带，20 颗星的 PSF 质心与 ICRS 投影位置最大偏差 0.31 px；镜像检查（天北朝上时参宿四在参宿五左侧、在参宿七上方）通过。

## 接下来

1. 星表补全：现有数据约覆盖肉眼可见恒星（V ≤ 6.5，约 9,000 颗）的 60%。Gaia 亮星表是筛选过的子集，不是完整样本。
2. 路线图 A2：厚盘、偏振（Walker–Penrose 上 GPU）、热斑。

## 只做一次色调映射（路线图 A8，2026-11-13）

在 Atlas 场景里，合成着色器的 ACES + sRGB 输出曾被场景 `OutputPass` 再映射一次（实测盘面亮 4.6 倍，顺行/逆行亮度比 1.35，应为 3.79）。现在 `KerrRendererV4` 挂载期间关闭宿主色调映射，合成着色器通过 `uDisplayLinear` 在画进渲染目标时只输出 ACES 后的线性值，sRGB 由宿主编码；演示页不设该 uniform，行为不变。场景内 bloom 权重为 0.06（演示页 0.22）。测量脚本：`scripts/a8-kerr-exposure.mts`；数据见 `docs/ROADMAP.md` 美 1 结果。

## 运动观测者：圆轨道（路线图 S7 第一步，2026-11-23）

`KerrCameraInput` 新增可选字段 `observer`，取值为 `"static"`（默认）或 `"circular"`。

- 4-速度：圆轨道观测者走赤道面上的圆测地线，u ∝ ∂_t + Ω ∂_φ，Ω = 1/(r^{3/2} + a)（Bardeen–Press–Teukolsky）。这与薄盘发射体用的是同一个 `emitterVelocity`。a ≥ 0 时轨道是顺行的，a < 0 时是逆行的。轨道要存在，必须在相应光子轨道以外；要稳定，必须在 ISCO 以外。相机还必须在能层外（赤道上 r > 2），因为天空颜色以同一位置的静止观测者为参照。
- 标架：仍然用 float64 度规 Gram–Schmidt，只是把 u 换掉。光线的初始动量照旧满足 k·u = 1，所以盘面红移 g = 1/(k·u_em) 不用修改。光行差完全来自标架。
- 瞄准：`circularOrbitCamera(spin, r, azimuth, fov, aspect)` 默认用 `"static-centre"` 方式瞄准。这时中心像素接收的光线，与同一位置静止相机中心像素接收的是同一条（k_orbit ∝ k_static）。也就是说，这只抵消了视线中心的光行差，画面其余部分仍是运动观测者看到的样子。传 `"coordinate"` 则朝坐标方向 −(x, y) 看，黑洞会向运动方向偏移约 asin v。
- 天空多普勒：D = ν_相机/ν_静止 = √(−g_tt)/k_t（`skyDoppler()`；着色器 `main()` 里有同样的式子）。静止相机的 u 没有空间分量，着色器据此取 D = 1，所以静止画面逐位不变。恒星是黑体，观测到的是温度为 D·T 的黑体（I_ν/ν³ 不变，这是精确的）。所以颜色取 D·T 的黑体色，可见光强度乘 Y(D·T)/Y(T)。光行差造成的立体角变化已经包含在透镜雅可比的放大率 mu 里。弥漫银河不是黑体，这里近似当作 4500 K 黑体来改色（近似：用一个有效温度代表积分星光）。
- 未计入：相机自身所在位置的引力蓝移（相对无穷远 1/√(1−2/r)，r = 30 时约 3.5%）。天空颜色一直以静止观测者为参照，这一点与改动前相同。

校验（`kerrReference.test.ts` 新增 5 项，全部 17 项通过）：

- 4 组 (a, r) = (0, 10)、(0.9, 30)、(0.9, 2.5)、(−0.6, 12) 下：u·u = −1；u^t 等于 BPT 闭式解；u^x/u^t = −Ω y，u^y/u^t = Ω x；u_t = −E。误差都 < 1e-10。标架正交归一，误差 < 1e-12；初始光线为零矢量，|H| < 1e-13。
- 静止相机：显式传 `"static"` 与不传，标架完全相同；三个方向上 D 与 1 之差 < 1e-14。
- D 的取值范围是 √((1−v)/(1+v)) 到 √((1+v)/(1−v))，其中 γ = E/√(1−2/r) 是相对静止观测者的洛伦兹因子。沿运动方向和逆运动方向，D 与闭式值之差 < 1e-10；a = 0 时 v 等于 √(1/(r−2))。
- 瞄准：中心光线与静止相机的中心光线成比例，误差 < 1e-12；a = 0 时比例系数等于 1/γ。
- 远场光行差：r = 10⁴、a = 0 时，垂直于运动方向的光线经完整追踪后，逃逸方向比静止相机偏转 asin v，误差 < 1e-6 rad。

GPU：`validate.mts` 的 6 个工况，数值与改动前完全一致（只有耗时不同）。演示页 Science 模式默认视角，改动前后截图逐字节相同；Cinematic 模式的差异（≤ 1/255，36 个字节）小于同一版本两次运行之间的差异（57 个字节）。

演示页：在“Black hole and observer”下新增 Static / Orbiting 切换和视场滑块。Orbiting 模式下轨道半径至少 30 M，以免相机落在 rOut = 28 的盘内。读数里显示相对静止观测者的速度 v 和 D 的范围。

同位置对比（左为静止，右为圆轨道；a 0.9，倾角 90°，视场 60°，Cinematic，真实星空）。滑块是整数，静止相机按欧氏距离 30 放置，轨道相机按 BL r = 30 放置，两者位置相差 0.013 M：

- `docs/screenshots/s7-kerr-observer/r30-static-left-orbiting-right.jpg`：v = 0.188 c，D 在 0.83–1.21 之间。画面右侧是运动方向，天空变亮变蓝，左侧变暗变红。最外侧 15% 宽的条带内，天空平均 RGB 从左 2.39/1.69/1.31、右 2.55/2.01/1.76，变为左 1.72/1.15/0.83、右 4.09/3.47/3.30。
- `docs/screenshots/s7-kerr-observer/r60-static-left-orbiting-right.jpg`：r = 60，v ≈ 0.13 c。

应用接入（2026-11-23）：`KerrRendererV4` 新增 `observer` 属性，默认 `"static"`，此时行为与原来完全相同。界面入口是 Kerr Relativity Studio 面板的 Observer 组（At rest / Orbiting），只在 Cinematic 模式下出现。应用里的相机是自由的 OrbitControls 位姿，切到 Orbiting 时：

- `equatorialPose` 把整个位姿绕过黑洞的 φ̂ 轴做刚体旋转，转到赤道面上，方位角、距离和相对黑洞的视角都保持不变；
- BL 半径再抬到不小于盘外缘 + 2（rOut 28 → 30 M），避免相机落进盘里；
- 最后用 `aimLikeStatic` 让画面中心仍对准黑洞。

相机正好在零厚度薄盘的平面内，所以盘的直接像退化成一条线，看不见，画面里只剩上下两支透镜像组成的环。这是几何结果，不是渲染错误。对比图：`docs/screenshots/s7-kerr-observer/app-static-left-orbiting-right.jpg`，左边是应用默认位姿（约 48 M，高于盘面约 10°）静止，右边是同一位姿转到赤道后的圆轨道观测者。

## 运动观测者：自由下落（路线图 S7 第二步，2026-11-24）

`observer: "infall"`：观测者从无穷远处静止开始自由下落，E = 1，L = 0，Q = 0（“雨滴”观测者），BL θ 保持不变。

- 4-速度是闭式解，不需要数值积分。BL 坐标下 Σ ṙ = −√(2r(r²+a²))，Σ φ̇ = 2ar/Δ，Σ ṫ = (r²+a²)²/Δ − a² sin²θ。换到 KS 坐标后 1/Δ 项相消，结果在视界上也正则（s = √(r²+a²)，b = √(2r)）：Σ u^t = s(s²+sb+b²)/(s+b) − a² sin²θ，Σ u^r = −bs，Σ u^φ = −ab/(s+b)，再由 x + iy = (r + ia) sin θ e^{iφ}、z = r cos θ 换成笛卡尔分量（`infallVelocity()`）。
- 它在能层内也存在。相机只要求 r > r₊；应用和演示页把它限制在 r ≥ r₊ + 0.1 M，因为光线在 r₊ + 0.02 M 处判为被捕获。`clampKsRadius()` 沿相机到原点的射线把位置移到给定的 BL r（闭式解）。
- 天空多普勒的参照改为无穷远：D = 1/k_t（`skyRef` = 1，着色器 uniform `uSkyToInfinity`）。能层内没有静止观测者，所以不能再以它为参照；下落过程中的引力蓝移也就包含在内。静止和圆轨道观测者仍是 D = √(−g_tt)/k_t，静止画面不变。
- 盘面红移照旧是 g = 1/(k·u_em)（初始光线满足 k·u = 1），所以盘的颜色同样是下落观测者看到的。
- 瞄准：与静止相机用同一个坐标方向，所以两者的差别就是观测者的运动（光行差和多普勒）。

校验（`kerrReference.test.ts` 新增 5 项，全部 23 项通过）：

- a ∈ {0, 0.5, 0.9, −0.7}，r 从 30 到 1.55，θ ∈ {0.3, 1.0, π/2}：u·u = −1，u_t = −1，L = u_φ = 0，p_θ = 0，误差都 < 1e-12；标架正交归一，误差 < 1e-11。能层内（a = 0.9，赤道 r = 1.6），静止相机报错，下落相机正常。
- 测地线：a = 0.9，θ = 60°，用 `photonRhs`（Hamiltonian H = ½ g^{μν}p_μp_ν，对类时测地线同样成立）以 RK4 从 r = 30 积分到能层内 r = 1.535。L、Carter 常数 K = Q + (L − aE)² 的相对漂移和 H + ½ 的最大值分别为 7e-15、1.8e-14、1.4e-14（路线图要求 < 1e-10；E 由 k_t 固定，严格守恒）。积分得到的动量与闭式 u 之差 4.9e-14，θ 漂移 1.8e-14。固有时与 τ = ∫ Σ/√(2r(r²+a²)) dr 的相对差为 4e-15。
- Schwarzschild 阴影边缘：静止相机的闭式解为 sin α = (3√3/r)√(1−2/r)；下落相机相对静止者以 v = √(2/r) 向内运动，按光行差 cos α′ = (cos α + v)/(1 + v cos α) 换算。用 CPU 参考追踪器二分求出的边缘与闭式解之差 < 3e-8 rad：r = 6 时静止 45.000°、下落 24.203°；r = 4 时 66.716°、30.506°。
- Schwarzschild 正上方来的星光：ν/ν∞ = 1/(1 + √(2/r))，r 从 10⁶ 到 2.2，误差 < 1e-12。
- `clampKsRadius` 落到给定的 r 上，误差 < 1e-12，方向不变。

GPU：`validate.mts` 的 6 个工况（都是静止相机），数值与改动前完全一致。

演示页：Observer 组新增 Falling。该模式下距离滑块下限为 2（静止和圆轨道仍为 18），读数显示 BL r 和相对静止观测者的速度 v = √(1 + g_tt)；进入能层后显示“no static observer”。

同位置、同坐标朝向的对比（a 0.9，倾角 83°，Cinematic，真实星空，演示页画布 1104×900）：

- `docs/screenshots/s7-kerr-observer/r20-static-left-falling-right.jpg`：r = 20，视场 40°，v = 0.316 c。下落相机看到的阴影更小，盘更亮更白，原本被盘挡住的上方星空露了出来（前向视场被光行差压缩）。
- `docs/screenshots/s7-kerr-observer/r6-static-left-falling-right.jpg`：r = 6，视场 70°，v = 0.580 c。静止相机的视场几乎被阴影占满；下落相机仍能看到完整的阴影和盘。（为了这张对比，截图脚本临时把静止相机的滑块下限放到了 2。）
- `docs/screenshots/s7-kerr-observer/r1.8-ergosphere-falling.jpg`：只有下落相机，r = 1.79，位于能层内（该纬度的能层边界约 1.99），视场 90°。
- `docs/screenshots/s7-kerr-observer/app-static-left-falling-right.jpg`：应用 Kerr Relativity Studio 的默认位姿，左边 At rest，右边 Falling。

本步的闭式解只覆盖 E = 1、L = 0、Q = 0 这一族；一般轨道见下一节。

## 运动观测者：一般测地线与陀螺标架（路线图 S7 第三步，2026-11-24）

`observer: "geodesic"`：相机沿任意类时测地线（E、L、Carter Q 任取）运动。4-速度由调用方通过 `KerrCameraInput.velocity` 传入，通常来自 `kerrGeodesicObserver.ts`。

- 初始状态：在 BL 坐标下用 Carter 第一积分求 (ṙ, θ̇, φ̇, ṫ)。P = E(r²+a²) − aL，R = P² − Δ(r² + (L−aE)² + Q)，Θ = Q − cos²θ(a²(1−E²) + L²/sin²θ)。然后换到 KS：dt_KS = dt_BL + 2r/Δ dr，dφ_KS = dφ_BL + a/Δ dr；再对 x + iy = (r + ia) sin θ e^{iφ}、z = r cos θ 求导得到笛卡尔分量（`geodesicStartVelocity()`）。R < 0 或 Θ < 0 时，这组常数的轨道不经过该点，直接报错。
- 世界线：用 `photonRhs` 的 Hamilton 方程（H = ½ g^{μν}p_μp_ν = −½），以固有时 τ 为参数做经典 RK4，步长 h = 0.001·r，p_t = −E 固定，坐标时 t 随 u^t 一起积分。停止条件：BL r < r₊ + 0.1（默认），r > rMax，τ ≥ τmax，或步数 > 2×10⁵（束缚轨道永远到不了前两个条件）。
- 标架：三条空间腿在同一个 RK4 步里平行移动，de^μ/dτ = −Γ^μ_{αβ} u^α e^β。g = η + f L⊗L，所以 Γ 的缩并全部用 `ksGeometry` 的解析导数 ∂f、∂l 计算，没有数值差分。过程中不做重新正交化，所以正交性的漂移直接反映积分误差。
- 相机：带 `tetrad`（陀螺模式）时直接用移动后的三条腿，画面只随测地进动和参考系拖曳转动；不带 `tetrad`（朝向黑洞模式）时，与其他观测者一样用 forward/up 对 u 做度规 Gram–Schmidt。天空多普勒同 infall，以无穷远为参照（`skyRef` = 1，`uSkyToInfinity` = 1）。
- `observerAt(w, τ)`：取 τ 之前最近的存储步，再用一个 RK4 步推到 τ。

校验（`kerrGeodesicObserver.test.ts`，9 项全部通过；`kerrReference.test.ts` 仍 23/23，kerr-v4 共 35/35）：

- E = 1、L = Q = 0 的初始速度与闭式 `infallVelocity` 相同，a ∈ {0, 0.6, 0.94, −0.8}、三个位置，相对差 < 1e-12。
- 解析 Christoffel 缩并 Γ(u, u) 与 Hamilton 方程的 −du/dτ（中心差分，h = 1e-4）一致，差 < 1e-8。
- 一般轨道（a = 0.9，E = 0.97，L = 2，Q = 3，从 r = 20、θ = 60° 一直落到 r₊ + 0.1，8985 步，τ = 74.2 M）：L、Carter K 的漂移和 |H + ½| 最大 9.0e-12；标架正交归一和与 u 正交的误差最大 1.3e-11（路线图要求 < 1e-10）。
- 积分的 E = 1、L = Q = 0 世界线（a = 0.94，r = 25 → r₊ + 0.1）一直落在闭式速度场上，相对差 < 1e-9。
- Schwarzschild 径向下落：陀螺标架始终与随动的径向/极向/方位方向对齐，误差 < 1e-10（对称性要求）。
- 独立参照，Schwarzschild 圆轨道的测地进动（de Sitter 进动）：相对随动径向方向，陀螺每转过轨道角 φ 就反向转过 √(1 − 3/r)·φ，所以每圈领先 2π(1 − √(1 − 3/r))。积分一整圈（固有时周期 T = 2πr^{3/2}√(1 − 3/r)）：

  | r | 步数 | 每圈进动（积分） | 闭式解 | 误差 | 全程 max \|ψ + √(1−3/r)·φ\| |
  |---|---|---|---|---|---|
  | 8 | 14 050 | 1.315891174281 | 1.315891174282 | 9.0e-13 | 9.9e-13 |
  | 10 | 16 624 | 1.026295321356 | 1.026295321356 | 6.9e-14 | 4.4e-13 |
  | 30 | 32 649 | 0.322432377307 | 0.322432347702 | 3.0e-8 | 6.4e-9 |

  r = 30 的误差来自轨道相位：32 649 步后半径相对漂移 4e-8，终点的 φ 与 2π 有同量级的偏差。

GPU：着色器只改了注释；`uSkyToInfinity` 对 "geodesic" 也置 1。

- `validate.mts` 的 6 个工况（静止相机）：数值与改动前完全一致（只有耗时不同）。
- 与闭式下落相机逐像素对照（演示页，a 0.9，倾角 83°，距离 20，视场 40°，画布 1104×900）：Falling 相机与 Geodesic / Rain / τ = 0 / Toward hole 相机，Science 模式 2 980 800 字节全部相同；Cinematic 模式有 214 字节相差 ≤ 2。Cinematic 管线自身就不逐位可重复：同一个 Falling 相机渲染两次，也有 338 字节相差 ≤ 2。

演示页：Observer 组新增 Geodesic。起点就是 Falling 相机在当前位姿（距离、倾角、方位）下的位置，初始向内运动，初始标架与 Falling 相机相同。可选四条轨道：Rain（E 1, L 0, Q 0，即积分版的 Falling）、With angular momentum（E 1, L 2, Q 3）、Over the pole（E 1, L 0, Q 10）、Near-critical（E 1, L 3.4, Q 1；a ≤ 0 时落入，顺行自旋时折返，世界线在爬回 1.2 倍起始半径处结束）。前三条对 a ∈ [−0.99, 0.99] 都会落入视界（R(r) > 0 一直到 r₊ + 0.1）。Proper time 滑块沿世界线移动（千分比），Gyroscope / Toward hole 切换相机朝向；读数给出 τ、BL r 和相对静止观测者的速度 v = √(1 + g_tt/E²)。轨道不经过当前点时（Θ < 0，倾角离赤道太远）读数给出提示，不渲染。

截图（a 0.9，倾角 83°，起点距离 30，视场 70°，Cinematic，真实星空，画布 1104×900；左右两半各一张）：

- `docs/screenshots/s7-kerr-observer/r20-falling-left-geodesic-rain-right.jpg`：上面的逐像素对照，左 Falling，右 Geodesic Rain。
- `docs/screenshots/s7-kerr-observer/geodesic-L2Q3-tau{0,600,900,985}-gyroscope-left-hole-right.jpg`：E 1、L 2、Q 3 的轨道（总固有时 89.8 M），左陀螺标架，右朝向黑洞。τ = 0 时两者相同；τ = 53.9 M（r = 15.1，v = 0.364 c）、80.8 M（r = 5.2，v = 0.618 c）、88.4 M（r = 2.08，v = 0.977 c）时，陀螺标架不再对准黑洞，黑洞在画面里移开；朝向黑洞的相机按坐标方向瞄准，所以光行差把阴影推离画面中心。
- `docs/screenshots/s7-kerr-observer/geodesic-polar-tau0-left-tau700-right.jpg`：E 1、L 0、Q 10 的过极轨道，陀螺标架，左 τ = 0（r = 30），右 τ = 64.4 M（r = 12.4，v = 0.402 c），已转到盘面上方。

### 应用入口（2026-11-25）

Kerr Relativity Studio 的 Observer 组新增 Geodesic（只在 Cinematic 下出现），下面有三个控件：轨道（与演示页同样的四条，预设在 `kerrGeodesicView.ts`，演示页也从那里取）、“Along the fall”滑块（世界线固有时的千分比）、Gyroscope / Toward hole。面板底部的读数给出 τ、总固有时、BL r 和终点类型；读数由渲染器通过 `kerrGeodesicView.ts` 里的小 store 发给面板。

`KerrRendererV4.tsx` 的 `geodesicInput()`：

- 起点是 Falling 相机在当前 three.js 位姿下的位置（同样夹到 r₊ + 0.1 以外），初始向内运动。
- 每个起点（位姿位置、自旋、轨道）只积分一次并缓存，积分时用参考标架（朝向黑洞，+z 为上）。相机自己的初始三条腿是参考腿的一个固定转动 R_ji = g(e_j, c_i)。平行移动是线性的，并且保持 g，所以 τ 处的相机腿等于把 R 作用到移动后的参考腿上。只转动相机不重新积分。
- 积分按起点距离需要 0.1–0.7 s（Node 实测：r = 30 起点约 0.1–0.26 s，r = 300 起点约 0.33–0.72 s，5 千到 5 万步）。它在 Worker 里做（`kerrGeodesicObserver.worker.ts`，第一次用到 Geodesic 时创建）：
  - 世界线打包成一个 Float64Array 传回（`packWorldline`，每个样本 24 个数），传的是 buffer 本身，不复制。`observerAtPacked` 与 `observerAt` 给出逐位相同的结果（测试里核对）。
  - 同一时间只有一个任务在算；拖动相机时更新的起点只替换等待中的那一个任务，不排队。
  - τ = 0 时也会提前请求，所以动滑块时世界线通常已经算好。
  - 在世界线到达之前，画面显示起点（τ = 0）的视图，它只需要起点速度。
  - 没有 Worker 或 Worker 加载失败时，退回主线程积分。
- 轨道不经过当前纬度（Θ < 0）时，读数给出提示，画面退回闭式 Falling 相机。

验证（开发服务器，1440×900，GPU Chrome，应用默认位姿，起点 r = 47.9，a 0.9）：

- Falling 与 Geodesic / Rain / τ = 0 / Gyroscope：整屏截图的平均逐字节差 0.006（8 位），即只有 Cinematic 管线自身的噪声。
- E 1、L 2、Q 3：总固有时 172.2 M；τ = 600‰ 时 r = 24.8，900‰ 时 r = 8.7，985‰ 时 r = 2.6。Near-critical：429.8 M 后折返向外（顺行自旋）。
- 页面无报错；控制台只有已知的内容包 404（见 E1 报告）和开发服务器的 WebSocket 426。

截图（左右两半各一张整屏截图，同一位姿）：

- `docs/screenshots/s7-kerr-observer/app-falling-left-geodesic-rain-right.jpg`
- `docs/screenshots/s7-kerr-observer/app-geodesic-L2Q3-tau0-left-tau600-right.jpg`：起点和 τ = 103 M（r = 24.8），陀螺标架。
- `docs/screenshots/s7-kerr-observer/app-geodesic-L2Q3-tau900-gyroscope-left-hole-right.jpg`：τ = 155 M（r = 8.7）。陀螺标架不跟随黑洞，黑洞移到左上；朝向黑洞的相机按坐标方向瞄准，光行差和光线弯曲把阴影推到右下。
- `docs/screenshots/s7-kerr-observer/app-geodesic-L2Q3-tau985-left-whirl-tau500-right.jpg`：左 τ = 169.6 M（r = 2.6，陀螺标架背对黑洞，看到的是星空和盘边），右 Near-critical τ = 215 M（r = 11.5），贴近盘面。

主线程停顿（2026-11-26，同一开发服务器和位姿，Geodesic，τ = 600‰，依次切换 4 条轨道，PerformanceObserver 记录 ≥ 50 ms 的长任务）：

| 轨道 | 改前：最长长任务 | 改后：长任务 | 改后：世界线到达 |
|---|---|---|---|
| Over the pole | 89 ms | 无 | 166 ms |
| Near-critical | 186 ms | 无 | 280 ms |
| Rain | 76 ms | 无 | 144 ms |
| With angular momentum | 104 ms | 无 | 152 ms |

改前改后读数（τ、总固有时、r）完全相同。演示页仍在主线程积分（单文件页面，没有 Worker）。

还没做：Kerr 下的进动闭式对照（目前只有 Schwarzschild 圆轨道）。
