# 美 12-b 火卫一、火卫二（2026-12-01，Claude）

路线图：美 12（火星到达画面），计划表“下一批分工（2026-11-30）”Claude 队列第“5 续”行。12-a（火星边缘散射）见 `m12a-mars-limb.md`，本次是 12-b。验收标准是“近似位置对 Horizons 的误差曲线写进报告”，以及美 12 原行的“同机位截图”。

## 和计划的出入

计划写的是“位置先用 JPL SSD 平均根数加 J2 长期进动”，Horizons 只作检查参考。实际下载 SSD 表后发现做不到：

- 表的历元是 2000-01-01.5 TDB，角度只给到 0.1°，周期只有 4 位有效数字（火卫一 0.3187 d）；
- 周期的舍入误差外推 29.8 年后，火卫一的相位误差会累积到上千度，位置完全不可用。

改成：模型结构不变（拉普拉斯平面上的开普勒椭圆，节点和近点按火星 J2 长期进动），7 个根数改用 Horizons 9 月的数据拟合。检验用与拟合不重叠的 10 月 14–18 日（捕获窗口）。SSD 表仍然提供拉普拉斯极，并用来核对进动周期。

Codex 交付 `mar097` 后，位置换成真星历，这个近似模型就可以退役。

## 做了什么

### 位置模型 `app/components/flight/marsMoons.ts`

- 拉普拉斯平面上的开普勒椭圆，节点和近点的长期进动按火星 J2 计算：
  - dΩ/dt = −1.5 n J2 (R/p)² cos i；
  - dω/dt = 0.75 n J2 (R/p)² (5 cos² i − 1)；
  - J2 = 1.9566 × 10⁻³，参考半径 3396 km，GM = 42 828.37 km³/s²。
- 平经度按拟合的 n 推进。
- 拟合的 7 个数：a、n、e cos ϖ、e sin ϖ、i、Ω、λ，历元 2029-09-16 00:00 TDB。拟合区间 2029-09-01 到 10-01，脚本是 `scripts/flight/mars-moons-fit.py`。
- 拉普拉斯极取 JPL SSD 表：火卫一倾角为 0，用火星 IAU 极；火卫二取 316.6°、53.5°。
- 没有建模：J2 短周期项、太阳摄动、两颗卫星互相的摄动、火卫一的潮汐加速。
- 只在 2029 年附近有效。

### 形状

- 三轴椭球，半径取 IAU WGCCRE 2015（Archinal et al. 2018）：
  - 火卫一 13.0 × 11.4 × 9.1 km；
  - 火卫二 7.8 × 6.0 × 5.1 km。
- 朝向按同步自转近似：长轴指向火星，短轴沿轨道法向，忽略天平动。
- 表面用 three 的朗伯材质，反照率 0.07（Horizons 给的几何反照率是 0.06），没有表面细节。
- 卫星中心在火星本影里时反照率置 0。本影按火星半径的圆柱算，没有半影，这是近似。

### 页面

- **二维近火图**：画两颗卫星以当前时刻为中心的一整圈轨道（投影到入轨平面），以及当前位置。用中性灰色，不占用地球、航天器、火星的类别色。图例里注明是近似。火卫二轨道半径 23 457 km，超出 ±20 000 km 的部分被裁掉。
- **三维近景小窗**：
  - 新增对准切换：地平线 / 火卫一 / 火卫二；
  - 对准卫星时，竖直视场取 5 × 长半径的角大小，范围 0.05°–30°；
  - 说明栏显示距离，在本影中时会注明。
- **调试接口** `window.__marsCloseUpDebug`：新增 `moons(on)` 开关卫星，`target(t)` 切换对准。

## 下载的数据

| 文件 | 来源 | 大小 |
|---|---|---|
| `D:\SolarSimData\missions\mars-moons-20261201\horizons-401-vectors.txt` | JPL Horizons API（`ssd.jpl.nasa.gov/api/horizons.api`），COMMAND=401，CENTER=500@499，ICRF，2029-09-01 到 10-20 TDB，步长 10 min，星历 mar099 | 1 381 542 B |
| `D:\SolarSimData\missions\mars-moons-20261201\horizons-402-vectors.txt` | 同上，COMMAND=402 | 1 381 544 B |
| `D:\SolarSimData\missions\mars-moons-20261201\sats-elem-mars.html` | JPL SSD 卫星平均根数表（`ssd.jpl.nasa.gov/sats/elem/sep.html`） | 421 514 B |

