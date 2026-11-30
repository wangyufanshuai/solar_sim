# 美 9 行星盘面光度参考与首页测光

[参考表](m9-photometry-reference.json)包含 130 个相位角节点，以及天王星、海王星各 13 个纬度校准节点。[实测收据](m9-photometry-measurements.json)包含每次测量的实际相位角、机位、星下点、曝光、孔径和两次渲染的积分亮度。

## 参考量与适用范围

- `magnitudeV` 将日心距离与观测距离各归一到 1 AU。`pAtFullPhase` 是满相几何反照率，`pPhi` 是以白 Lambert 圆盘为基准的相位反射率。地球按式 5 的相位曲线和 Johnson V 整盘几何反照率 `p = 0.434` 归一化。地球满相值及其云层依赖见 Mallama 与 Hilton 第 3.3 节，以及 Mallama、Krobusek 与 Pavlov 表 7。
- 金星用 Mallama 与 Hilton 式 3、4，分段点为 163.7°，保留云顶散射造成的大相位亮度反转。天王星用式 15，纬度项取太阳与观测者的绝对行星地理纬度均值。海王星用式 17 的 2000 年后基线。
- `k` 用于校准表中带 SHA-256 的本地贴图。在满相时令星下纬度与观测者下点纬度相同，对球面贴图按 Lambert 几何积分，再用参考 `p` 除以贴图的积分反射率。天王星的 `k` 为 1.1475–1.9224，海王星为 4.8599–9.2425。它包含贴图在各纬度带的亮度差。海王星的 `k` 纬变来自贴图校准，式 17 的参考星等保持满相基线。
- Irwin 等（2024）的季节结果采用 Strömgren b/y 滤镜和指定的观测几何。该文的 Minnaert 指数有自己的波长与观测几何定义。本表的贴图归一化系数按上式计算。浏览器测量将反解后的线性 Rec.709 亮度作为 Johnson V 的近似。

## 同机位测量

实景取自 Claude 的已提交快照 `f07ceb946392853320b57b4c1908e2e02a4e4241`。首页固定到 J2000 TDB，视口 1200×900，机位距天体中心 12 个显示半径，使用 `atlas-lite` 本地贴图和固定曝光。地球使用已挂载的云层。每个相位分别渲染实景和白 Lambert 球，确认机位、时刻、孔径、曝光一致后再取样。每张图连续三次盘面像素一致才采样。反解 sRGB 和 ACES 显示变换后扣除盘外环带背景，积分盘内亮度。

下表是实测 `pPhi` 除以参考 `pPhi`。

| 天体 | 5° | 30° | 60° | 90° | 120° |
| --- | ---: | ---: | ---: | ---: | ---: |
| 地球 | 0.5435 | 0.5418 | 0.5780 | 0.7141 | 1.1846 |
| 金星 | 0.8787 | 0.9569 | 1.0848 | 1.0325 | 0.7116 |
| 天王星 | 0.8458 | 0.9223 | 0.9969 | 1.0651 | 1.1089 |
| 海王星 | 0.8738 | 0.8637 | 0.8651 | 0.8874 | 0.9210 |

20 组实景和白球的盘内饱和像素总数为 0。13 组在 0.85–1.15 内。地球五组均超出区间，金星在 120° 超出，天王星在 5° 轻微超出。两次独立启动浏览器复跑，20 组区间判定一致，比值最大绝对差为 `2.73 × 10⁻⁷`。用 `--table-only` 重生成的参考表与交付文件逐字节相同。手机与完整资产包的画面仍需按其各自配置测量。

## 复跑

在含该快照首页测光探针的工作树中，用 3002 端口启动开发服务器，并设 `NEXT_PUBLIC_PLANET_TEXTURE_BASE=/atlas-lite/textures/planets`。脚本默认使用本机 Edge，可用 `PW_CHANNEL` 选择已安装的浏览器。

```powershell
node --import tsx scripts/m9/check-planet-photometry.mts --table-only
$env:BASE_URL = 'http://127.0.0.1:3002'
node --import tsx scripts/m9/check-planet-photometry.mts
```

`--table-only` 仅从本地贴图重生成参考表。浏览器测量默认写入 `output/playwright/m9-reference/`，可用 `PHOTOMETRY_OUT` 指定目录。

## 来源

- Anthony Mallama、James L. Hilton（2018），*Computing Apparent Planetary Magnitudes for The Astronomical Almanac*，式 3–5、15、17。DOI `10.1016/j.ascom.2018.08.002`，arXiv `1808.01973`。
- Anthony Mallama、Bruce Krobusek、Hristo Pavlov（2017），*Comprehensive Wide-Band Magnitudes and Albedos for the Planets, with Applications to Exo-Planets and Planet Nine*，表 6、7。DOI `10.1016/j.icarus.2016.09.023`，arXiv `1609.05048`。
- Patrick G. J. Irwin 等（2024），*Modelling the seasonal cycle of Uranus’s colour and magnitude, and comparison with Neptune*。DOI `10.1093/mnras/stad3761`。
