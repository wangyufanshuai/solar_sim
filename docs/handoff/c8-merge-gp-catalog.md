# C8：合并 Codex GP 星链目录（2026-11-18）

路线图：F4 的画面侧准备（`claude-next-plan.md` “2026-11-18 之后”表的 C8）。验收：flight / astro 测试与 `validate-gp-catalog.mts` 通过；dev 下清单 200、10,605 条状态。

## 合并

`codex/f1-time-scales` 的 95c151b1，合并提交 7e29a238，无冲突，没有改 Claude 的组件。接口说明见 Codex 的 `f4-gp-catalog.md`：
- `createGpCatalogWorkerService(manifestUrl)` → `service.loaded`（对象元数据）→ `service.sample({tdb, catalogIds})`：返回地心 ICRF 的 Float64 状态（km、km/s），以及每颗卫星的 `status`（0 有效、1 过期、2 传播失败）。用完调用 `dispose()`。
- `/api/ephemeris/gp-catalog/[file]`：只在开发环境、并且设了 `SOLAR_SIM_GP_CATALOG_DIR` 时提供文件；生产环境用静态资产源上的 manifest URL。
- `sha256Hex` 从 `de440Asset.ts` 移到 `app/lib/astro/sha256.ts`，原位置重新导出，调用方不用改。

## 本地开发

`.claude/launch.json` 的 `next-dev-3002` 入口加了下面这个环境变量。这个文件不入库，换机器要自己加：

```
SOLAR_SIM_GP_CATALOG_DIR=D:\SolarSimData\missions\gp\tle-2026-11-17-013e3c562894
```

## 验证

- `npx vitest run app/components/flight app/lib/flight app/lib/astro app/workers`：40 个文件、325 项通过。`kerrReference`：23 项通过。
- `node --expose-gc --import tsx scripts/validate-gp-catalog.mts <目录>`（Edge 157）：通过。
  - 10,605 颗对原 TLE 逐对象核对：最大位置差 0.925 mm，最大速度差 1.08e-9 km/s。
  - 浏览器与 Node 的最大位置差 5.0e-11 km。
  - 过期屏蔽、逆序选择、损坏快照拒收、同时刻重放一致，都通过。
  - 读取并校验清单 + 建 worker：424 ms。

  | 对象数 | worker 往返中位数 | 最大 | 每帧传输 |
  | ---: | ---: | ---: | ---: |
  | 500 | 0.85 ms | 1.5 ms | 27,000 B |
  | 2,000 | 1.90 ms | 2.6 ms | 108,000 B |
  | 10,605 | 6.55 ms | 8.2 ms | 572,670 B |

  报告 JSON 已还原为 Codex 的版本。
- 3002 开发服务：
  - `manifest.json` 返回 200；`starlink.json` 返回 200，4,496,877 字节，SHA-256 与清单一致；
  - 未登记的文件名返回 404；
  - `/flight` 返回 200，服务日志里没有编译错误。
- 全项目 `tsc`：`app/` 下 29 个错误，全部在早已存在的旧测试里（V6xx 等），合入的文件没有错误。

## 留给 P3-v

全目录每帧往返 6.5 ms，在 60 Hz 下可以隔帧取样，或者只在时间推进时取。帧时间要在画面接入后实测，Codex 没有测渲染。
