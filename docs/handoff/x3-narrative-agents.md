# X3-c 三文明叙事 agent

种子 `20261119`，窗口 0–32 儒略年，步长 2 年，17 帧。三个文明每步各提议一次。同一份 X2 气候和因果规则分别跑脚本版、提供者版。模拟器在每回合等待该文明的回复，再交给 X3-a。下一回合只读更新后的局部状态和已送达信号。

## 交给 X3-v

`loadFictionNarrativeDemo("deepseek")` 加载 [2026-11-21 实录](../../app/lib/fiction/fixtures/fiction-narrative-deepseek.json)，在浏览器读取也无需密钥。两条时间线分别使用 `scripted` 和 `model` 的 `log.entries`、`snapshots`、`events` 与 `statistics`。用 `civilizationId` 和 `tick` 对齐 `providerTurns` 中的提示词哈希、模型和原始回复。

| 运行 | 提议 | 拒绝 | 拒绝比例 | 输入 tokens | 输出 tokens |
| --- | ---: | ---: | ---: | ---: | ---: |
| 确定性脚本 | 48 | 0 | 0% | 0 | 0 |
| DeepSeek Flash | 48 | 0 | 0% | 14,602 | 1,310 |

三文明各跑 16 回合，拒绝原因分布均为空。旱海总用量 6,889 tokens，源 A 为 4,060，源 B 为 4,963。脚本提议了 33 次研究、9 次广播、6 次静默。实录提议了 42 次研究、6 次广播。DeepSeek 共用 15,912 tokens，占本次运行上限的 0.80%。

实录 48 个请求与 SQLite 账本逐条核对一致。独立重放在禁用网络的进程里复算了 48 个提示词哈希、17 帧、事件流和飞船终态。Fiction、API 路由和 Kerr 参考回归共 65/65 通过。定向类型检查通过，全仓原有 29 条 `app/` 诊断一致。夹具 SHA-256 为 `344274f7711d35eb4d2560e0183efc0906f408417b8cc2d49d4e8bdbeb1bf6b1`。

`loadFictionNarrativeDemo()` 仍是模拟夹具，便于验证拒绝状态。3/48 次提议被 X3-a 拒绝，原因各为一次信号尚未送达、飞船归属不符、引用不可见观测。记录的 8,428 tokens 为模拟用量。X3-a 原夹具保留 17 帧及七个拒绝样例，5,001 帧脚本结果与 X2 完整匹配。

## 本地复跑

```powershell
node --import tsx scripts/run-x3-narrative.mts --replay app/lib/fiction/fixtures/fiction-narrative-deepseek.json
node --env-file=.env.local --import tsx scripts/run-x3-narrative.mts --smoke
node --env-file=.env.local --import tsx scripts/run-x3-narrative.mts --live output/fiction-agent/deepseek-comparison.json
```

首条命令离线复跑交付夹具。后两条分别发起一次真实冒烟和一次新的三文明录制，使用本机密钥。冒烟最多生成 256 tokens，验收上限 100,000 tokens。三文明比较限 2,000,000 tokens，录制写入 `output/fiction-agent/`。

中断后用原输出路径、模型和 SQLite 账本重跑同一条命令。已结算回合复用原回复，尚未发出的回合继续调用。如果账本保留了用量未知的请求，程序返回 `request-unsettled` 并保留原预留额度。已有输出会在发请求前被识别，新输出通过逐帧重放后一次发布。

用模拟传输在第 8 次结算后强制退出。重启后只调用余下 40 个回合，同一运行的账本为 48 条、共 5,760 个模拟 tokens。录制的 17 帧离线重放通过，重放期间发出 0 次网络请求。已有输出的测试也发出 0 次请求。并发发布测试保留了先写入的文件，临时文件已清除。
