# 美 11-a 月面近景：LRO 数据与 Hapke 光度（2026-11-30，Claude）

路线图：美 11（地月画面），计划表“下一批分工（2026-11-30）”Claude 队列第 6 行。美 11 拆成两步：

- 11-a（本次）：月面近景。验收标准是“月面亮度对 Hapke 相函数”。
- 11-b（下一步）：地出和月食红环。验收标准是“地出时地球的角直径对几何值”。

## 做了什么

`/flight/earth-moon?mission=artemis` 右上角的 Orion 近景小窗里，月球原来用普通贴图加 three 的标准材质（近似朗伯）。现在改成一个按实测光度参数渲染的着色器：

- `app/components/flight/moonHapke.ts`：Hapke 模型的 TS 参考实现，以及同一模型的 GLSL 版本。纯函数，有单元测试 `moonHapke.test.ts`。
- `app/components/flight/OrionCloseUp.tsx`：月球背景球换成 `HapkeMoon`，用的是太阳在月球处的方向和辐照度。地球和航天器没有改动。
- `scripts/flight/build-moon-lro-maps.mts`：从下载的原始数据生成 `public/textures/moon-lro/` 下的三个文件。
- `scripts/flight/moon-hapke-check.mts`：验收脚本。

### 模型

采用 Sato 等（2014，JGR Planets 119:1775）对 LROC WAC 每 1° 网格拟合的 Hapke 形式：

r(i, e, g) = (w/4π) · μ0e/(μ0e+μe) · [p(g)·B_SH(g) + H(μ0e)·H(μe) − 1] · S(i, e, ψ)

- 孔隙度 K = 1，相干后向散射项不计。产品中 BC0 = 0。
- p(g)：双 Henyey–Greenstein 函数，参数为 b、c。
- B_SH(g) = 1 + Bs0 / (1 + tan(g/2)/hs)。hs = 0 的网格取 1。
- H：Hapke 2002 对 Chandrasekhar H 函数的近似。
- S、μ0e、μe：Hapke 1984 的宏观粗糙度修正，θ̄ 取产品给的常数 23.657°。

月面辐亮度 = E · r · detail。E 是太阳在月球处的辐照度，与航天器的光照用同一换算。

### 着色器里的近似（代码注释里都写明了）

- **参数**：在 1° 网格中心之间做双线性插值。产品只覆盖 70° S – 70° N，更高纬度沿用边缘一行。
- **detail**：取 LROC 彩色图的线性值，除以该图每 1° 的平均亮度。这样补上 1° 以下的明暗和色调，这一项假定细部反照率之比与观测几何无关。
- **法线**：由 LOLA 高程差分得到，在当地东–北–天坐标系里。月球边缘仍是光滑球面。
- **朝向**：沿用 10-b 的设定，经度 0 对着地球，极轴沿轨道法向，所以是近似。

## 数据（已获用户授权下载，全部为官方来源）

