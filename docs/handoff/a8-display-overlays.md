# A8 后处理叠加层

轨道线、近日点和远日点刻度、飞行轨迹带、参考点、伴飞器和星链目录点走曝光与衍射之后的深度测试绘制。HTML 标签本来就独立于三维曝光。天体、星空和 Kerr 盘面仍通过原来的曝光和衍射管线。

颜色缓冲经曝光和 PSF 交换两次，回到保存场景深度的原缓冲。合成叠加层时复用该深度。对象保留原有变换层级，绘制结束后恢复相机和物体的层标记。叠加层仍经过暗角和 ACES 色调映射，只是不再受 EV 影响。

叠加层的深度路径检查曝光和 PSF 之前的实际交换次数。交换次数为偶数时使用后合成路径。交换次数为奇数时，开发模式发出一次警告，并把叠加层留在主 RenderPass 中，让它继续使用场景深度。这样禁用一个颜色通道时不会把叠加层绘制到没有场景深度的缓冲上。β > 0 的立方体视图仍使用主 RenderPass 路径，因为该路径没有当前视角的深度缓冲。

## 同机位截图与像素

[对照 JPG](screenshots/a8-ev-psf/overlays-before-after.jpg) 左列为改前，右列为改后。三行依次是默认俯视、手动 EV100 −8 的同一俯视机位、Kerr 工作台。原图 1440×900，Edge、RTX 4060、DPR 1。俯视镜头关闭开场动画，前后截取时的自由运行时钟读数略有差异。

| 场景与取样区 | 改变像素 | 最大通道差 | RGB 均 ≥ 250 的像素 |
| --- | ---: | ---: | ---: |
| 默认俯视，x 92–1309、y 240–789 | 37,756 / 669,900 | 184 | 133 → 133 |
| EV100 −8，同一取样区 | 652,102 / 669,900 | 253 | 158,608 → 17,497 |
| Kerr 盘面，x 180–1219、y 255–734 | 28 / 499,200 | 1 | 0 → 0 |

EV100 −8 时，x = 935 的第 300–749 行，旧图最长连续近白亮带为 45 px。合成后该切线上无近白像素。太阳和亮星仍有衍射光晕。默认曝光的整张画面，平均每像素最大通道差为 0.413 色阶。

## 回归

- A7 96/96。定向 Vitest 25/25，含 `kerrReference.test.ts` 和衍射拟合。定向 TypeScript 通过。
- Kerr 128² GPU 对 CPU 的四种厚盘状态一致率为 100%、100%、99.9756%、100%，与已有报告一致。两种薄盘总通量相对误差为 2.88×10⁻⁶ 和 1.92×10⁻⁶。
- Kerr 盘面共 22,268 个亮度块，屏幕与 HDR 参考的亮度比中位数 0.99887。顺行与逆行盘面亮度比实测 4.3409，参考 4.2977。
- 复跑：`node --import tsx scripts/a8-ev-psf-shots.mts after-overlays`、`scripts/a8-kerr-exposure.mts`、`scripts/a7-visual-physics.mts` 及 `scripts/kerr-v4/validate.mts`，后两项的生成报告从本轮验证前的版本恢复。

## 关闭 PSF 的深度回退

1440×900、Edge、同一打开相机。左图保留 PSF，右图通过开发钩子实际禁用 PSF 通道。右图的叠加层回到主 RenderPass，仍使用场景深度，太阳盘面和行星前方的轨道线保持遮挡。

[PSF 开关与深度对照](screenshots/a8-ev-psf/depth-psf-contact.jpg)

开发模式在奇数交换路径打印一次 A8 警告。正常两次交换路径不打印该警告。

## C14 固定时刻深度复验

对比深度保护前的 `fa7b4fdc` 和 C14 集成版。两张 1440×900 原图都启用 PSF，使用同一地心机位、同一暂停 TDB 和同一组 500 星链点，1,296,000 个像素全部相同。[保护前](screenshots/a8-depth-guard/before.png) · [保护后](screenshots/a8-depth-guard/after.png) · [机位与时刻](screenshots/a8-depth-guard/pose.json)

实际禁用 PSF 后，对照目录点开关。154 个独立的地球背面样本周围均无像素变化，292 个可见点对照有变化。开发警告出现一次。[显示目录点](screenshots/a8-depth-guard/fallback.png) · [隐藏目录点](screenshots/a8-depth-guard/fallback-without-points.png) · [像素报告](screenshots/a8-depth-guard/report.json)
