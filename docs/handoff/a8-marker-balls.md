# A8 轨道标记球

参考轨道的 9 个标记球现在和轨道线、近日点刻度、远日点刻度一起注册到 DisplayOverlay。材质改为 MeshBasicMaterial，颜色沿用原来的轨道显示色。它们保留深度测试，绘制顺序仍由显示层控制。

## 同机位验收

Edge、RTX 4060、DPR 1、1440×900。三张图来自同一打开页面和同一相机，依次为 EV100 −8、0、+4。

[EV 对照图](screenshots/a8-ev-psf/marker-ev-contact.jpg)

轨道标记球在三档曝光中保持同一显示层亮度，没有随场景亮度形成扩散白团。太阳、星点和场景本身仍随 EV 变化。显示层仍由后续的暗角与 ACES 输出处理。

## 回归

- A7 仍为 96/96。
- A8 定向 TypeScript 通过。
- 截图命令使用 scripts/a8-ev-psf-shots.mts，STAR_EV 依次设为 -8、0 和 4。