原始文件放在 `D:\SolarSimData\lunar\lro-20261130\`，目录里有 `SHA256SUMS`。

| 文件 | 来源 | 大小（字节） | SHA-256 |
|---|---|---|---|
| `WAC_HAPKEPARAMMAP_643NM.IMG` | PDS LROC RDR：https://pds.lroc.im-ldi.com/data/LRO-L-LROC-5-RDR-V1.0/LROLRC_2001/DATA/SDP/WAC_HAPKEPARAMMAP/ | 1 820 160 | `28b17aa716d4c242…` |
| `WAC_HAPKEPARAMMAP_README.TXT` | 同上 | 3 481 | `362cf2e9f0f8efee…` |
| `lroc_color_poles_4k.tif` | NASA SVS CGI Moon Kit 4720：https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/ | 13 095 388 | `918649a7f8ed2f13…` |
| `ldem_16.tif` | 同上（LOLA，16 像素/度） | 66 378 634 | `1ea42bf44f7e9d69…` |

Hapke 参数图的格式：

- 文件头为 4 条 1440 B 的标签记录。
- 之后是 9 个波段的 float32，顺序为 W、B、C、BC0、HC、BS0、HS、THETA、PHI。
- 每个波段 140 行 × 360 列，第 1 行在 69.5° N，第 1 列在 0.5° E。

由这些文件生成的、随仓库提交的资源（`public/textures/moon-lro/`）：

| 文件 | 大小（字节） | 内容 |
|---|---|---|
| `lroc-color-4k.webp` | 1 863 762 | 彩色图重新编码，4096 × 2048 |
| `lola-normal-2k.webp` | 2 302 198 | 法线图，无损 WebP，2048 × 1024，约 5.3 km/像素（2026-12-06 重建，见 `m11-home-moon-hapke.md`：原版降采样除数不对，有约 3.6 像素周期的网格） |
| `moon-hapke-643nm.bin` | 1 267 200 | float32 数组：[w, b, c, Bs0]、hs，以及彩色图每 1° 的平均亮度 |

参数中位数：w 0.3955，b 0.2279，c 0.4242，Bs0 1.6595，hs 0.0505。

## 验收：月面亮度对 Hapke 相函数

`moon-hapke-check.mts` 在 OPF 点火后 60 s 截取近景小窗，这时月面占满画面。截图前隐藏航天器，并关掉 detail 和法线，让每个像素只由 Hapke 模型决定。

对每个像素，脚本在 CPU 上：

1. 求视线与月球球面的交点，得到经纬度和 i、e、g。
2. 按着色器同样的方式双线性插值取参数，算出 `hapkeReflectance`。
3. 依次乘 E，做 ACES，再转成 8 位 sRGB。对灰色输入，three 的两个 ACES 矩阵每行之和都是 1，所以只剩 RRTAndODTFit 这一步。
4. 与 GPU 渲染出的值比较。

参与比较的像素满足 e < 78°、i < 89°，以避开边缘的多边形近似。

| 量 | 结果 |
|---|---|
| 比较的像素 | 91 165 |
| 几何覆盖 | i 36.9°–66.1°，e 2.1°–78.0°，g 2.0°–67.2°（g 在 2° 附近已进入冲击效应区） |
| DN 误差（有符号平均） | −0.04 |
| \|DN 误差\|：平均 / 99 % / 最大 | 0.26 / 0.69 / 2.11 |
| 辐亮度相对误差（有符号平均） | −0.06 % |
| \|辐亮度相对误差\|：中位 / 99 % / 最大 | 0.37 % / 1.0 % / 3.1 % |

辐亮度误差由 DN 误差除以色调曲线的局部斜率得到。8 位量化本身就有 ±0.5 DN，所以误差主要来自量化，GLSL 与 TS 两个实现一致。

## 单元测试（`moonHapke.test.ts`，对参考值）

- **互易性**：五组几何下 BRDF = r / cos i 满足 f(i, e) = f(e, i)，到 12 位小数。
- **H 函数**：近似式的零阶矩与 Chandrasekhar 精确值 2(1 − √(1 − w))/w 相差 < 1 %，在 w = 0.2、0.3955、0.6、0.9 四个值上检查。
- **几何反照率**：按 p = 2π∫r(μ, μ, 0)μ dμ 计算，中位参数下：
  - 不计冲击效应（Bs0 = 0）为 0.095；
  - 计入为 0.228；
  - 两者夹住公布值 0.12（NASA 月球数据表，V 波段）。

  g = 0 时的冲击效应是外推，WAC 观测不到这么小的相角，643 nm 本身也比 V 波段亮，所以只要求两者夹住公布值，不要求逐位一致。

## 同机位前后截图

前后两张都在 1440×900、OPF 点火后 60 s 拍摄，航天器和机位相同。脚本断言前后航天器投影外接框在小数点后 3 位相同，即同一机位。

- before：提交前的 `OrionCloseUp.tsx`，贴图加标准材质。
- after：本次的 Hapke 着色器，打开 detail 和法线。

`docs/screenshots/m11a-moon-hapke/before-after-inset-opf.jpg`：左前右后。原来的月面发白、没有起伏。现在亮度按光度模型偏暗，撞击坑由 LOLA 地形显出明暗。

全部截图和 JSON 在 `D:\SolarSimData\maintenance\moon-hapke-20261130\`。

## 其他检查

- `tsc`：新文件和 `OrionCloseUp.tsx` 0 个错误。
- Vitest：`app/components/flight` 共 27 个文件、183 个测试全部通过。
- `f7c-earth-moon-check` 通过：地月标记的反投影与记录相差约 0.02 px，没有提交它的记录文件。
- 治理 / 证据代码（检查脚本加调试钩子，不计注释和空行）占本次新增代码的 20.0 %，新增代码包括生成脚本、模型、测试和着色器。

## 没做的、已知限制

- 70° 以外的纬度用边缘一行的参数；彩色图在极区的拼接处原样使用。
- 法线图分辨率约 5.3 km/像素。近月点 130 km 高度上，每个像素对应 1–2 km，再细的地形没有。
- 着色器里没有月面自身的阴影（地形遮挡），只有法线带来的明暗。
- 地球照没有计入，月面夜侧是黑的。
- 地出和月食红环留给 11-b。

## 复现

```
npx tsx scripts/flight/build-moon-lro-maps.mts D:/SolarSimData/lunar/lro-20261130
npx vitest run app/components/flight/moonHapke.test.ts
PW_CHANNEL=msedge npx tsx scripts/flight/moon-hapke-check.mts <outDir> before   # OrionCloseUp.tsx 临时换成上一版
PW_CHANNEL=msedge npx tsx scripts/flight/moon-hapke-check.mts <outDir> after
```

开发服务器默认 `http://127.0.0.1:3002`，可作为第三个参数传入。