仓库里只放了检验区间的抽样：`app/components/flight/data/mars-moons-reference.json`，每 30 min 一点，两颗卫星各 193 点，19.8 KB，单元测试用。

## 验收结果

### 位置对 Horizons 的误差曲线

![误差曲线：灰色为拟合区间，黄色为检验区间（捕获窗口）](../screenshots/m12b-mars-moons/mars-moons-error.jpg)

| 卫星 | 拟合区间 RMS / 最大 | 检验区间（10-14 到 10-18）RMS / 最大 |
|---|---|---|
| 火卫一 | 0.31 / 0.77 km | 0.77 / 1.12 km |
| 火卫二 | 3.84 / 5.95 km | 4.69 / 6.20 km |

- 火卫一的误差缓慢增长，离开拟合区间后，从 0.3 km 升到约 1 km。
- 火卫二的误差每圈振荡一次，幅度 2–6 km，在拟合区间内外差不多，主要来自没有建模的太阳摄动。
- 换算成角度：捕获时刻从航天器看，火卫一 1.1 km / 8 270 km ≈ 27″，火卫二 6.2 km / 21 347 km ≈ 60″。
- 拟合得到的根数：

  | 卫星 | a | n | e | i |
  |---|---|---|---|---|
  | 火卫一 | 9374.92 km | 1128.8449°/d | 0.0152 | 1.053° |
  | 火卫二 | 23 457.56 km | 285.1615°/d | 0.00032 | 1.785° |

  与 SSD 表和 Horizons 头部的值一致。
- 进动周期核对：J2 公式给出的节点周期是火卫一 2.3 年、火卫二 56.2 年，与 SSD 表一致。

`marsMoons.test.ts` 用 TS 实现重算检验区间：火卫一 < 1.2 km，火卫二 < 6.5 km，通过。阈值取拟合脚本结果向上取整。

### 同机位前后截图

二维近火图（F10 检查脚本的近火截图，同一时刻、同一视图）：

![左：12-a 时；右：加了火卫一、火卫二](../screenshots/m12b-mars-moons/before-after-near-mars-moons.jpg)

三维近景对准火卫一，捕获点火中点（TDB 940 075 259），同一个相机，只开关卫星：

![左：卫星关；右：卫星开](../screenshots/m12b-mars-moons/before-after-phobos.jpg)

捕获时刻火卫一离航天器 8 270 km，不在本影中。视场 0.450°，每 km 8.57 px。画面很暗，这是有意的：火卫一反照率 0.07，用的是与火星同一个曝光（0.96），亮面最高约 30 DN。没有为卫星单独加曝光补偿。

### 火卫一画面对模型椭球

检查写在 `scripts/flight/mars-limb-check.mts` 的第 4 部分，没有另起新脚本。做法：

1. 对卫星附近每个像素，取 4 × 4 条射线，与模型椭球求交；
2. 用朗伯光照算 DN（反照率 × 辐照度 × cos / π，再过 ACES 和 sRGB）；
3. 在输出空间取平均，这样与画布多重采样的混合方式一致；
4. 与实测（卫星开减卫星关）逐像素比较。

| 量 | 值 |
|---|---|
| 比较像素 | 13 178 |
| 逐像素 |ΔDN| 中位数 / 99 % 分位 / 最大 | 0.25 / 1.56 / 10.1 |
| DN 加权质心偏差 | (−0.006, −0.024) px |
| DN 总和比（实测 / 预测） | 0.997 |
| ≥ 10 DN 像素数（实测 / 预测，只记录） | 8 742 / 8 590 |

验收阈值：99 % 分位 ≤ 2 DN，质心偏差 < 0.5 px，DN 总和比偏差 < 2 %。

