# 美 7-b 月食地影的折射红光（2026-12-04）

路线图：美 7 / A11（“未做”中的“地影落在月面上的折射红光”）。计划表：`claude-next-plan.md`“下一批分工（2026-12-04）”第 2 项。

## 做了什么

- **Danjon 放大**：地影计算用的地球半径改为 `EARTH_SHADOW_RADIUS_KM` = 6378.137 × 0.99834 × 86/85 = 6442.46 km。
  - 0.99834 是 45° 纬度处的地心半径比，86/85 是 Danjon 的 1/85 放大。
  - 由此得到的本影和半影角半径，对 NASA 表（U = 0.6537°，P = 1.1899°）相差小于 1e-4°。
  - 半影仍用原来的日面环带积分，只是遮挡圆盘半径改了。
- **折射光**：按 Link 型模型实现，在 `app/lib/eclipseShadow.ts` 文件头“Earth's shadow on the Moon (美 7-b)”一节写全了公式。
  - 高度 h 处掠射光线的折射角为 δ(h) = δ0·e^(−h/H)，其中 δ0 = 2 × 34.5′，H = 8 km。
  - 透过率为 T = exp(−τ(λ)·√(2πR/H)·δ/δ0)，τ 是 RGB 三个波长的天顶瑞利光学厚度。
  - 月面点看到的地球大气是一个细环。环上每个高度带的亮度按面亮度守恒（Liouville）取太阳的面亮度乘 T，再乘该带与日面像的重叠角长度 m(s)，然后对环积分。
  - 积分表有 48 个高度带（`REFRACTION_STEPS`），按 s 与 h 的混合变量 v(h) 均匀划分，带边用二分法求。和逐点暴力积分（160 格）相比，在 θ = 0.3、0.6、0.85 α_E 处相差 < 5 %。
- **GPU 实现**：
  - 积分表每帧在 CPU 上按月心到地心的距离建一次，以 `uniform vec4 uEclAtm[48]` 传入；
  - 着色器里的 `eclRefracted()` 对表求和，结果加在地球这个遮挡体的可见比例上；
  - `uEclAtmSlot` 标出哪个遮挡体有大气。
- **月面的环境补光**：月面的间接漫反射和间接高光也乘以食的可见比例，否则本影里只剩一层灰色补光，红光被盖住。
- **开发开关**：
  - `__atlasEclipseV1(id, enabled?, refraction?)`：第三个参数单独开关折射光；
  - `__atlasExposureV1({ ev })`：可以把曝光钉在某个 EV（`null` 释放），用来拍本影里的颜色。
- **近似，已写进注释**：
  - 没有云和臭氧（臭氧的 Chappuis 吸收会让本影外缘偏蓝绿），本影外缘的折射光近白，约为日光的 1–2 %；
  - 表按月心距离建，没有按每个月面点自己的距离建；
  - 渲染是几何的，不含光行时。

## 验收

### 接触时刻（判据 < 60 s）

脚本：`scripts/a11/lunar-eclipse-contacts.mts`。用 DE440s 求 2025-03-14 月全食，影锥半径用渲染器的 Danjon 半径，ΔT 取 75 s 与 NASA 一致。结果：`docs/screenshots/m7b-lunar-eclipse/contacts-2025-03-14.json`。

| 接触 | NASA（UT） | 几何（同一时刻） | 加光行时 |
| --- | --- | --- | --- |
| P1 | 03:57:24 | +41.0 s | −0.9 s |
| U1 | 05:09:33 | +39.0 s | −2.3 s |
| U2 | 06:25:59 | +33.3 s | −4.1 s |
| U3 | 07:31:23 | +51.0 s | +2.5 s |
| U4 | 08:47:48 | +45.8 s | +1.1 s |
| P4 | 10:00:01 | +45.2 s | +1.2 s |

- 食甚：几何算法 06:59:23.5，加光行时 06:58:40.6，NASA 06:58:41。
- 两种算法都在 60 s 内。页面渲染用的是几何算法，与 NASA 相差 33–51 s；差值主要来自光行时：月面看到的地影是地球 1.3 s 前投出的，这段时间地球沿轨道走约 38 km，月球相对地影约 1 km/s，对应约 40 s。
- 交叉检查：在每个几何接触时刻，用渲染器的 CPU 函数 `eclipseVisibility` 算月面切点的可见比例。P 接触处为 1，U 接触处为 0。

参考文件，下载记录：

| 文件 | 来源 | 大小 | SHA-256 |
| --- | --- | --- | --- |
| `LE2025Mar14T.pdf` | https://eclipse.gsfc.nasa.gov/LEplot/LEplot2001/LE2025Mar14T.pdf | 50 636 B | `4df1efa14457a1e925c2e63c0d8a7a428d30627532abc11e5c15e3e219d2d166` |

