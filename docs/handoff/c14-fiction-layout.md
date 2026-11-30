# C14 科幻页窄屏

决策页窄屏把导航与虚构标识放在固定行，正文在下方独立滚动。375、390、412 px 复现统计标题被顶栏盖住，768 px 对照未复现。修后四档标题全部可见，无横向溢出，最小可见触控控件短边 40 px。滚动后虚构标识仍在视口内。[决策页 375 px，左改前右改后](screenshots/c14-fiction/agents-375-before-after.jpg)

信号页复用 Claude 在 `304405b3` 提交的窄屏 HUD、时间轴和旱海面板不透明背景。固定旱海第 7777.7 儒略年，三档手机布局中有三个站点标签落在 HUD 后方，768 px 有一个。修后四档面板均为不透明黑色，站点标注仍留在地图。[信号页 375 px，左改前右改后](screenshots/c14-fiction/signals-375-before-after.jpg)

1440×900 桌面回执以原 PNG 逐像素对比。决策页 0 像素差，信号页 4 个像素差，沙漏系 3 个像素差，后二者各最多相差 1 色阶。固定机位数值最大差 `5.69×10⁻14`。桌面机与窄屏均为 Edge 本机测量。[信号页桌面对照](screenshots/c14-fiction/signals-1440-before-after.jpg) · [沙漏系桌面对照](screenshots/c14-fiction/hourglass-1440-before-after.jpg) · [沙漏系窄屏对照](screenshots/c14-fiction/hourglass-375-before-after.jpg) · [完整复验数据](c14-fiction-layout.json)
