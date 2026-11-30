# P3-v 星链回放专项复验

路线图 P3-v。复验使用本机 Edge、RTX 4060 D3D11、归档 GP 快照 `tle-2026-11-17-013e3c562894`，开发端口 3002。桌面固定地球焦点、30,000 km、回放 25%、1440×900、DPR 1。

| 原失败 | 根因与复验 |
| --- | --- |
| 天空贴图 404 | 三个 ICRS 等距柱状图此前没有入本地深空包。API 按 manifest 白名单提供文件，找不到条目后，浏览器又回退到本地缺失的 `/textures/sky/`。使用本机已有的 A9 原图补齐 1k、4k、8k 和包索引，各路径返回 HTTP 200，浏览器记录的包与回退请求错误都归零。 |
| 回投像素采样 | 检查脚本要求阈值以上的差分是完整的 2–3 px 矩形。A8 衍射 PSF 把亮点扩到周围，500 / 2,000 / 全部档分别有 171 / 251 / 41 个差分块超过 9 像素，三档被原筛法接受的样本均为 0。只在测试浏览器绕过 PSF 合成后，接受 172 / 251 / 40 个样本，最大偏差为 0.33555 / 0.34931 / 0.31156 px，均小于 0.5 px。 |
| 选星 | 旧脚本仅从已通过回投筛选的矩形取点击候选。三档都没有样本时，实际未尝试点击卫星。改为从当前暂停帧独立投影并筛出无遮挡的点。实点选中 NORAD 45746，显示 354.6 km，对 worker 球面高度 354.64726 km；随后点击空白处清除选中。 |

原脚本在此工作树重跑为 6/11。补齐内容包并独立验证点选后，正常着色为 9/12，新增的一项是显式记录选中后的高度检查。几何对照为 12/12。后者的回投结论对应测试浏览器绕过 PSF 的画面。正常画面的衍射光晕与此前一致，星链 worker、画面组件及共享后处理没有改动。

- [三次运行的测量数据](p3v-gp-diagnosis.json)
- [同机位截图 JPG，原包在左、补齐后在右](screenshots/p3v-diagnosis/starlink-before-after.jpg)
- 包里三张已有的 A9 JPEG 共 15,484,980 字节。比对了源图和包内 SHA-256，并用现有包路由实测了三个资源响应。构造包的资产来源与原有 A9 脚本相同，许可栏沿用深空包口径。
- 定向测试 27/27。

## 复跑

使用同一个本地 Next 开发实例，将 `SOLAR_SIM_GP_CATALOG_DIR` 指向已归档快照，`ATLAS_LOCAL_ASSET_PACK_ROOT` 指向 Codex 工作树的 `dist/content-packs`，`SOLAR_SIM_EPHEMERIS_DIR` 指向本机已有 DE440s。 `/flight` 还需要可用的本地地球纹理。此次从已有 core 包复制到忽略跟踪的 `public/textures/planets/earth.jpg`。

```powershell
$env:PW_CHANNEL='msedge'
node --import tsx scripts/flight/p3v-gp-cloud-check.mts output/playwright/p3v-diagnostic/pack
$env:P3V_BYPASS_PSF='1'
node --import tsx scripts/flight/p3v-gp-cloud-check.mts output/playwright/p3v-diagnostic/pack-identity
```

- `/flight` 完整回归复验覆盖原有四类回放和五个视口，156/156 项功能操作通过。窄屏 80 个状态重叠和裁切均为 0。ISS 时间轴仍有七处已知点击遮挡，桌面仍有四处侧栏与底栏重叠。[五视口回归记录](p3v-flight-regression.json)