### 页面颜色（同机位前后）

脚本：`scripts/a11/lunar-eclipse-page.mts`，判据写在文件头。

- **时刻**：主页面时钟从 J2000 开始，不能跳转，所以用它最先走到的月全食，即 2000-01-21。
- **页面与机位**：`/?dev=1&opening=0`，1920×1200。只显示月球（`__atlasIsolateBodyV1`）：图集放大了天体，但地月距离不变，月球落在地球的显示球里面。机位在月球指向地心的连线上，距月心 3.2 个显示半径，前后两次规则相同。
- **方法**：读曝光和色调映射之前的线性 HDR 亮度，在同一时刻分别开、关食，逐像素取比值。预测值：每个像素的视线与月球显示球求交，交点换算成 km，用页面自己的太阳和地球矢量算 `eclipseVisibility`，地球设为有大气的遮挡体。

本影内 244 764 个像素，取中位数：

| | 开/关比 R | G/R | B/R | 预测 G/R | 预测 B/R | R 相对误差中位数 |
| --- | --- | --- | --- | --- | --- | --- |
| 之前（无折射，有灰色补光） | 1.34e-3 | 0.908 | 0.714 | 0.253 | 0.0081 | 12.0（灰补光） |
| 之后（Danjon + 折射光） | **9.68e-5** | **0.252** | **0.0081** | 0.250 | 0.0078 | **2.0 %**（G 2.6 %） |

- 之后的本影里，关掉折射光，开/关比为 0：本影里只剩折射光。
- 本影中心 207 040 个像素：G/R 0.231，预测 0.230；B/R 0.0060，预测 0.0059。
- 结论：本影内月面为红铜色，RGB 比约为 1 : 0.25 : 0.008，和模型预测一致。

截图都在 `docs/screenshots/m7b-lunar-eclipse/`：

- `before.jpg`、`after.jpg`：页面自身曝光（手动 EV 15.17）下的整帧。本影比日光暗约 1 万倍，所以两张都是黑的；
- `before-ev13.jpg`、`after-ev13.jpg`：同机位，曝光提高 13 EV。`before-after-ev13.jpg` 左右拼在一起，左边是灰白，右边是红铜色；
- `*-no-refraction.jpg`、`*-eclipse-off.jpg`：同一时刻关掉折射光、关掉食的对照；
- `before.json`、`after.json`：数值。

月面上的方块纹是页面当前的月球纹理，和本项无关。

### GPU 回归（A7）

`npm run validate:visual-physics`：99/99。新增两项：

- `eclipse-earth-on-moon-fraction`：日光可见比例对 CPU 参考的最大绝对误差为 1.17e-4，容差 0.005。
- `eclipse-earth-on-moon-refracted`：本影内折射光对 CPU 用同一张表求和的结果，最大相对误差为 1.44 %，容差 5 %。只统计高于日光 1e-5 的通道，因为半浮点渲染目标在 6e-5 以下是非规格化数。
- 固定距离近似的大小：CPU 上按每点距离重建表与按月心距离建表相比，相对差中位数 2.5 %，最大 24 %。最大值出现在蓝通道，绝对值仅为日光的 1.6e-5。

## 发现的问题（交 Codex）

- **页面月球时刻偏晚约 0.10 天**：DE440 的 2000-01-21 食甚是 JD 2451564.70 TDB，页面积分出来的月球到 2451564.80 附近才到食甚，相当于从 J2000 积分 20 天后沿轨道差约 1.3°。属于 `app/lib/astro` 或物理运行时，这里没有改。页面脚本的默认暂停时刻因此设为 2451564.785。
- **食 uniform 比 `positionsJdTdb` 晚一帧**。现在的页面时钟每帧约走 0.008 天，影响很小，记在这里。

## 测试

- `npx vitest run app/lib/eclipseShadow.test.ts app/lib/saturnRingOptics.test.ts app/lib/flight/eclipseEvents.test.ts`：26/26。新增 4 项：
  - Danjon 半径对 NASA；
  - 积分表对暴力积分；
  - 本影变暗变红，中心最暗；
  - GLSL 含折射项。
- A7：99/99。

## 文件

- `app/lib/eclipseShadow.ts`
- `app/lib/eclipseShadow.test.ts`
- `app/components/AtlasBodyScreenProbe.tsx`
- `app/effects/ThreeJsPostPipeline.tsx`
- `app/lib/visual-physics/visualPhysicsSuite.ts`
- `app/lib/visual-physics/validation/visual-physics-gpu.json`
- `scripts/a11/lunar-eclipse-contacts.mts`
- `scripts/a11/lunar-eclipse-page.mts`
- `docs/screenshots/m7b-lunar-eclipse/*`
