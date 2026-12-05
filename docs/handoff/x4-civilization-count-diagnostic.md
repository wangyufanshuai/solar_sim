# X4-b 离散动作计数诊断

本诊断复用 X4-b 的规则、64 AU 气候输入、种子前缀和 50 年检查点，对 2,000 个种子串行分派给两个 worker。每个种子只保留 201 个检查点的摘要，三类动作分别按文明和检查点形成 1,809 个计数分布，每个分布比较 p10、中位数和 p90，共 5,427 个分位点。

## 分位数定义

原 X4 报告使用线性分位数。

```text
index = p × (n − 1)
value = sorted[floor(index)] 与 sorted[ceil(index)] 之间线性插值
```

这一定义会产生小数动作次数。诊断同时使用经验最近秩分位数。

```text
rank = ceil(p × n)
value = sorted[rank − 1]
```

最近秩结果始终来自观测到的整数动作次数。实现和单元测试在 `app/lib/fiction/sim/fictionCivilizationStatistics.ts` 与同名测试中，运行脚本为 `scripts/validate-x4-civilization-convergence.mts`。

## 结果

| 比较 | 方法 | 超差分位点 | 涉及路径 | 最大绝对差 |
| --- | --- | ---: | ---: | ---: |
| 500 → 1,000 | 线性 | 286 | 209 | 4 |
| 500 → 1,000 | 最近秩 | 260 | 196 | 4 |
| 1,000 → 2,000 | 线性 | 6 | 5 | 2 |
| 1,000 → 2,000 | 最近秩 | 3 | 3 | 2 |
| 500 → 2,000 | 线性 | 306 | 199 | 5 |
| 500 → 2,000 | 最近秩 | 281 | 192 | 5 |

线性结果与 `x4-civilization-ensemble-report.json` 的 286、6、306 个超差分位点逐项复现。最近秩分位数减少了部分由插值产生的分数差异，仍留下 1,000→2,000 的 3 个超差分位点，最大差为 2 次动作。集合计数的严格判据继续记录为未通过，连续量的 <5% 判据保持通过。

## 运行收据

- 种子：`20261119` 至 `20263118`
- 窗口：`0…10000` 儒略年
- 检查点：201 个，间隔 50 年
- worker：2
- 峰值 RSS：553.816 MiB
- 墙钟：131.133 秒
- 输出：`x4-civilization-count-diagnostic.json`

复跑命令如下。

```powershell
node --import tsx scripts/validate-x4-civilization-convergence.mts --seeds 2000 --workers 2
node node_modules/vitest/vitest.mjs run app/lib/fiction/sim/fictionCivilizationStatistics.test.ts
```

原 X4 页面夹具和原始收敛报告没有因本诊断改变。页面继续读取 1,000 种子夹具，统计结果仍明确区分连续量通过与离散计数未通过。
