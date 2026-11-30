# Codex 脚本类型验收

路线图工程收口。以沙漏窄屏提交 `35dcf565` 为基线，用项目配置运行 `node node_modules/typescript/bin/tsc --noEmit -p . --pretty false`。删前、删后分别指定独立的 `--tsBuildInfoFile`。

| 范围 | 改前 | 改后 |
| --- | ---: | ---: |
| `scripts/` 的项目诊断 | 13 | 0 |
| `app/` | 30 | 30 |
| 其他 | 0 | 0 |

修了八个 Codex 文件。范围包括本地证据解析、回放和打包脚本。其中结构化证据回放的两个属性读取改为生产对象里的 `reviewDecision` 与 `raw.sourceUrl`，并保留原有校验条件。`scripts/flight` 和 `scripts/fiction` 在这次项目编译的输出里没有诊断。两次全仓编译均因 `app/` 的原有问题退出 2，30 行诊断逐行一致。

Node 定向回归 72/91，Vitest 脚本审计 4/6。前后失败集合逐项相同。全量编译的原始输出和两种测试的前后报告保存在本机 `tmp/tsc-scripts-{before,after}.txt`、`tmp/typescripts-node-{before,after}.txt` 和 `tmp/typescripts-vitest-{before,after}.json`。
