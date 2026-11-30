# X3-b DeepSeek 服务端接入

`POST /api/fiction/agent` 在本地 Next 开发服务接收 `{ civilizationId, tick }`。种子、文明初态、气候和已送达信号由服务端复算。模型只收到该回合的局部观测、自身资源与飞船。回复进入 X3-a 校验后返回动作、拒绝原因和 token 计数。缺密钥时返回 HTTP 503，浏览器跨源请求返回 403。

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| `DEEPSEEK_API_KEY` | 无 | 从本机 `.env.local` 注入服务端 |
| `DEEPSEEK_MODEL` | `deepseek-flash` | 可切 `deepseek-v4-pro`，支持官方 Flash 旧别名 `deepseek-v4-flash` |
| `DEEPSEEK_MAX_OUTPUT_TOKENS` | 768 | 每次生成的输出上限 |
| `SOLAR_SIM_AGENT_LEDGER_PATH` | `output/fiction-agent/deepseek.sqlite` | 本地 SQLite 账本，路由与命令行共用 |

模型走官方 Chat Completions 文本接口，开启 JSON 输出、关闭 thinking。事务中先按当前官方 1M 上下文预留 1,048,576 tokens，再发请求。返回时用 `usage` 里的输入和输出总量结算。UTC 每自然月限 5,000,000,000、每次运行限 2,000,000。超限在调用前拒绝。全上下文预留是保守上界，用量接近上限时可能提前拒绝下一次。拿不到有效用量的请求保留预留额度，重启后也计入账本。记录包括实际和请求模型名、系统与用户消息的联合 SHA-256、原始回复和用量，API 认证信息只放在请求头。[DeepSeek 模型文档](https://api-docs.deepseek.com/quick_start/pricing/) · [Chat Completions](https://api-docs.deepseek.com/api/create-chat-completion/)

账本在同一事务内核对请求 ID、运行 ID、模型、提示词哈希和预留额度。相同请求已结算时可跨进程、跨月直接读取原回复和原用量。请求身份冲突或已有同 ID 请求尚未结算时返回 409，未结算请求继续占用预留额度。

两条 SQLite 连接的并发预留、跨月运行上限、重启持久化、未知用量留存、无网络重放和可信观测均已通过自动化测试。3002 的本地 HTTP 请求实测返回 `503 deepseek-api-key-missing`。单回合接口和回放共用 65,536 个 UTF-16 码元的提议上限，超过上限沿用 `invalid-json-or-schema`。模拟请求还验证了未送达信号在服务端被物理规则拒绝，输入 120、输出 24 个模拟 tokens 进入 SQLite。2026-11-21 通过一次 `deepseek-flash` 真实冒烟。SQLite 结算输入 274、输出 14，共 288 tokens，低于 100,000 的验收上限。三文明实录另外结算 15,912 tokens。复验入口见 [X3-c 交接](x3-narrative-agents.md)。
