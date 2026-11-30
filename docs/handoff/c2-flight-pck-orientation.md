# C2：/flight 的地球、月球朝向改用 PCK00011（2026-11-17）

路线图：F2 / C2，承接 Codex P2（`p2-iau-orientation.md`）。验收条款：DE440 星历下，场景里的天体按窗口的 `bodyOrientation` 旋转，月面星下点经纬度与 Horizons 相差小于 1°；横幅写明朝向来源。

## 范围

`/flight` 里只有地球和月球是带贴图的球体，按 `bodyOrientation` 旋转。太阳和行星是固定大小的位置标记，没有朝向可画，所以这一步只涉及地球和月球。

## 改动

| 文件 | 内容 |
| --- | --- |
| `app/components/flight/flightEphemeris.ts` | 新增 `composeDe440Evaluator`，见下文。 |
| `FlightView.tsx` | 横幅和调试信息写明朝向来源与误差，见下文。 |
| `subObserverPoint.ts` | 按场景的贴图旋转计算星下点，见下文。 |
| `subObserverPoint.test.ts` | 验收测试。 |
| `scripts/flight/fetch-horizons-sub-points.mts` | 取 Horizons 参考值，存为 `horizons-sub-points.json`。 |
| `scripts/flight/sub-point-error.mts` | 误差分解，结果在 `screenshots/c2/sub-point-error.json`。 |

### `composeDe440Evaluator`（`flightEphemeris.ts`）

- 位置仍按场景 ID 读取，外行星用系统质心代替。
- 窗口发布了朝向来源（`orientationSource`）时，朝向直接用窗口自己的 PCK00011；否则退回临时模型。
- C1 里的“DE440 位置 + 临时朝向”组合不再使用。

### 横幅（`FlightView.tsx`）

- DE440 横幅从“天体自转朝向仍用临时模型”改为：“地球、月球朝向 PCK00011（IAU 自转模型；月面星下点对 Horizons ≤ 0.007°，地球不含 UT1 与岁差章动，≤ 0.08°）”。
- 调试信息改为显示朝向的来源。临时星历那一行注明“月球无天平动”。

### 星下点（`subObserverPoint.ts`）

- 计算方法：取目标中心指向观察者中心的方向，用场景给贴图球用的同一个旋转，把它换到天体固连系，再求经纬度。
- 经度以东为正。
- 地球是扁球，纬度取“连线与椭球面交点”的大地纬度，即 atan(tan φc / (1 − f)²)。
  - Horizons 用的就是这个约定。
  - 如果直接用方向纬度，地球南北向会差 0.16°；换算后只差 0.0035°。
- 光行时与光行差忽略不计，对地月这一对不超过 0.006°。

## 误差（对 JPL Horizons）

- 参考值：Horizons 观测表第 14 项（Obs sub-lng & sub-lat），月球用 MOON_ME 坐标系，地球用 ITRF93（含 UT1 和极移），历表 DE441。
- 采样：2000-01-01 至 01-31（F3 两条弧所在的时段）和 2022-11-01 至 12-01（Artemis 演示轨迹所在的时段），每 12 h 一个点，共 122 个历元。时间用 TT，TDB − TT 小于 2 ms，忽略。
- 误差都是天体表面上的大圆角。

| | PCK00011 最大 | 中位 | 临时模型最大 | 中位 |
| --- | ---: | ---: | ---: | ---: |
| 月面星下点（地球在月面的直下点） | **0.0069°**（月面约 0.21 km） | 0.0047° | 9.58° | 6.81° |
| 其中东西向 | 0.0069° | 0.0045° | 7.09° | 4.42° |
| 其中南北向 | 0.0021° | 0.0009° | 6.86° | 5.31° |
| 地面星下点（月球在地面的直下点） | **0.076°** | 0.060° | 0.29° | 0.10° |
| 其中东西向 | 0.076° | 0.060° | 0.25° | 0.07° |
| 其中南北向 | 0.0035° | 0.0018° | 0.18° | 0.05° |

- 月球：验收条款是小于 1°，实测最大 0.0069°。原来的临时模型让月球 +X 轴始终对准地球，没有天平动，所以误差达到 9.6°。
- 地球：剩下的 0.076° 全在东西向。IAU_EARTH 文本模型按 TDB 均匀自转，不含 UT1，也不含岁差和章动，Codex 的 P2 文档写明了这个边界。测试把地球的上限定为 0.1°，防止退化。

## 截图（同一机位、同一时刻）

- 默认轨迹（Artemis 演示），起始时刻 TDB 721879253 s（2022-11-16 13:59:44 UTC）。
- 1440×900，无头 Edge，DE440 已加载。
- 改动前为 C1 提交（b321edd5）：DE440 位置 + 临时朝向。

| 视点 | 改动前 | 改动后 |
| --- | --- | --- |
| 月球，9000 km（`before-moon.png` / `after-moon.png`） | 月面正对地球的点在 (0°, 0°) | 月面整体转了 7.73°，正对地球的点移到 (3.73° W, 6.72° S)，环形山位置明显不同；横幅写明 PCK00011 及误差 |
| 地球，30000 km（`before-earth.png` / `after-earth.png`） | 临时自转角 | 只差 0.15°，这个距离下看不出来 |

PNG 被忽略规则排除，没有入库。同名 JSON 记录了相机位姿和这一帧的 float64 状态，可以核对两组截图用的是同一机位、同一时刻。

## 验证

- `npx vitest run kerrReference app/components/flight app/lib/astro app/lib/flight app/workers/de440`：29 个文件、170 个测试全部通过。
- 新增的真实内核测试在内核文件不存在时会跳过，本机已确认确实在跑。
- `tsc` 对改动文件无新错误；eslint 对 `app/components/flight` 和两个新脚本无报错。

## 复现

```bash
npx tsx scripts/flight/fetch-horizons-sub-points.mts
```

```bash
npx tsx scripts/flight/sub-point-error.mts
```

```bash
PW_CHANNEL=msedge npx tsx scripts/flight/screenshot-flight.mts docs/handoff/screenshots/c2/after-moon.png http://127.0.0.1:3002/flight 0 --focus moon
```

- 第一条会查询 JPL Horizons，只读。
- 截图需要开发服务器 `next-dev-3002`；截地球时把 `--focus` 换成 `earth`。

## 精度边界与后续

- 月球用的是 IAU 文本模型，其中的天平动项属于该模型本身，不是二进制 PCK 的物理天平动。对 MOON_ME 实测 0.007°，在 `/flight` 的任何距离上都看不出来。
- 地球不含 UT1、极移、岁差和章动，误差在 0.08° 以内。如果以后要做地面站级的近景，需要另接 EOP 数据，这是 Codex 线的事。
- 临时星历模式（DE440 加载失败，或使用 `?ephemeris=provisional`）下，月球仍然没有天平动，横幅已注明。
