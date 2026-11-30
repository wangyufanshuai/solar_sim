# C1′ / C2′ / C3：画面接入修订契约与临时星历（Claude，2026-11-16）

分支 `claude/f1-flight-visuals-a9-candidate`。路线图 F，推进 F0 修订后的画面验收门（见 `f1-rebase-candidate.md`）：画面组件通过 `TdbTime` 类型检查；采样点上插值逐分量一致；`prepareWindow` 和 `fromTdb` 的读取方式进入调试信息；同一时刻、同一机位截图。

## 改动

| 项 | 内容 |
| --- | --- |
| C1′ | `trajectoryMath` 的插值、加密、燃烧区间、分段一致性检查改用 TDB J2000 秒数（`tdbSeconds`）。时钟、时间轴、事件跳转同样用秒。 |
| C2′ | `provisionalTimeScales` 导出契约签名的 `timeScales(utc)` 和 `fromTdb(tdb)`，返回 `TimeScales` / `TimeReadout`。页面所有时间字符串来自同一个 `fromTdb` 读数。JD 只在显示时由 `tdbToJd` 换算。 |
| C3 | `provisionalEphemerisService` 按 `EphemerisService.prepareWindow` 返回 `EphemerisEvaluator`。日、月、行星位置和地球、月球朝向都从求值器读取。太阳和七颗行星画为可开关的显示标记（固定屏幕尺寸的点加名称，不代表视大小）。相机远平面 2e6 → 1e7 单位（1e10 km），覆盖海王星。 |

## 临时星历的算法与误差

- 行星：Standish《Keplerian Elements for Approximate Positions of the Major Planets》表 1（1800–2050），系数已与 JPL 页面逐项核对。
- 月球：《天文年鉴》低精度月球级数（与此前画面使用的同一组公式）。
- 地球：地月质心减去月球地心矢量 / (1 + 81.30056822)。太阳相对 SSB：−Σ GMᵢ rᵢ / GM_total。
- 速度：±60 s 中心差分（近似）。
- 朝向：地球绕 ICRF 极轴转地球自转角（忽略岁差章动，近似）；月球按潮汐锁定朝向地球（近似）。

与 JPL Horizons（`public/data/horizons-validation-j2000.json`，日心黄道）比较的角误差（″），由 `npx tsx scripts/flight/provisional-ephemeris-error.mts` 生成：

| 天体 | J2000 | +30 d | +365 d | +10 y | 测试上限 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 水星 | 2.70 | 6.10 | 6.04 | 12.76 | 15 |
| 金星 | 14.80 | 4.62 | 19.86 | 9.56 | 20 |
| 地球 | 2.76 | 4.41 | 4.34 | 7.99 | 30 |
| 月球 | 3.02 | 4.64 | 4.27 | 7.16 | 30 |
| 火星 | 3.76 | 7.18 | 17.37 | 12.49 | 40 |
| 木星 | 309.04 | 299.63 | 175.08 | 122.11 | 400 |
| 土星 | 516.79 | 515.68 | 497.88 | 443.59 | 600 |
| 天王星 | 70.53 | 70.94 | 69.92 | 28.77 | 90 |
| 海王星 | 45.03 | 44.84 | 38.56 | 12.70 | 60 |

天王星、海王星超过 Standish 表中的标称值（50″ / 10″）。独立的 Python 实现给出相同数值，表 2a+2b 更差（天王星 179–473″）。测试上限取实测最大值加 25%，并在 `provisionalEphemerisReference.ts` 里写明。位置误差：地球约 2,000–6,300 km，木星约 0.6–1.15 百万 km，土星约 3.1–3.85 百万 km。F2 DE440 接入后整份临时实现删除。

## 截图（同一机位、同一时刻）

`docs/handoff/screenshots/c3/`，由 `PW_CHANNEL=msedge npx tsx scripts/flight/screenshot-flight.mts <out.png> [url] [滚轮次数]` 生成（无头 Edge，1440×900）。每张图旁的 JSON 记录相机位姿和该帧使用的 float64 状态。

| 图 | 代码 | TDB 秒 | 相机位置 |
| --- | --- | --- | --- |
| `before-c2-default.png` | C2 原提交 `17219267`（旧假数据） | 721,879,253.184（JD 2459900.0839） | (18.11, −22.14, 9.06) |
| `after-c3-default.png` | 本次 | 721,879,253.184 | (18.11, −22.14, 9.06) |
| `before-c2-wide.png` / `after-c3-wide.png` | 同上 | 同上 | (84.38, −103.13, 42.19) |

两组图中地球朝向、晨昏线和时间标签一致；月球地心位置与旧代码相差 < 1e-4 km。轨迹线不同，原因是假数据已换成修订版的月球距离圆轨道。

## 验证

- `npx vitest run app/components/flight`：4 个文件，26 个测试通过。
- `kerrReference`：6 个文件，23 个测试通过。`PW_CHANNEL=msedge npx tsx scripts/kerr-v4/validate.mts` 通过（Playwright 自带 Chromium 未安装，用本机 Edge）。
- `tsc --noEmit`：flight 和 astro 目录无错误；仓库其余既有错误与本次无关。

## 注意

- 求值器异步得到，`<Canvas>` 在场景就绪后才挂载。
- 内置浏览器面板隐藏时页面按后台页运行，R3F 不出帧，画面全黑。截图请用上面的脚本。
