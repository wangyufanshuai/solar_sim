# F2 / C3：/flight 天体位置接 DE440s（2026-11-17，Claude 线）

路线图项：F2（星历来源）+ C3（/flight 显示）。验收点：/flight 的天体位置来自 Codex 的 DE440 provider，
取不到时明确退回临时星历并在页面上写明原因。

## 做了什么

| 文件 | 内容 |
| --- | --- |
| `app/api/ephemeris/de440s/route.ts` | 开发用路由：从 `SOLAR_SIM_EPHEMERIS_DIR/de440s.bsp` 读内核原样返回（32,726,016 字节）。没设目录或文件不在时回 404 JSON；生产构建默认 404，除非 `SOLAR_SIM_SERVE_EPHEMERIS=1`。 |
| `app/components/flight/flightEphemeris.ts` | `prepareFlightEphemeris`：取内核（`NEXT_PUBLIC_FLIGHT_DE440_URL`，默认上面的路由；C1 起改为 `NEXT_PUBLIC_EPHEMERIS_URL` + 清单校验 + worker，见 `c1-flight-production-ephemeris.md`），主线程 `parseDe440Kernel` + `createDe440EphemerisService(...).prepareWindow`。位置用 DE440，**朝向仍用临时模型**（F2 只给地球自转角、没有月球朝向）。任何一步失败都退回临时星历并带原因。 |
| `FlightView.tsx` | 横幅显示 `来源 · 修订号`（`data-testid="flight-ephemeris-source"`）和一句说明；`?ephemeris=provisional` 强制走临时星历，便于同机位对照。 |
| `FlightScene.tsx` | DE440 模式下火星至海王星的标记名加“（系统质心）”：de440s 只有这些行星的系统质心。 |
| `scripts/flight/compare-provisional-de440.mts` | 同一 TDB 下临时星历与 DE440 的地心位置差和角差。 |

本地启用（数据目录在仓库外，见 `f2-de440.md`）：

```bash
SOLAR_SIM_EPHEMERIS_DIR=D:\SolarSimData\ephemeris npm run dev
```

不设该变量时页面照常运行，横幅写“DE440 未加载：HTTP 404 SOLAR_SIM_EPHEMERIS_DIR is not set”。

## 误差对照（临时星历 → DE440s）

TDB 721879253.184 s（Artemis 演示默认时刻），ECLIPJ2000 地心，`c3-provisional-vs-de440.json`：

| 天体 | DE440 目标 | 位置差 | 地心角差 |
| --- | --- | ---: | ---: |
| 太阳 | 天体中心 | 6,242 km | 0.145′ |
| 月球 | 天体中心 | 333 km | 2.849′ |
| 水星 | 天体中心 | 6,728 km | 0.107′ |
| 金星 | 天体中心 | 9,733 km | 0.132′ |
| 火星 | 系统质心 | 12,882 km | 0.525′ |
| 木星 | 系统质心 | 908,000 km | 4.828′ |
| 土星 | 系统质心 | 2,667,748 km | 6.202′ |
| 天王星 | 系统质心 | 1,582,680 km | 1.945′ |
| 海王星 | 系统质心 | 1,252,396 km | 0.978′ |

全部在临时星历自称的 10′ 以内；DE440s 本身对 Horizons 的误差 ≤ 1.31 m（`f2-de440-validation.json`）。
外行星的差里也含“系统质心 vs 天体中心”的偏移，但这部分只有数百千米量级（卫星质量比 ~10⁻⁴ × 轨道半径），
远小于表中的差，表中的差主要是临时星历本身的误差。

## 同机位截图

`docs/handoff/screenshots/f3/`（PNG 不入库，JSON 入库）：`c3-provisional-{default,moon}` 与 `c3-de440-{default,moon}`，
同一 URL 参数、同一机位，只差 `?ephemeris=provisional`。

- 两组画面只在横幅文字区（y 22–58）有差异，约 6.9k 像素；3D 画面在这两个机位下不可见差异：
  默认机位 30,000 km 看地球，月球 333 km 的偏移小于 1 像素；月球聚焦机位跟随月球本身。
- 月球位置（JSON `state.moonKm`）：临时 (−324113.7, 234707.6, 36359.8) km → DE440 (−324037.6, 234414.9, 36220.8) km。
- 转动机位后标签为“木星（系统质心）”“土星（系统质心）”“海王星（系统质心）”，太阳/水星/金星无后缀。

## 验证

- `npx vitest run kerrReference app/components/flight`：69 通过。
- `scripts/kerr-v4/validate.mts`：通过（a0.99-i85 状态一致率 0.99976）。
- A7 `npm run validate:visual-physics`：96/96 通过。

## 留给 Codex 线的决定

1. **生产环境怎么给内核**：整文件 32.7 MB、按窗口切片、还是走 CDN。路由在生产默认关闭，前端只认 `NEXT_PUBLIC_FLIGHT_DE440_URL`。
2. **月球与 IAU 天体朝向**：F2 给出后 `withOrientationsFrom` 可以去掉，地球/月球贴图改用 DE440 朝向。
3. 内核解析在主线程（约 33 MB），若要挪到 worker 需要 provider 给出可传递的窗口数据。
