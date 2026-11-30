# 视觉物理回归测试（路线图 A7）

在真实 GPU 上逐个渲染生产着色器，读回线性 HDR 像素，与解析值比较。截图只给人看，这里的数字给程序判定。

```powershell
npm run validate:visual-physics                       # 真实 GPU（PW_CHANNEL=chrome 使用本机 Chrome）
$env:SOFTWARE=1; npm run validate:visual-physics      # SwiftShader，没有 GPU 的机器也能跑
```

结果写入 `validation/visual-physics-{gpu,software}.json`。任何一项失败、或页面有报错时，退出码为 1。

| 检查 | 被测代码 | 解析值 | 容差 |
| --- | --- | --- | --- |
| `sun-centre-*` | `sunPhotosphereMaterial.ts` | 5772 K 黑体色 × 显示辐亮度 | 1% |
| `sun-limb-mu*-*` | 同上（关闭米粒组织） | 每通道 1 − u1(1−μ) − u2(1−μ)²，μ = 0.9/0.7/0.5/0.3 | 3% |
| `ring-*-transmission-*` | `saturnRingMaterial.ts`（关闭细结构） | e^(−τ/μ)，μ = 0.5，在 C、B、Cassini 缝、A 四个区 | 3%，下限 0.004 |
| `ring-*-radiance-*` | 同上 | 反照率 × I/F（`saturnRingOptics.ts`，受光面和背光面）× E/π | 3%，下限 0.003 |
| `ring-planet-shadow-edge` | 同上 | 光线与球求交给出的影子边缘半径 | 0.015 R_S |
| `planet-terminator-phase*` | three.js 标准材质 + 场景日光 | 中心行上 x = −cos(相位角) | 0.01 R |
| `planet-lambert-subsolar`、`planet-sunlight-no-falloff` | 日光约定（`SUN_DISPLAY_IRRADIANCE`，decay 0） | A·E/π；光源距离 100 与 10⁴ 时亮度相同 | 2%、0.5% |
| `kerr-schwarzschild-shadow-radius` | `kerr-v4` 着色器（诊断模式） | sin α = 3√3·√(1−2/D)/D，D = 50 M，由捕获像素面积换算 | 0.5% |
| `kerr-a0.9-edge-*` | 同上，赤道面侧视，D = 2000 M | −λ(r_ph)，顺行与逆行两侧 | 0.03 M（约 1.3 px） |
| `kerr-a0.9-undecided-pixels` | 同上 | 两侧边缘用尽步数预算的像素 | ≤ 8 |
| `sky-star-position-*`（20 项） | `kerrShaderV4.ts` 星表天空 + `skyFrame.ts` | 从 10⁵ M 处向猎户座方向看，PSF 质心与 ICRS 投影位置的偏差 | 1 px |
| `sky-mirror-east-left`、`sky-mirror-north-up` | 同上 | 天北朝上时参宿四在参宿五左侧、在参宿七上方 | 必须成立 |
| `sky-cell-collisions` | `kerrSkyV4.ts` | 因所在格子已满而丢弃的星数 | ≤ 0.5% |

2026-11-12 实测：RTX 4060 Laptop（ANGLE D3D11）和 SwiftShader 均为 65/65 通过（A9 加入星空检查之前为 42/42）。变异检查：把环的不透明度改成 1 − e^(−τ)（去掉 1/μ），8 项透过率检查失败，退出码为 1。

说明：

- 这些检查验证的是“画面确实按所写的方程渲染”，而不是方程本身的天体物理准确度。临边昏暗系数、环的颜色标定等仍是代码注释中标注的近似值。
- Kerr 边缘附近的光线贴近光子轨道绕行，会用尽步数预算（status 4，画面上按阴影绘制）。因此边缘取“最后一个逃逸像素”和“第一个被捕获像素”之间那段带的中点，带宽单独作为一项检查。默认的 Cinematic 设置（stepScale 0.04、1500 步）下，这段带约 7 px。

## 同一 EV 下 Kerr 与太阳系天体的亮度关系（A8 余项，2026-11-20）

Kerr 工作台不再自己做 ACES：`KerrRendererV4` 默认 `output="linear-hdr"`，把追踪结果换算成场景亮度单位后交给场景后处理管线（EV 曝光 → 衍射 PSF → OutputPass 的 ACES 和 sRGB），和太阳、行星走同一条路。换算在 `app/lib/kerr-v4/kerrSceneRadiance.ts`。

