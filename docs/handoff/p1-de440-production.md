# P1 生产 DE440 资产加载

2026-11-17。

## Standalone 首发配置

首发提供正式 DE440s。现有 standalone 包在构建时使用同源的 `/api/ephemeris/de440s`，启动时从仓库外挂载已批准的内核目录。部署配置在本机验证，开启开关后无需重建同源包。将内核目录作为只读数据挂载，仍由浏览器核对长度和 SHA-256 后交给 worker。

```powershell
$env:SOLAR_SIM_SERVE_EPHEMERIS = '1'
$env:SOLAR_SIM_EPHEMERIS_DIR = 'D:/SolarSimData/ephemeris'
node scripts/start-atlas-standalone.mjs --dist-dir .next-atlas-standalone-current --hostname 127.0.0.1 --port 3002
```

构建时的 `NEXT_PUBLIC_EPHEMERIS_URL` 保持同源路由或留空用默认值。今后若改用 CDN，再在构建时填写版本化的完整 URL，沿用下面的资产契约。

实测使用 D 盘现有的生产槽，BUILD_ID `Fy6E0cQN9MQlN6FJnG2ly`，Edge 158.0.4370.45。每档还单独访问一次强制临时星历，共六次页面验证。

| 启动状态 | 内核 HTTP | 默认 /flight |
| --- | ---: | --- |
| 开关开启且挂载目录 | 200 | `DE440 · de440s-2020-12-21` |
| 开关关闭 | 404 | 临时星历并显示生产配置原因 |
| 开关开启且缺少目录 | 404 | 临时星历并显示缺少内核目录 |

200 返回 32,726,016 字节的 `application/octet-stream`，SHA-256 为 `c1c7feeab882263fc493a9d5a5b2ddd71b54826cdf65d8d17a76126b260a49f2`，缓存为 `private, max-age=3600`。三档均可用 `?ephemeris=provisional` 跳过，内核请求计数为 0。

```powershell
node --import tsx scripts/validate-production-ephemeris.mts http://127.0.0.1:3002 ready
# 重新启动服务改变环境变量后，分别传 disabled 或 missing。
```

## CDN 配置

CDN 或对象存储使用版本化路径提供完整的 de440s.bsp。32,726,016 字节由浏览器单独下载，首次校验后交给 module worker，HTTP cache 负责后续复用。

HTTP Range 暂不作为第一版方案。SPK 的时间窗需要 DAF 目录、Type 2 记录和参考中心链，任意字节范围不能保证拿到完整可求值窗口。移动端如果需要更小首包，再制作带索引的预打包窗口资产。

## 资产契约

`app/lib/astro/de440Asset.ts` 提供：

- `DE440S_METADATA`，记录文件名、版本、大小、SHA-256、覆盖范围和 PCK 朝向版本。
- `de440Manifest(url)`，由部署配置注入 CDN URL。
- `loadDe440Asset()`，使用 `force-cache` 下载，检查 HTTP 状态、解码后大小和 SHA-256。
- `createDe440WorkerServiceFromManifest()`，校验完成后把 buffer 转移到已有 DE440 worker。

压缩传输允许 Content-Length 与解码后大小不同，最终以解码后的字节数和 SHA-256 为准。校验失败必须由调用方显示错误并退回临时星历，不能把损坏数据交给 SPK 解析器。

生产配置约定为 `NEXT_PUBLIC_EPHEMERIS_URL`，具体页面接线由 Claude 侧的 `/flight` provider 完成。开发环境仍可由 `SOLAR_SIM_EPHEMERIS_DIR` 生成或读取本地 manifest。

## 验收

- loader 单测覆盖缓存模式、正常加载、压缩传输、HTTP 错误、大小错误和 hash 错误。
- 实际 module worker 的并发窗口、buffer 转移和本地求值验收见 `f2-worker-validation.json`。
- 生产页面仍保留 `?ephemeris=provisional`，可在同一机位做对照。
