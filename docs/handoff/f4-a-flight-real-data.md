# F4-a：/flight 接入真实数据（ISS · OEM 与 TLE）

日期：2026-11-17。分支：`claude/f1-flight-visuals-a9-candidate`。路线图项：F4（Claude 侧）。

## 做了什么

1. 合并 Codex 的 F4 导入层：`codex/f1-time-scales`（e4e734ec）合入本分支，合并提交是 371143c3，没有冲突。它带来 `importMission`、`createMissionReplay`、OEM/Horizons/TLE 解析器、TEME/EME2000 → ICRF 转换和夹具。合并后相关测试 85 项全部通过。
2. /flight 轨迹菜单新增两项：
   - **ISS · OEM（NASA 真实数据）**：`?traj=iss-oem`。数据是 `scripts/fixtures/iss-oem-excerpt.txt`，即 NASA/JSC TOPO 的 ISS OEM 前 31 个状态，4 分钟一个，共 2 小时。按源历元逐点读入，不平滑。
   - **ISS · TLE（CelesTrak，SGP4）**：`?traj=iss-tle`。数据是 `scripts/fixtures/mission-catalog.tle` 中的 NORAD 25544，用 SGP4 每 60 s 推算一次，时间段与 OEM 相同。
   - 位置和速度全部来自 Codex 的导入层，Claude 侧不改任何数值。适配代码在 `app/components/flight/missionReplays.ts`。
3. 新增来源面板（左栏“数据来源”），内容如下：
   - 格式；
   - 来源文件和取得日期；
   - 原生坐标系 → ICRF，以及所用的转换模型；
   - 原生时间系统 → TDB；
   - 插值方式和采样数；
   - 质量、推力、姿态各自的状态：实测 / 模型值 / 源数据没有；
   - 导入层附带的说明。
4. 数据源切换：同一目标（ISS）的两个来源在面板里显示为 OEM / TLE 按钮。切换后停在同一时刻。
5. 按契约处理辅助数据：
   - TLE 没有质量和推力，OEM 没有推力，这些读数不显示。
   - OEM 的质量取自文件注释 `MASS=473406.50`，读数后标“（模型值）”。
6. 这两项不画 Orion 模型，只画位置标记，因为占位模型是 Orion，不是 ISS。同时去掉了近景、显示放大和演示推力三个选项，机组舱一行改为说明为什么不画模型。

## 对照与验收

| F4 退出标准 | 本阶段结果 |
| --- | --- |
| 轨迹点与源数据逐点比较 | `flightTrajectories.test.ts` 逐点比较：OEM 回放的 31 个样本都等于源状态经 `importedStateToIcrf` 转换的结果（同一历元，`toEqual` 严格相等）。TLE 回放的 121 个样本都等于导入层在相同历元的 SGP4 结果。 |
| 两个来源互相对照 | TLE 在 OEM 自己的 31 个源历元上推算，再与 OEM 比较（都已转到 ICRF）：最大 0.52 km，均方根 0.31 km。这是两个来源之差，不是任何一方的误差。页面面板上显示同一数字。12:10 UTC 时两个来源的画面位置相差 0.28 km（`f4-source-check.json`）。 |
| TLE/OEM 来源显示与契约一致 | `scripts/flight/f4-source-check.mts` 在无头 Edge 里检查了 9 项，全部通过：<br>• 切换后时刻不变；<br>• OEM 的质量标“模型值”；<br>• OEM 不显示推力；<br>• TLE 不显示质量和推力；<br>• 两项都不画模型；<br>• OEM 显示 EME2000/UTC，TLE 显示 TEME/UTC；<br>• TLE 显示逐点对照。 |
| fixture 与真实数据两种输入 | 本阶段只接了仓库内的夹具。夹具本身是真实数据的节选，未经改动。完整 OEM（5403 个状态）和完整星链目录在仓库外（`D:\SolarSimData\missions`），浏览器端怎么取还没定。 |
| 事件时刻对齐 | 未做。OEM 和 TLE 都没有事件。近地点和进出影事件等 Codex 交付。 |

页面的分段自洽检查（三次插值对重力）在两个回放上都没有直线段。OEM 最大残差比 0.008。

## 截图（同机位）

- 新入口（`docs/handoff/screenshots/f4/`）：`iss-oem.png`、`iss-tle.png`，时刻都是 12:10 UTC，机位是默认地球视点。
- 回归检查：
  - 改动前后用同一机位、同一时刻截图：`before-artemis-demo.png` / `after-artemis-demo.png`，`before-f3-finite-thrust.png` / `after-f3-finite-thrust.png`。
  - 整页逐像素比较，变化像素数为 0，两组都是。
- 默认时刻 12:30 时，ISS 在地球夜面的背后：轨迹被地球遮住，位置标记不做深度测试，所以单独露在外面。这是正确的画法，不是偏移。截图因此改用 12:10。

## 其他改动

- `next.config.mjs`：浏览器构建把 `satellite.js/dist/wasm/index.js` 换成空模块。satellite.js 7 的入口会转出它的多线程 WASM 版，那一版要 `node:module` / `node:worker_threads`，导致 /flight 编译失败。Codex 的 `tleImport.ts` 只用 JS 版 `sgp4` 和 `twoline2satrec`。**请 Codex 知悉**：如果以后要在浏览器里用 WASM 批量推算，这条别名要改。
- Juno 的 Horizons 夹具是日心数据，/flight 的场景是地心的，所以没有接入。等日心视图或任务回放包时再说。

## 验证命令

```
npx vitest run app/components/flight app/lib/flight app/lib/astro app/lib/kerr-v4/kerrReference.test.ts   # 27 文件 235 项通过
PW_CHANNEL=msedge npx tsx scripts/flight/f4-source-check.mts docs/handoff/screenshots/f4 http://127.0.0.1:3002
PW_CHANNEL=msedge npx tsx scripts/kerr-v4/validate.mts   # 跑完后 git checkout 其 GPU 结果 JSON
```

## 下一步

- F4-b：ISS 与星链多轨迹和密度控制。需要和 Codex 定完整星链目录（1.78 MB TLE）在浏览器端怎么提供。
- F4-c：发射、分离、地月转移、返回镜头。等 Codex 的回放包和带容差的事件。
