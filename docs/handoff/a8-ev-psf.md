# A8 余项：Kerr 并入 EV 管线；bloom 换成衍射 PSF（2026-11-20）

路线图 A8 余项（`claude-next-plan.md`）。分两个提交：

1. f86b6a08：Kerr 工作台走场景的 EV 曝光管线。
2. 本提交：UnrealBloom 换成相机衍射 PSF（Airy 近似）。

## 第一部分：Kerr 并入同一条 EV 管线

- `KerrRendererV4` 默认 `output="linear-hdr"`。追踪结果乘 `KERR_SCENE_RADIANCE_SCALE` 换算成场景亮度单位（3.74e4 cd/m²），交给 `ThreeJsPostPipeline`：EV 曝光 → 衍射 PSF → OutputPass（three ACES + sRGB）。Kerr 着色器本身没有改动。
- 换算：6500 K 黑体 L_v = 3.07e9 cd/m²，所以 1 个追踪单位 = 8.23e4 场景单位；再乘 ND 5.1 滤光片（和太阳近景的 `SUN_SOLAR_FILTER` 同一种做法）。物理量、近似和亮度对照表写在 A7 文档 `app/lib/visual-physics/README.md` 的“同一 EV 下 Kerr 与太阳系天体的亮度关系”一节。
- 实测（`scripts/a8-kerr-exposure.mts`，RTX 4060，EV100 15.25，盘面 22,268 块）：

| | 截图 / 预期亮度（中位数） | 顺行 / 逆行亮度比（预期 4.30） | ≥ 200 的像素（预期 2.3%） |
| --- | --- | --- | --- |
| 美 1 定稿（Kerr 自带 ACES + bloom） | 1.17 | 3.50（对当时预期 3.79） | — |
| 第一部分（UnrealBloom） | 1.0010 | 4.32 | 2.4% |
| 第二部分（衍射 PSF） | 0.9989 | 4.34 | 2.3% |

## 第二部分：衍射 PSF 代替 bloom

代码：`app/effects/diffractionPsf.ts`（模型和拟合）、`app/effects/diffractionPsfPass.ts`（GPU 通道）、`ThreeJsPostPipeline.tsx`（替换 UnrealBloomPass，删掉按场景切换的 bloom 强度表）、`autoExposurePass.ts`（新增 `capHeadroomEv`）。

### 模型

- 相机：圆形无像差光圈 f/8，像元 4 µm（一个设备像素）。单色 PSF 是 Airy 斑 I(r) = π/(4F²)·[2J1(x)/x]²，x = πr/F，F = λN/p。绿通道 F = 1.10 px，第一暗环在 1.34 px；半径 r 以外的能量趋近 2F/(π²r)，翼部按 r⁻³ 衰减。
- 每个通道在一个波段内取 7 个等距波长平均（R 580–680 nm，G 500–600 nm，B 420–510 nm）。这是用矩形波段近似传感器的光谱响应，外圈的环因此被抹平。目标 PSF 在像素面积内积分（每像素 6×6 个点）。
- GPU 上的近似：out = w_id·原图 + Σ_k w_k·(原图 ⊗ 高斯 σ_k)，每个通道一组非负权重，Σw = 1（能量守恒）。共 8 个高斯：全分辨率 σ 0.8 px，以及 7 级 mip 的 2.1、4.3、8.5、17、34、68、137 px。各级先做 2×2 盒式降采样，再做 σ' = 0.85 级像素的可分离高斯，最后用三次 B 样条升采样。等效方差 σ_k² = 4^k(σ'² + 5/12) − 1/12。权重用 NNLS 拟合，目标是让各环的相对能量误差最小。环的划分：中心像素，1–24 px 的整数半径壳，然后对数环一直到 2.5σ_max（约 340 px）。
- 没有阈值：所有像素都按同一个 PSF 扩散，只有远高于显示白的光源（太阳、长曝光下的亮星）才看得出光晕。光晕形状来自 PSF，不再有每个场景各自的 strength/radius/threshold。

### 与解析 Airy 的误差

两种来源：CPU 拟合（`diffractionPsf.test.ts`）和 GPU 实测（`scripts/a8-psf-measure.mts`）。GPU 实测是把单个点光源送进真实的 `DiffractionPsfPass`（1024² 浮点目标），读回后按同样的环统计。两个光源位置分别对应 mip 块的偶数和奇数相位。

