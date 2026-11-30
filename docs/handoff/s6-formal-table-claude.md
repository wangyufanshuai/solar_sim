# S6 换用正式近邻星表（Claude，2026-11-28）

`/flight/relativistic` 的近邻星层改读 Codex 的正式表。路线图条目 S6，推进的验收项：
- “39 个锚点的星位”；
- “0.01 pc 机位比邻星 V = 0.55699423”。

## 改了什么

- **新表**：`app/components/flight/data/near-stars.json`，复制自 `D:/SolarSimData/catalogs/s6/near-stars.json`。
  - 2,590 行，SHA-256 `af7ee262…5dee5f1`，与 [s6-near-stars.md](s6-near-stars.md) 一致。
  - 列格式不变，`parseNearStars` 直接读入。
- **退役**：HYG 临时表 `near-stars-hyg.json` 和它的生成脚本 `build-near-stars.mts` 已删除，历史在 Git 里。
  - Codex 的 `validate-s6-near-stars.mts` 按提交号从历史读旧表，不受影响。
- **改名**：正式表把南门二拆成 “Alpha Centauri A / B”，航向 `alpha-cen` 的目标星随之改名。
  - 目标星到航向的角距是 2.2×10⁻⁵°；用旧表时是 4.9×10⁻⁵°。
- **页面说明**：改为“S6 正式表：Gaia DR3 加 Hipparcos 亮星，2,590 颗”。
- **太阳**：M_V 从 4.872 变为 4.81。比邻星的位置和 M_V 两表相同，所以 0.01 pc 的基准 V 不变。

## 检查方法的两处改动

**星位检查**（[s6-near-star-check.mts](../../scripts/flight/s6-near-star-check.mts)）：
- 测试星从 5 颗扩到 39 个锚点，加南门二 A 和太阳。每个锚点取从太阳看方向最近的表行。
- 曝光逐星设定：EV100 = −6 − 1.33·(V − 0.5)，用于 V > 0.5 的星，让每颗星的像都达到 EV100 −6 下 V = 0.5 的亮度。
- 第一次运行有 3 项超标，都是认错了星：
  - ρ Gem 旁 1.1° 是亮 2.6 等的北河二，落进了 ±40 px 的搜索框；
  - β = 0.9 时，光行差把 Gl 560A 挤到南门二 A 旁约 1°。
- 修正：搜索框和质心框都限制在“到最近一颗不暗于目标 3 等以上的星的像素距离 × 0.45”以内。0.05° 以内的星分辨不开，算作目标像的一部分，例如南门二 B。

**到达测光**（[s6-arrival-check.mts](../../scripts/flight/s6-arrival-check.mts)）：
- “0.05 AU + 全天背景”一项在冷启动的开发服务器上读到过一次全零缓冲：切回全天后背景贴图重新加载，0.9 s 不够。
- 现在切回全天后先等 4 s，重跑恢复正常，背景值 7.13×10⁻⁸，与旧结果相同。

## 结果（开发服务器，1440×900，Edge 无头）

```powershell
node node_modules/vitest/vitest.mjs run app/components/flight
```

```powershell
$env:PW_CHANNEL = 'msedge'; npx tsx scripts/flight/s6-near-star-check.mts docs/screenshots/s6-near-stars http://localhost:3002
```

```powershell
$env:PW_CHANNEL = 'msedge'; npx tsx scripts/flight/s6-arrival-check.mts docs/screenshots/s6-arrival http://localhost:3002
```

| 项目 | 换表前（HYG） | 换表后（正式表） | 验收 |
| --- | --- | --- | --- |
| 单元测试：39 锚点从太阳看，对亮星表的角距和 V 差 | 通过 | 通过（< 0.01°，< 0.05 等） | — |
| 星位：τ = 0 | 5 星，最大 0.0014° | 40 星，最大 0.0084°（ρ Gem） | < 0.1° |
| 星位：τ_end、静止系 | 6 星，最大 0.0015° | 41 星，最大 0.0337°（Gl 845） | < 0.1° |
| 星位：τ_end、β = 0.9 | 6 星，最大 0.0220°（太阳） | 41 星，最大 0.0222°（太阳） | < 0.1° |
| 比邻星 0.01 pc，V 对 0.55699423 | Δ 0.0189 | Δ 0.0189 | < 0.05 |
| 0.05 AU 星面 / 星面 + 全天背景 | Δ −0.0007 / −0.0007 | Δ −0.0007 / −0.0007 | < 0.05 |
| 页面控制台错误 | 3 个 404 | 0 | — |

- 122 项星位全部找到星像。
- Gl 845 的 0.034° 是因为它与 Gl 853A 相距 0.088°（约 4 px），像部分重叠，质心被拉偏。
- ρ Gem 从 1.17° 降到 0.0084°。
- 逐项结果：[星位 JSON](../screenshots/s6-near-stars/s6-near-star-check.json)、[测光 JSON](../screenshots/s6-arrival/s6-arrival-check.json)。

## 截图（同机位前后对照）

- [天狼方向，τ = 0：左 HYG，右正式表](../screenshots/s6-near-stars/before-hyg-left-after-formal-right-sirius-tau0.jpg)：亮星位置相同，差别只在暗星。
- [正后方，τ_end，静止系：左 HYG，右正式表](../screenshots/s6-near-stars/before-hyg-left-after-formal-right-rear-end.jpg)。
- 其余证据图已用正式表重拍，文件名不变。

## 未做

- 生产包里的复验留到下一次打包。
