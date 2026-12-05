# A11 开发用起始历元

2026-12-04 Claude 交接的第 2 项。首页开发服务可固定时间初始化，供土星环侧向和全月食的同机位截取。

```powershell
$env:SOLAR_SIM_EPHEMERIS_DIR = 'D:/SolarSimData/ephemeris'
$env:ATLAS_LOCAL_ASSET_PACK_ROOT = 'D:/CodexWorktrees/solar-f0-f2-contract/next-web/dist/content-packs'
node node_modules/next/dist/bin/next dev --webpack --hostname 127.0.0.1 --port 3002
```

- `/?epoch=2024-12-15` 采用 2024-12-15 的 UTC 午夜。
- `/?epoch=2025-03-14T06:58:41Z` 采用 NASA 月食表食甚时标的民用 UTC 表达，用于对照画面。
- `/?epoch=J2000` 采用 TDB J2000 的 0 秒，显式从 DE440s 取初态。

成功时，第一张物理画面停在指定历元，点击播放后从该初态积分。无参数使用常规 J2000 夹具。非法日期、越过 DE440s 的覆盖范围或者无法取得已校验内核时，控制台给出原因并从原 J2000 夹具启动。这个入口只在 `next dev` 中启用。原有固定 J2000 验收视图优先。

## DE440s 对照

| UTC 查询值 | 运行时状态位置上限 | 速度上限 |
| --- | ---: | ---: |
| 2000-01-21 | 0.822 mm | 1.63 × 10⁻¹⁴ km/s |
| 2024-12-15 | 1.909 mm | 9.19 × 10⁻¹⁵ km/s |
| 2025-03-14T06:58:41Z | 1.431 mm | 8.91 × 10⁻¹⁵ km/s |

使用独立 CSPICE `spkgeo_c` 对同一 DE440s 内核做日心 ECLIPJ2000 几何对照。动态初态从太阳、水星、金星、地球、月球的实体中心和火星至冥王星的六个系统质心得到。六个外部系统把行星及卫星的原 J2000 相对构型平移到正确质心。那些卫星的相位和未覆盖的小天体仍是近似，适用范围是固定历元画面和短预览。[逐目标误差及覆盖列表](initial-epoch-validation.json)

```powershell
node --import tsx scripts/validate-initial-epoch.mts --check
```

## 浏览器验收

在本地 Edge 中，三个指定历元的 Worker 首帧均与查询对应的 TDB 历元一致。禁用 SharedArrayBuffer 后，月食仍由主线程从相同历元开始。每个用例连续采样 8 帧，时钟与位置时刻一致，均停留在初始历元。月球到地球的相对位置与 CSPICE 的最大差约 0.027 mm。

无查询参数时，开发模式的两次初始化消息均携带 J2000 默认配置且没有 DE440 请求。非法日期同样不请求内核。模拟内核 404 时，Worker 回到 J2000 并记录原因。画面验收使用的既有内容包可由上面的环境变量指定。
