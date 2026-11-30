# E1 本地生产构建

使用仓库的 `standalone-full` 发布档构建并在本机启动。裸 `next build` 把历史研究路由也编译入图，两次在 4,352／5,888 MiB Node 堆上限触发 OOM。仓库发布构建器临时移开 58 个历史页面和 202 个版本证据路由并原样恢复。第一次正式编译发现 `/api/atlas/mainline-a-web-readiness` 暴露了非 HTTP 框架导出，改为只从该路由导出 GET 和 Next 配置。200、503 两种响应均从 GET 入口复验。

## 复建与回滚

在 Codex 独立工作树启动 PowerShell。令 `DEEPSEEK_API_KEY` 为空字符串以覆盖本地环境文件。生产构建只需要已有依赖和已知本地资源。

```powershell
$env:DEEPSEEK_API_KEY=''
$env:ATLAS_BUILD_CPUS='1'
$env:ATLAS_NODE_HEAP_MB='5120'
$env:ATLAS_MAINLINE_A_PRESERVED_BUILD='1'
$env:ATLAS_MAINLINE_A_DISK_CACHE='off'
$env:NEXT_TELEMETRY_DISABLED='1'
$env:NEXT_PUBLIC_EPHEMERIS_URL='/api/ephemeris/de440s'
$env:NEXT_PUBLIC_GP_CATALOG_URL='/data/flight-rc/manifest.json'
npm run build:atlas:standalone:current
```

当前槽为 `.next-atlas-standalone-current`。脚本的 `--rotate` 将上一份可用构建移入 `.next-atlas-standalone-previous`。想回滚时停止自己启动的实例，用 `scripts/start-atlas-standalone.mjs --dist-dir .next-atlas-standalone-previous --hostname 127.0.0.1 --port 3002` 启动旧构建。需要保留该构建编译时的公开资产 URL 和相应的本地内容包。读取 `BUILD_ID` 核对启动版本。

本地服务可通过 `SOLAR_SIM_SERVE_EPHEMERIS=1` 和 `SOLAR_SIM_EPHEMERIS_DIR` 启用已有 DE440s。星链清单与 `starlink.json` 作为一组放入 standalone 自己的 `public/data/flight-rc/`。启动前确认目的目录在构建槽中，且其父目录不是指向仓库的 junction。生产 GP 开发路由仍返回 404。内容包根通过 `ATLAS_LOCAL_ASSET_PACK_ROOT` 指定，用 `off` 复验缺包。正式部署的 CDN 地址应在构建时填写。

## 实测

- 无数据、配置数据两档均检查首页、飞行三个页面、Kerr 工作台和科幻三个页面共八个 HTTP 路由，均返回 200。浏览器回放点击三轮并切换模拟记录，模型请求为 0。生产 `POST /api/fiction/agent` 返回 404 和 `local-demo-only`。
- 缺数据时 `/flight` 显示临时星历，GP 目录明确报告加载失败，内容包接口返回 404。配置后 DE440s 和星链目录通过浏览器校验，目录可切换全部 10,605 颗，内容包列表 7 项。
- DE440s 32,726,016 字节，本地缓存 `private, max-age=3600`。星链清单 538 字节，原始快照 4,496,877 字节，静态响应 `public, max-age=0`。深空包的 1K ICRS 天空图返回 200、90,791 字节，缓存 `public, max-age=31536000, immutable`。
- 未挂载资源的 standalone 为 176,055,397 字节，另需 17,427,586 字节的 Next 静态文件。原 `server/` 产物为 8,424,918 字节，已含于 standalone 追踪副本，不能再加一次。独立内容包约 857.5 MiB。扫描 standalone、server 和 static 文件得到 0 个环境文件、0 个匹配本机密钥的文件。扫描程序只在本机比较字节。
- 构建与启动均使用仓库的 Windows standalone 工具。浏览器连接本机并屏蔽外部请求。完整数字见 [生产复验回执](c14-production.json)。

## 内容包完整性收尾

逐文件核对已归档的内容包时发现，core、spacecraft 和 science-fixtures 的 14 个 JSON 哈希或字节数不一致。用仓库打包器在隔离的输出目录重新生成当前源数据，用重建的散列核对每条修正。13 个负载已经与仓库当前源相同，只更新清单。过期的 `planet-textures-v2.json` 在包中改用当前 `public/data` 的同名文件，和页面先前降级时请求的文件一致。

七包内全部 801 个负载通过实际 SHA-256、字节数和路径校验，共 898,949,140 字节。深空包的 77 个原文件照常打包。修正后航天器清单 HTTP 200，Orion 胶囊 932,056 字节的既有模型通过浏览器资产入口。用同一原件跑本地模型测试 6/6，包括从文件构造几何和拒绝单字节篡改。[逐项回执](c14-content-packs.json)

## 最终候选和旧槽回滚

`26a30ce3` 经 `standalone-full` 构建得到 `OOmIvga247lSxIwn8DiT7`。启动前扫描 standalone、server 和 static，环境文件和本机 DeepSeek 密钥字节匹配均为 0。修正后的启动器从构建元数据读取 Next 实际使用的内层目录。外层从 current 轮转为 previous 时，内层仍保留构建时的目录名。修复前旧槽首页返回 200，首页引用的 8 个 CSS 和 JS 全为 404。

| 启动槽 | 构建 ID | 首页 | 首页引用的 CSS 和 JS |
| --- | --- | ---: | --- |
| current | `OOmIvga247lSxIwn8DiT7` | 200 | 8/8 返回 200，各文件 SHA-256 与当前槽一致 |
| previous | `w95OpmRw0TGTlu1j94er3` | 200 | 8/8 返回 200，各文件 SHA-256 与旧槽一致 |

在当前槽重跑缺数据和配置数据两档。两档八个页面均返回 200，浏览器未捕获未处理的页面错误，生产 agent POST 均为 404，离线回放均发出 0 次模型请求。缺数据档显示临时星历、GP 加载失败和 Orion 占位。配置档验证 DE440s、10,605 颗星链、七个内容包及 Orion 原件。

启动前 standalone 为 934,571,691 字节，其中 `output/` 占 758,271,232 字节，主要是本轮内容包重建的临时副本。`docs/` 占 116,074,533 字节。另有 17,428,782 字节的 Next 静态文件。生产验收从 `dist/content-packs` 读取独立的内容包。[最终生产与回滚回执](c14-production-final.json)
