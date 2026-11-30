# F10 本地生产候选验收

2026-11-29。构建源码提交为 `bab32d22dada2f61ef2dc6dfea8e33afbdbcdf1d`，Build ID 为 `d0fY_9p8R2aTI-7CmgK2h`。使用独立干净检出和实体依赖目录，按 `standalone-full` 配置构建。Webpack 编译、TypeScript、20 个静态页生成和 standalone 打包均通过。飞行定向回归 184/184。

## 运行时资源

`/flight` 与 `/flight/earth-moon` 会请求 `/textures/planets/earth.jpg`。无本地资源时，此前的 clean checkout 会在两页各报两次加载错误。仓库里的 `public/atlas-lite/textures/planets/earth.jpg` 与两个已有工作树各自的同名资产逐字节相同。实际验收时在候选工作树补入了该已存在的资产，未重新编译。取自跟踪文件的 JPG 为 463,087 字节，SHA-256 为 `767ee1dc6eb3802699bfccf6f264880f8acd0b80de3191cd24984fe279b07b7c`。后续的启动脚本提交 `6d2f07ef` 会自动补齐该文件，若已有正式贴图则沿用。空目录和已有文件两种启动模式均单独复验。移出手工补入的副本后，用该启动脚本运行同一构建，地球资源返回 HTTP 200，字节数与 SHA-256 一致。390 × 844 触屏的 DE440s 测试再次通过。

DE440s 继续从仓库外以只读方式提供。可核对的本机内核 SHA-256、配置和响应见 [P1 生产星历契约](p1-de440-production.md)。

| 状态 | HTTP | 默认页读取结果 | 默认页显示星历来源 |
| --- | ---: | --- | ---: |
| 同源内核已挂载，桌面 | 200 | DE440 · de440s-2020-12-21 | 2,349 ms |
| 同源内核已挂载，390 × 844 触屏 | 200 | DE440 · de440s-2020-12-21 | 2,338 ms |
| 生产开关关闭，桌面 | 404 | 临时星历，带降级说明 | 828 ms |
| 开关开启但文件缺失，桌面 | 404 | 临时星历，带降级说明 | 1,115 ms |

以上四次强制临时模式的内核请求数均为零。时间为本机 Edge 158.0.4370.45 的单次结果，触屏是模拟视口。

## 页面和数据证据

- 12 条路由 × 2 种视口全部返回 HTTP 200。页面错误、控制台错误、资源 404、横向溢出均为零。
- 地月自由返回的 24 个标记反投影最大差为 0.2592 px，五个事件逐项一致。
- 地火页的 17 个标记反投影最大差为 0.1119 px，七个事件与五个 B 平面字段逐项一致，256 条散布样本可读。
- Orion 地月数据文件从本机 standalone 返回 200 和 1,022,336 字节。读取器复验 18,256 个时刻及矢量原样保存。该构建的地月任务选择包含自由返回，Orion 页面接线另交 Claude。
- 构建中扫描到 0 个环境文件与 0 个 DeepSeek 密钥形状匹配。该检查范围是 standalone、静态文件和 server 输出。

本机产物和独立验收材料分别放在 `D:/CodexWorktrees/solar-f10-candidate-bab32d22/.next-atlas-f10-candidate` 与 `D:/CodexWorktrees/solar-f10-candidate-bab32d22-evidence`。矩阵详表为 `routes-with-release-assets/rc-route-shots.json`，浏览器专项位于 `earth-moon/`、`mars/`。如需验证包含 F10-b 至 F10-e 的版本，应以整合后的源码提交重新冻结候选。此记录涵盖本机验证。