| | R（F = 1.26 px） | G（F = 1.10 px） | B（F = 0.93 px） |
| --- | --- | --- | --- |
| 包围能量最大偏差，拟合 | 2.5% | 2.3% | 3.2% |
| 包围能量最大偏差，GPU | 2.5% | 2.3% | 3.2% |
| 总能量，GPU | 0.9996 | 0.9997 | 0.9997 |
| 环能量误差，r ≤ 3.5 px（第一暗环 / 亮环） | −7% … +17% | −17% … +15% | −14% … +18% |
| 环能量误差，4–150 px，GPU | −6% … +9% | −5% … +9% | −6% … +9% |
| 环能量误差，150–340 px，GPU | +12% … +18% | +12% … +19% | +12% … +19% |
| 340 px 以外 | 截断（能量约 0.06%） | | |

高斯求和没有暗环，所以 r ≤ 3.5 px 内的环结构只保留了局部平均，这是近似里误差最大的部分。两个光源位置的 GPU 结果彼此相差不超过 6 个百分点（mip 网格造成的位置依赖）。

### 输入截断（近似，不是光学）

物理上 PSF 作用在传感器饱和之前，光晕应该随光源的全部通量增长。但轨道图集把天体放大绘制，俯视图里的太阳约是真实角径的 30 倍，表面辐亮度却是物理值，通量因此多算了约 1000 倍。第一次直接按物理通量扩散，太阳周围出现了约 300 px 的饱和方块（双线性升采样留下的方形等值线，后来改成 B 样条升采样）。所以曝光通道把 PSF 的输入截在显示白以上 4 EV（`PSF_HEADROOM_EV`，以前截在显示白）。代价是：比显示白高出 4 EV 以上的光源（白天 EV 下真实大小的太阳），光晕比纯衍射给出的弱。

## 截图（同一相机、同一脚本 `scripts/a8-ev-psf-shots.mts`，1440×900）

`docs/handoff/screenshots/a8-ev-psf/`，左边是改前，右边是改后：

- `solar-before-after.jpg`：默认俯视图，场景默认 EV。改前太阳是一个白点，外面一圈橙色光晕（来自显示光晕贴图和 bloom）。改后是暖白色、圆形、往外渐弱的 PSF 光晕，半径约 60 px，其余画面不变。
- `kerr-before-after.jpg`：Kerr 工作台。两张几乎一样：盘面曝光按设计与改前一致（ND 5.1 就是按这个选的），PSF 光晕在盘面亮区周围很弱。
- `star-before-after.jpg`：同一俯视图，手动 EV100 −8，物理星空可见。亮星仍是点，周围多了很淡的光晕，红通道的光晕略宽（F 更大）。轨道线是显示用叠加层，不是物理亮度，在 EV −8 下被放大了 2^23 倍：改前已经过曝成纯白细线，改后被 PSF 扩散成很宽的发光带。这是叠加层参与曝光的老问题，PSF 让它更明显了（见“没做的”）。
- `crops-2x-sun-star.jpg`：放大 2 倍的局部，依次是太阳改前、改后，星场改前、改后。

## 验收

- `npx vitest run app/lib/kerr-v4`：2 个文件 15 个测试通过；`PW_CHANNEL=msedge npx tsx scripts/kerr-v4/validate.mts`：厚盘数字不变（生成的 JSON 已用 `git checkout` 还原）。
- 定向回归：57 个文件 431 个测试通过（与基线相同）；`app/effects` 和 `app/lib/exposure.test.ts` 10 个测试通过（其中 3 个是新增的 `diffractionPsf.test.ts`）。
- `npx tsc --noEmit -p .`：`app/` 下仍是 29 个错误。

## 没做的

- 俯视图太阳的“显示光晕”贴图（`SunBody.tsx`，≥ 140 CSS px 的径向衰减）还在，和 PSF 光晕叠在一起。要不要删，取决于俯视图里放大的太阳要不要换成通量守恒的亮度。
- 轨道线、标签等显示叠加层仍然参与 EV 曝光和 PSF。极端手动 EV 下它们会过曝并发光。正确的做法是在曝光和 PSF 之后再合成这些叠加层。
- 光圈是圆形无遮挡的：没有星芒（光圈叶片、副镜支架）、没有散射杂光、没有色差。
- PSF 以设备像素为单位，所以在 HiDPI（DPR 2）屏上，光晕在屏幕上看起来只有一半大。
- pmndrs 后处理路径（`postStackMode`、`useOptionalBloomSceneActions`）没有改。
- Kerr 天空仍是显示值，不是物理亮度（见 A7 文档）。
