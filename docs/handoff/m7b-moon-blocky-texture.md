# 月食近景 +13 EV 块状纹理：原因与修复（2026-12-05）

路线图：A11 / 美 7（计划表“空档”一项）。推进的验收：原因写进交接文档；能修就修，并给同机位前后截图。

## 原因

块状纹理与 +13 EV 曝光无关。月食关闭时（白天照明）月面同样是块状的，见 `before-after-eclipse-off.jpg` 左图。

1. 月球贴图走 KTX2：`planet-hd` 包里的 `planets_v49_moon-albedo.ktx2` 和 `moon-roughness.ktx2`。
2. KTX2 要先用 Basis 转码器解码。`app/lib/useOptionalTexture.ts` 把转码器路径设成 `runtime-codecs` 内容包：`/api/atlas/content-packs/runtime-codecs/files/basis/`。
3. 本地 `dist/content-packs/` 里没有 `runtime-codecs.manifest.json`，生成它的是 `scripts/build-runtime-codec-pack.mjs`，这台机器上从没跑过。所以内容包接口对 `basis_transcoder.js` 返回 404，`ENOENT … runtime-codecs.manifest.json`。
4. 转码器起不来，KTX2 解码失败。月球的 JPG 候选（`/textures/planets/v49/moon-albedo.jpg`、`hd/moon.jpg`）也都不存在，又没有 WebP 候选，于是材质用了 `celestialTextures.ts` 的 `getProceduralPlanetTexture`。
5. 这张 512×256 的程序贴图用的是分段常数哈希噪声（`hash2(floor(u·96), floor(v·48))`），本身就是一格一格的，近景下看到的就是这些格子。

地球没有出现同样的问题，是因为它的 KTX2 也失败了，但有 WebP 候选兜底。

## 修复

`app/lib/useOptionalTexture.ts` 新增 `resolveKtx2TranscoderPath()`：

- 依次试两个目录：先试内容包目录，再试 `/basis/`。`public/basis/` 里的两个文件与 `node_modules/three/examples/jsm/libs/basis/` 逐字节相同（`cmp` 已核对），也就是 three r170 的同一份转码器。
- 判断方法：对每个目录的 `basis_transcoder.js` 发一次 GET，第一个返回 2xx 的目录就用。
- 两个都失败时保留内容包路径，失败的表现与原来相同。
- 结果按页面缓存，只探测一次。

改动只在加载器里，不需要下载，也没有改 `dist/content-packs/`、Codex 的文件或构建流程。生产环境如果带了 runtime-codecs 包，第一次探测就会命中，行为不变。

## 验收

| 条款 | 结果 |
|---|---|
| 原因写进交接文档 | 见上文 |
| 同机位前后截图 | 见 `docs/screenshots/m7b-moon-texture/`，下面逐项说明 |
| 月食颜色验证不受影响 | 本影 244,764 个像素，R 通道实测/预测中位相对误差从 1.98% 到 1.96%，G 通道从 2.65% 到 2.63%；G/R 实测 0.2521，前后一致 |

截图说明：

- 机位：`scripts/a11/lunar-eclipse-page.mts`，`EPOCH=2000-01-21T04:44:04.367Z`。
  - 修复前：`m7b-lunar-eclipse/epoch-2000-01-21-*.jpg`。
  - 修复后：`after-*.jpg`。
  - 两次的月面屏幕位置都是 (960, 561)，半径都是 279.14 px，所以是同一机位。
- `before-after-ev13.jpg`：月食 +13 EV。左为修复前，右为修复后。
- `before-after-eclipse-off.jpg`：同一时刻关闭月食。左为修复前，右为修复后。
- `earth-after.jpg`：修复后聚焦地球，确认 KTX2 云层和地表正常解码，控制台只有一条转码器探测的预期 404。

其他检查：

- 网络：修复后依次请求 `runtime-codecs/…/basis_transcoder.js`（404）、`/basis/basis_transcoder.js`（200）、`/basis/basis_transcoder.wasm`（200）、`moon-albedo.ktx2`（200，6.6 MB）、`moon-roughness.ktx2`（200，34 MB）。
- `npx tsc --noEmit`：仍是 55 个错误，新代码里没有。
- `npx vitest run app/lib/contentPackManifest.test.ts app/lib/useOptionalTexture.test.ts`：15 个测试全部通过。

## 修复后的镜面亮点（已修，2026-12-05 下午）

转码器修好以后，v49 roughness 贴图第一次真正加载。月球、火星、土星的近景上，视线正下方出现一个镜面亮点。

### 原因

用 three 自带的 Basis 转码器在 Node 里解码 8192×4096 的 `planets_v49_*-roughness.ktx2`，按 0–255 统计取值：

| 贴图 | 1% / 10% / 50% / 90% 分位 | 是什么 |
|---|---|---|
| moon | 0 / 14 / 142 / 221 | 反照率图拉高对比度：月海接近 0 |
| mars | 0 / 14 / 74 / 129 | 同样由反照率推出，暗色地形接近 0 |
| saturn | 0 / 0 / 115 / 219 | 气态行星，暗带为 0 |
| earth | 0 / 0 / 234 / 234 | 海洋为 0，陆地为 0.92，有物理意义 |

- three 的最终粗糙度是材质标量（约 0.74）乘以贴图的 G 通道。
- 所以月海、火星暗区、土星暗带都成了近乎镜面。
- 选中近景时材质保留了镜面层（`specularIntensity` 1、clearcoat），光源和相机方向接近时，在视线正下方反射出一个太阳的像。
- 月球表面是接近漫反射的风化层，火星没有液态表面，土星是云顶，这三处都不该有这种点状高光。

### 修复

`app/components/SolarSystemBodies.tsx` 只给地球接 v49 roughness 贴图。

- 地球的海面耀斑是真实的，保留。
- 月球、火星、土星回到转码器修复之前一直使用的均匀标量粗糙度。
- 其他页面（V588/V589 美术舞台）没有改。

### 验收

同机位前后截图，左边是带贴图，右边是修复后：

- `roughness-before-after-eclipse-off.jpg` 和 `roughness-before-after-ev13.jpg`：月球，机位与上文相同。月面位置 (960, 561)、半径 279.14 px，与前两次逐像素一致。
- `mars-roughness-before-after.jpg` 和 `saturn-roughness-before-after.jpg`：同一历元下，用“搜索 → 聚焦”得到的默认近景机位。

月食颜色验证：本影 R 通道中位相对误差 1.97%，与前两次的 1.98% 和 1.96% 相同水平，见 `roughness-after.json`。

其他检查：

- `npx tsc --noEmit`：仍是 55 个错误。
- 相关 vitest 全部通过。
