# E1 C16 standalone 验收

日期：2026-11-25。工作树为 `codex/f1-time-scales`，候选构建运行在本机，不推送、不部署。

## 构建与密钥扫描

- C16 合并提交：`b39806e3`。
- 当前槽：`.next-atlas-standalone-current`，Build ID `Fy6E0cQN9MQlN6FJnG2ly`。
- 旧槽：`.next-atlas-standalone-previous`，Build ID `OOmIvga247lSxIwn8DiT7`。
- `standalone`、`server` 和 `static` 扫描：环境文件 0 个，本机 DeepSeek 密钥字节匹配 0 个。扫描只记录数量，没有把密钥写入日志。
- 当前槽与旧槽均可启动。旧槽首页引用的 8 个 CSS/JS 静态资源逐个返回 200，并与旧槽自身的 SHA-256 一致。

## 页面检查

`scripts/flight/rc-route-shots.mts` 的公开路由清单补齐为十个页面：`/`、`/downloads`、`/lab`、`/flight`、`/flight/windows`、`/flight/relativistic`、`/flight/gr`、`/fiction/hourglass`、`/fiction/signals`、`/fiction/agents`。

桌面 1440×900 与手机 390×844 各运行一遍，共 20 次导航。20/20 返回 HTTP 200，页面错误 0，控制台错误 0，横向溢出 0。缺数据启动档的 `/flight` 仅请求不到 `/api/ephemeris/de440s`，页面显示既有临时星历降级状态。配置数据档的 DE440 与星链内容包检查沿用 C14 的已验收回执。

回执目录为 `tmp/e1-c16-route-shots-10/`，构建扫描为 `tmp/e1-c16-artifacts.json`，启动记录为 `tmp/e1-c16-server.json`。

## 交接边界

本项只补充十页面路由检查和本地验收记录。生产部署、推送和内容包上传仍待用户决定。下一项进入 F7-c 地月 CR3BP，页面接入由 Claude 负责。