一开始用的是“≥ 10 DN 掩膜的质心”，偏差 0.52 px，没有通过。原因是 10 DN 的等值线落在明暗交界附近，那里亮度变化很缓，1 DN 的差别就能让边界移动几个像素。改用 DN 加权质心后，这个问题不再出现。逐像素残差本来就很小，说明不是几何偏差。

12-a 的边缘检查在同一次运行里也重新通过：边缘 |行误差| 中位数 0.10 px，散射带 99 % 分位 0.45 DN。

### 其他检查

- 单元测试：`marsMoons.test.ts` 4 个，`marsArrival.test.ts` 和 `marsMission.test.ts` 不变，合计 18 个，全部通过。
- tsc：改动的文件 0 错。
- F10 的 `f10-mars-check.mts` 重跑通过。

## 局限

- **位置是近似**，捕获窗口内误差 ≤ 6.2 km，离开 2029 年 9–10 月会变大。Codex 交付 `mar097` 后应换掉。
- **没有表面细节**：椭球是光滑的，没有陨石坑和 Stickney 撞击坑。
- **朝向是同步自转近似**：没有天平动，也没有用 IAU 的自转模型。
- **本影只按卫星中心判断**，没有半影；卫星的影子不投到火星上，火星的反照光也不照亮卫星。
- **画面暗**：默认曝光下保留反照率 0.07 的读数。火卫近景可开启下节的显示补偿。
- **证据代码比例：**
  - 12-b：验收代码 64 行（`mars-limb-check.mts` 新增 39 行，加上拟合脚本里误差和绘图约 25 行），新增代码共 360 行（不含测试），占 17.8 %；
  - 美 10-a 到 12-b 这一批（相对 `74d4c421`）：547 / 2743 = 19.9 %，回到 ≤ 20 % 以内。

## 近景显示补偿（2026-12-02）

CC 加入默认关闭的“显示补偿”开关。对准火卫一或火卫二且开关开启时，在 Lambert 光照求值后、ACES 色调映射前，将目标卫星的线性输出乘 4（+2 EV）。在火星本影中的卫星维持原输出，地平线模式禁用开关。火星表面使用现有 Git 跟踪的贴图，其 SHA-256 与基线贴图相同。

在 TDB 940075259 s、1440×900 视口和 DPR 2 下，三个机位关闭补偿时与改前画布逐像素相同。重新关掉补偿后，两颗卫星均恢复原图；相机矩阵、视场、太阳方向、辐照度及全局曝光也都相同。

| 机位 | 开启后变化像素 | 绿色通道最大增量 | 同机位对照（左关、右开） |
| --- | ---: | ---: | --- |
| 火卫一 | 13,627 | 74 DN | [火卫一](../screenshots/m12b-mars-moons/display-compensation-phobos.jpg) |
| 火卫二 | 6,918 | 69 DN | [火卫二](../screenshots/m12b-mars-moons/display-compensation-deimos.jpg) |

`mars-limb-check.mts` 同次复测通过。火星临边最大差依然为 0.48 px，散射 p99 为 0.45 DN，补偿关闭时火卫一椭球 p99 为 1.56 DN。脚本第 3 个参数用 `--capture-moon-baseline` 记录改前图，复测时传基线目录。

## 复现

```
python -I scripts/flight/mars-moons-fit.py D:/SolarSimData/missions/mars-moons-20261201 D:/SolarSimData/maintenance/mars-moons-20261201
npx vitest run app/components/flight/marsMoons.test.ts --exclude "tmp/**"
PW_CHANNEL=msedge npx tsx scripts/flight/mars-limb-check.mts D:/SolarSimData/maintenance/mars-limb-20261201 http://127.0.0.1:3002
```

- 拟合脚本要在仓库根目录运行，它会重写 `app/components/flight/data/mars-moons-reference.json`。输出 `mars-moons-fit.json` 和 `mars-moons-error.png`。拟合结果要手动抄进 `marsMoons.ts`。
- 检查脚本可对已运行的开发服务或 standalone 候选运行。12-b 的输出包括 `before-moons-off.png`、`after-moons-on.png`、`before-after-phobos.jpg` 和 `mars-moons-check.json`。[生产环境复跑记录](website-next-release.md)