用到的物理量：

- 场景亮度单位：1 = E_v / E = 1.27e5 lx / 3.4 ≈ 3.74e4 cd/m²（`app/lib/exposure.ts`）。
- 盘面：追踪器输出 = 色度(T_obs) × (Y(T_obs)/Y(6500 K))^γ，T_obs = g·T_disk，色度归一到 CIE Y = 1。乘以 6500 K 黑体的绝对亮度 L_v(6500 K) = 683 lm/W · ∫ȳ B_λ dλ = 3.07e9 cd/m²，再除以场景单位，得到场景辐亮度：系数 8.23e4。ȳ 用着色器颜色表同一个双瓣拟合（Wyman 等 2013），360–830 nm 每 1 nm 求和。
- 自检：5772 K 黑体 L_v = 1.84e9 cd/m²，场景太阳日面平均亮度 E_v/Ω☉ = 1.87e9 cd/m²，两套定标相差 1.4%（`kerrSceneRadiance.test.ts`，容差 3%）。

不加滤光片、同一 EV 时（γ = 1，即 Science 预设，物理亮度）：

| 盘面观测温度 T_obs | L_v（cd/m²） | ÷ 日面中心（2.34e9） | ÷ ρ = 0.8 白云（3.23e4） |
| --- | --- | --- | --- |
| 3000 K | 3.03e7 | 0.013 | 9.4e2 |
| 4000 K | 2.53e8 | 0.108 | 7.8e3 |
| 5772 K | 1.84e9 | 0.79 | 5.7e4 |
| 7000 K | 4.11e9 | 1.76 | 1.3e5 |
| 10000 K | 1.33e10 | 5.7 | 4.1e5 |

近似与显示变换：

- Cinematic 预设 γ = 0.42：亮度以 6500 K 为锚点压缩，只有 T_obs = 6500 K 时是物理值；例如 4000 K 显示为 1.08e9 cd/m²（物理 2.53e8），10000 K 为 5.68e9（物理 1.33e10）。这是着色器里已标明的显示变换，这一轮没有改。
- 很红或很蓝的黑体，sRGB 负分量被截为 0，色度的 Y 略偏离 1。
- 滤光片：Kerr 工作台透过 ND 5.1（透过率 10^−5.1）观看，和太阳近景透过 ND ≈ 4.8 的 `SUN_SOLAR_FILTER` 是同一种做法。ND 5.1 的选法：场景默认 EV 15 下盘面显示与改前（Kerr 自己的 Narkowicz ACES、exposure 0.5）相同，0.6015 = 0.9499 × 8.23e4 × 10^−ND → ND 5.114；`kerrSceneRadiance.test.ts` 检查两条曲线在 2^−6…2^3 上差 < 0.02。所以：同一 EV、各自滤光片下，Kerr 盘面与太阳近景日面中心之比 = 上表比值 × 10^(4.80 − 5.10) ≈ 上表 × 0.50。
- Kerr 天空不是物理亮度：星点和银河是相对盘面选定的显示值（`KERR_SKY_STAR_FLUX_V4`、`KERR_SKY_MILKYWAY_GAIN_V4`），随盘面一起乘同一个系数。与太阳系场景的物理星空（`skyPhotometry.ts`）相比约亮 1e10 倍，这样透镜成像的星空在盘面旁仍然可见。

实测（`scripts/a8-kerr-exposure.mts`，RTX 4060，场景默认 EV100 15.25，手动曝光，4×4 块平均，盘面 22,268 块）：截图亮度 ÷ 按“场景单位 × EV 倍率 → three ACES”算出的预期亮度，中位数 1.0010；顺行/逆行亮度比实测 4.32，预期 4.30（+0.6%）；三通道 ≥ 250 的像素 0%，≥ 200 的 2.4%（预期 2.3%）。美 1 定稿时（Kerr 自带 ACES + bloom 0.06）为 1.17、3.50 对 3.79（−7.7%）。预期比值从 3.79 变为 4.30，是因为 three 的 ACES（Hill 拟合）和 Narkowicz 拟合在高光段形状不同。bloom 换成衍射 PSF 后重测：中位数 0.9989，顺行/逆行 4.34，≥ 200 的像素 2.3%（`docs/handoff/a8-ev-psf.md`）。
