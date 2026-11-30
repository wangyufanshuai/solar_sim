# F4 回放进出影事件

2026-11-18。F4 的三个实际回放窗口已发布有限太阳圆盘的推导事件。照明模型为球形地球、球形太阳、几何同历元 ICRF/TDB。地球和太阳半径分别取 6,378.137 km 和 695,700 km。

## 接入

事件在仓库的 `scripts/fixtures/f4-eclipse-events.json`，按 `missions.issOem.result`、`missions.issTle.result` 和 `missions.starlinkTle.result` 取用。结果包含 `initialPhase`、`finalPhase`、`events` 及 `contacts`。在回放起点继承初始照明状态。事件时刻使用原始 TDB 秒，并显示“推导”和边界类型。半影外接触表示日面开始被遮挡或恢复完整，本影边界表示日面完全被遮挡或开始恢复。相切和搜索边缘在 `contacts` 中单列。

发布时对回放的 ICRF 节点做三次 Hermite 插值，三组分别为 31、121 和 361 个位置／速度节点。用 Claude 的回放适配器只读核对，样本数量和起止 TDB 严格匹配，三组弧段均通过其三次插值一致性检查。运行时需要重算时调用 `deriveReplayEclipseEvents(replay, evaluator, options)`。任意源段的导入层入口为 `deriveMissionEclipseEvents`。

## 参考验收

| 回放 | 窗口 | 事件总数 | 起始 → 结束 | 对同球模型最大时差 |
| --- | ---: | ---: | --- | ---: |
| ISS OEM | 2 h | 6 | 日照 → 本影 | 0.848 ms |
| ISS TLE | 2 h | 6 | 日照 → 本影 | 0.908 ms |
| Starlink 44714 | 6 h | 16 | 本影 → 本影 | 0.888 ms |

CSPICE N0067 将相同回放节点写为临时 SPK Type 13 三次 Hermite 弧，用 1 s 搜索步长运行 `gfoclt_c` ANY/FULL。三组的边界顺序、进出方向及起终照明状态一致。逐事件有符号时差见夹具。换用 PCK00011 地球椭球后，时刻位移最大约 5.30 s。上述毫秒量级衡量同轨迹、同半径、同几何模型的实现差。真实轨道源误差及太阳光行时另属物理模型范围。[NAIF gfoclt_c](https://naif.jpl.nasa.gov/pub/naif/toolkit_docs/C/cspice/gfoclt_c.html) · [NAIF SPK Type 13](https://naif.jpl.nasa.gov/pub/naif/toolkit_docs/C/cspice/spkw13_c.html)

扫描以每小段至多有一个相关极值为前提。对同号区间搜索极值，再按边界函数的符号求根。极值与接触角之差在角容差内时报告相切。定向测试覆盖偏离中点的 0.4 s 短事件、相切、恰在采样点的根、窗口边缘、分段缺口和 TDB 双精度的分辨率。

使用现有 DE440s、CSPICE DLL 与 PCK，执行 `node node_modules/tsx/dist/cli.mjs scripts/validate-f4-eclipse-events.mts` 重建夹具。早期 48 h ISS OEM 和月球观测者诊断保存在 Git 历史中。
