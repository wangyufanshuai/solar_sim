# S8 ① ② 页面接入（Claude，2026-11-28）

`/flight/gr` 新增两个标签页，直接画 Codex 交付的两份夹具，不重算、不插值。路线图条目 S8 ① 与 S8 ②，推进的验收项是“曲线采样点像素回投 < 0.5 px、标注值与夹具一致”。

| 标签（URL hash） | 组件 | 数据 |
| --- | --- | --- |
| 日缘偏折参考（`#limb`） | [SolarLimbDeflectionPanel.tsx](../../app/components/flight/SolarLimbDeflectionPanel.tsx) | `loadSolarDeflectionReference()`，见 [s8-solar-deflection.md](s8-solar-deflection.md) |
| 卡西尼 Shapiro 延迟（`#cassini`） | [CassiniShapiroPanel.tsx](../../app/components/flight/CassiniShapiroPanel.tsx) | `cassini-shapiro-2002.json`，打开标签时动态载入（577 kB 不进首包），见 [s8-cassini-shapiro.md](s8-cassini-shapiro.md) |

## 画了什么

**卡西尼。** 上下两张图共用横轴（距合日天数，地心接收时刻，TDB）：

- 上图是双程延迟 Δt（μs），下图是相对频移 y（×10⁻¹⁰），各画 γ = 1 与 γ = 0 两条线。
- 每张图的每个顶点都是夹具的一行，全程 ±30 天共 5,306 点。可切换 ±10 天和 ±2 天。
- 虚线标在碰撞参数最小的时刻，标签“b 最小 1.6666367 R☉ · 2002-06-21 15:29:11.792 TDB”。
- 圆点标出延迟峰值“258.4494 μs”“129.2247 μs”，以及 10 分钟节点上的 y 极值 +4.23035×10⁻¹⁰ / −4.22830×10⁻¹⁰。
- 浅色带是论文观测期（6 月 6 日至 7 月 7 日）。
- 悬停时两张图同步出现十字线，提示框给出 TDB 时刻、两档 γ 的 Δt 与 y、b 和离日角。
- 右栏写明与论文的差距：频移峰值只有论文的 70.5%，各项近似的贡献尚未分解。

**日缘偏折。**

- 主图是以太阳为中心、视场半径 8.5° 的日心切平面，北上东左。10 颗 S6 星画真方向（圈）和 ×1000 显示方向（点），γ 可切换。另有一个 ×1000 日缘光线点。
- 主图尺度下 ×1000 位移只有 0.5–1.5 px，所以下方加了 11 个放大格：日缘 ±0.9°，星 ±100″。放大的只是相机，位移仍是夹具的 ×1000，每格同时画 γ = 1 与 γ = 0。
- 右栏数值读夹具：日缘 1.751181073″ / 0.875590536″，每星的 V、离日心角和两档 δ。

**顺带修的旧问题。** 全站布局把 `<body>` 设为 `overflow: hidden`，原来的 `/flight/gr` 内容超过一屏就看不到。手机上日食页的总高 1357 px，屏幕只有 844 px，下面的表格滚不到。现在 `<main>` 自己滚动（`h-[100dvh] overflow-y-auto`），手机上的标签栏改为横向滚动。

## 验收

```powershell
node node_modules/vitest/vitest.mjs run app/components/flight/grS8Charts.test.ts
```

```powershell
$env:PW_CHANNEL = 'msedge'; npx tsx scripts/flight/s8-gr-pages-check.mts http://127.0.0.1:3003 docs/screenshots/s8-gr
```

[检查脚本](../../scripts/flight/s8-gr-pages-check.mts)不引用页面的辅助函数，自己从磁盘读夹具。像素映射按下面的方式从页面画出的东西重建：

- 卡西尼：用首尾刻度线定线性映射，其余刻度必须落在这条线上。
- 偏折主图：中心取画出的太阳，比例取每个离日角环的半径除以 tan θ，投影公式在脚本里另写一遍。
- 放大格：比例取格内比例尺，中心按定义另算。

结果（[JSON](../screenshots/s8-gr/s8-gr-pages-check.json)，开发服务器，1440×900，DPR 1）：

| 项目 | 结果 |
| --- | --- |
| 卡西尼 2 张图 × 3 档范围 × 2 条线，绘图区内顶点覆盖范围内全部夹具行 | 5,306 / 2,881 / 577 行全覆盖；最大回投误差 0.0083 px |
| 卡西尼峰值点、合日线 | 均 < 0.01 px |
| 偏折主图 21 个标记（10 圈 + 10 点 + 日缘点），γ = 1 与 γ = 0 | 最大 0.0085 px |
| 11 个放大格 34 个标记及太阳半径 | 最大 0.0060 px |
| 标签文本 | “258.4494 μs”与“1.751181073″”逐字一致，并等于夹具值按同样位数格式化的结果 |
| 手机 390×844 | 无横向溢出；两页都能滚到底 |
| 页面错误 | 无 |

误差上限来自 SVG 坐标取整到 0.01 px。

## 截图（同机位前后对照）

- 前后对照（同一相机，`/flight/gr#eclipse`）：[前 1440](../screenshots/s8-gr/before-eclipse-1440.png) · [后 1440](../screenshots/s8-gr/after-eclipse-1440.png) · [前 390](../screenshots/s8-gr/before-eclipse-390.png) · [后 390](../screenshots/s8-gr/after-eclipse-390.png)。
  - 两张 1440 的差别只在标签栏多了两个标签。
  - 两张 390 的差别有两处：“后”的标签栏是五个标签横向滚动；“后”可以滚到底（`scrollTop` 513，“前”为 0）。
- 新页面：[卡西尼全程](../screenshots/s8-gr/cassini-all-1440.png) · [卡西尼 ±2 天悬停峰值](../screenshots/s8-gr/cassini-2d-hover-1440.png) · [偏折 γ = 1](../screenshots/s8-gr/limb-gamma1-1440.png) · [偏折 γ = 0](../screenshots/s8-gr/limb-gamma0-1440.png) · [卡西尼手机](../screenshots/s8-gr/cassini-390.png) · [偏折手机](../screenshots/s8-gr/limb-390.png)。
  - 1440 截图把 `<main>` 展开后整页拍摄。

## 代码量

| 类别 | 行数 | 文件 |
| --- | ---: | --- |
| 页面代码 | 550 | 两个面板、`grS8Charts.ts`、标签接入 |
| 单元测试 | 74 | — |
| 浏览器验收检查 | 280 | — |

我把验收检查算作测试，没有算作治理或证据代码。如果按证据代码计，占本批约 31%，超过规则 3 的 20%。

## 未做

- 两份夹具和 Codex 的 `validate-*` 脚本都没有改动，所以没有重跑。
- 生产包里的复验留到下一次打包。
