# 用户决策记录

每条记录写明日期、决策、执行方和当前状态。执行方按 `docs/ROADMAP.md` “双线分工”。

## 2026-11-16

| 事项 | 用户决策 | 执行方 | 状态 |
| --- | --- | --- | --- |
| F2 DE440 下载 | 批准 | Claude 下载，Codex 用于 F2 | 已完成，见下 |
| IAU GM | 批准修正：默认天体质量改用 IAU 太阳 GM | Codex | 默认参数和重置路径已修改，十年误差报告随独立提交交付，画面基线由 Claude 接续 |
| 美4 删除范围 | 按 Claude 建议：只删 V590–V593 链 | Claude | 已完成，见下 |

### DE440

| 项 | 值 |
| --- | --- |
| 文件 | `de440s.bsp` |
| 来源 | https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/planets/de440s.bsp（NASA/JPL NAIF，Last-Modified 2020-12-21） |
| 大小 | 32,726,016 字节，与 `f0-f2-brief.md` 一致 |
| SHA-256 | `c1c7feeab882263fc493a9d5a5b2ddd71b54826cdf65d8d17a76126b260a49f2` |
| 文件头 | `DAF/SPK` |
| 路径 | `D:\SolarSimData\ephemeris\de440s.bsp`（仓库外），同目录有 `MANIFEST.txt` |
| 环境变量 | `SOLAR_SIM_EPHEMERIS_DIR=D:\SolarSimData\ephemeris`（未写入系统环境，由 F2 代码读取或在本地 `.env.local` 设置） |

### IAU GM

用户已确认采用。`codex/f1-time-scales` 已在 `app/lib/physicalConstants.ts` 定义 IAU 太阳 GM 与等效质量，`app/data/planetsJ2000.ts` 的默认太阳质量采用 `SOLAR_GM_NOMINAL / G_SI`。独立提交及误差报告由 Codex 交付，后续画面对照按以下分工接续。

1. Codex 单独提交默认天体质量修改和构造、重置路径回归。
2. Codex 提供使用相同天体集合、积分器和参考时刻的十年误差对照，各天体分别列出实测值。
3. Claude 在集成 GM 提交后重拍受影响画面的同机位基线。

### 美4

见 `docs/handoff/m4-v590-chain-removal.md`。

## 2026-11-18

| 事项 | 用户决策 | 执行方 | 状态 |
| --- | --- | --- | --- |
| 美 9 参考论文 PDF | 保留 `output/m9ref/mh2018.pdf`（arXiv 1808.01973，2,164,274 字节，未事先征得同意下载，已披露） | — | 留在 gitignored 的 `output/` 下 |
| 选中近景的美术层 | 不去掉：近景保留清漆、光晕等展示层，只有总览按实测光度 | Claude | 维持现状 |
| X0 世界观草稿 | 可以用 | Claude | `docs/fiction/x0-worldview.md` 已提交，X1 三星参数以它为准 |
| 美 9 真机测大气开销 | 用户询问做法 | Claude | 待定 |
