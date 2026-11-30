# F5 按格点精化 worker 交接

2026-11-18。F5 精化已通过真实 Edge module worker 验收，入口为 `createLambertRefinementWorkerService` 和 `earthMarsRefinementJob`。

## 接入 /flight/windows

1. 从已校验的 DE440 资产获取字节，用 `createLambertRefinementWorkerService(bytes, grid.kernelRevision)` 创建服务。
2. 选中后用 `earthMarsRefinementJob(cell.index, {departureTdb, arrivalTdb})` 构造请求。两个 TDB 时刻取源格点，或从同一对 UTC 字面量经 F1 时标转换得到。
3. 调用 `service.refine(job, {signal})`，并按响应的 `cellIndex`、`requestId` 与当前选择绑定结果。选中另一个格点会终止在途 worker。显式取消可用 `AbortController`，被取消的 Promise 抛 `LambertRefinementCancelledError`。组件卸载时调用 `dispose()`。

响应带 `cellIndex`、出发 TDB、真实 TDB 飞行秒数、内核 revision 与 `cacheHit`。状态为 `converged`、`not-converged`、`no-lambert-solution` 或 `error`。只有收敛结果可作为精化弧显示。耗尽迭代的结果可携带端点残差诊断。4 项内存缓存绑定完整格点、内核和求解参数，并在 worker 重建后保留。缓存与服务实例一起释放。

热力图读取重算的日心初筛 C3，精化 C3 和两端 v∞ 从 `LambertRefinementResult` 读出。精化结果沿用 DE440 日心摄动与地球／火星 SOI 排除近似。端点残差的字段是 `arrivalPositionErrorKm`。它衡量积分终点与模型目标的位置差，整段精度要用独立参考轨迹评估。

## 验收

出发日为 2028-11-30。实测 worker 请求约 3.5–3.7 s，重复命中缓存时无需发 worker 消息。

| 飞行时间 | 到达位置残差 | Node 对照的最大位置差 |
| --- | ---: | ---: |
| 310 d | 1.416 m | 0 m |
| 320 d | 1.946 m | 0.059 m |
| 330 d | 2.072 m | 0 m |

初筛 C3 与日心网格最大差 1.32e-13 km²/s²。逐点比较三条位置和速度弧，最大速度差 6.43e-12 km/s。1 s 地火转移返回当前零圈解算范围内的 `no-lambert-solution`。把修正次数设为 0 返回 `not-converged`。显式中止与选中新格点各终止一次实际 worker，之后重新加载内核完成当前格点。采用这一机器的 Edge，结果见 `f5-refinement-worker-validation.json`。

复跑入口为 `node node_modules/tsx/dist/cli.mjs scripts/validate-lambert-worker.mts`。日心网格差异和独立 RK4 对照见 `f5-earth-mars-grid.md`。
