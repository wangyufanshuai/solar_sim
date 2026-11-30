# S6 近邻星表生成和验收

正式交接给 Claude 的表是 `D:/SolarSimData/catalogs/s6/near-stars.json`。生成与复跑用 `SOLAR_SIM_S6_DATA_DIR` 指向其目录。正式表沿用临时表的字段、列顺序和单位，第 0 行为 `[0,0,0,4.81,5772,"Sol"]`。已用页面的 `parseNearStars` 读入全部 2,590 行。[生成与质检脚本](../../scripts/validate-s6-near-stars.mts) · [太阳 Johnson V](https://mips.as.arizona.edu/~cnaw/sun)

## 源档案

| 文件 | 范围 | 实际字节数 | 来源 |
| --- | --- | ---: | --- |
| `gaia-dr3-20pc.csv` | Gaia DR3 视差 ≥50 mas，视差信噪比 ≥10，观测周期数 ≥9，并取 Hipparcos 交叉标识 | 420,876 | [ARI Gaia Archive TAP](https://gaia.ari.uni-heidelberg.de/tap/sync) |
| `hip2.dat.gz` | van Leeuwen 2007 的 Hipparcos 新归算天体测量 | 8,977,907 | [CDS I/311 哈佛镜像](https://vizier.cfa.harvard.edu/ftp/cats/I/311/hip2.dat.gz) |
| `heasarc_hipparcos.tdat.gz` | 原 Hipparcos 的 Johnson V、B−V 和复星光度标志 | 14,808,803 | [NASA HEASARC](https://heasarc.gsfc.nasa.gov/FTP/heasarc/dbase/tdat_files/heasarc_hipparcos.tdat.gz) |

`node --import tsx scripts/validate-s6-near-stars.mts --gaia-request` 离线打印 TAP 请求字段和 ADQL。三份下载的散列及 TAP 请求参数见 [逐星对照 JSON](s6-near-star-audit.json)。

## 数据口径

- 坐标为太阳居中的 ICRS 笛卡尔坐标，单位 pc。用切平面自行把 Gaia J2016.0 和 Hipparcos J1991.25 的方向传播到 J2000。距离为 1000 除以视差（mas）。回放期间恒星固定，忽略径向传播与视差零点校正。[Gaia DR3 说明](https://gea.esac.esa.int/archive/documentation/GDR3/index.html) · [Hipparcos 归算字段](https://cdsarc.cds.unistra.fr/viz-bin/ReadMe/I/311)
- 用 Hipparcos 新归算视差与原星表的 Johnson V 覆盖饱和亮星和旧表的亮星参照。其余 Gaia 星用 ESA 的 G−V 多项式换算，适用范围以外取边界颜色并计数。缺 G 或 BP−RP 的 Gaia 行计数后略过。温度优先用 `teff_gspphot`，其余采用项目的颜色近似，Hipparcos 用 B−V 的 Ballesteros 近似。比邻星采用测量 V 11.13。[ESA Gaia DR3 表 5.9–5.10](https://gea.esac.esa.int/archive/documentation/GDR3/Data_processing/chap_cu5pho/cu5pho_sec_photSystem/cu5pho_ssec_photRelations.html) · [Hipparcos 光度字段](https://heasarc.gsfc.nasa.gov/W3Browse/catalog/hipparcos.html) · [比邻星来源](https://doi.org/10.1051/0004-6361/202140985)
- 南门二 A、B 分行，使用 HIP 71683 的共享系统距离及各自的 J2000 方向。分量 Johnson V 分别取 −0.01、1.33。比邻星按 Gaia DR3 编号单独保留。[分量光度](https://academic.oup.com/mnras/article/450/2/2043/981103)
- 相同 Gaia 编号只保留一次。Hipparcos 的同一分量优先按 Gaia 交叉 ID 配对。明确标为合光的 Hipparcos 条目按系统 ID 去重，并检查测得分离范围内是否有已计入该光度的 Gaia 分量。其余不同方向的分量各自保留。仅在 Gaia 重复标志、距离及 V 均相近、且分离小于 0.18″ 时，折叠 Gaia 的异编号重复候选。报告保留每项删除原因。[HEASARC 复星字段](https://heasarc.gsfc.nasa.gov/W3Browse/catalog/hipparcos.html)

## 验收和交接

```powershell
$env:SOLAR_SIM_S6_DATA_DIR = 'D:/SolarSimData/catalogs/s6'
node --import tsx scripts/validate-s6-near-stars.mts
node --import tsx scripts/validate-s6-worldline.mts
```

正式表共 2,590 行，含 2,531 个 Gaia 源、58 个 Hipparcos 源和太阳，均在 20 pc 内。Gaia 原表 2,626 个源，62 个缺 G 或 BP−RP，33 个由 Hipparcos 的同一分量或合光条目覆盖。南门二 A、B 和比邻星各有独立记录。正式表 266,824 字节，SHA-256 为 `af7ee2626a8041e66b64b9b2f796d750368e09bc5f8ca54ea97fa4cad5dee5f1`。

生成脚本以 `f4a1a848` 的 HYG 临时表为基准。用于隐藏旧亮星层的条件为角距 <0.1° 且最多暗 1 等。39 个旧亮星 ID 均通过更严格的检查，相对于临时表的最大角距 **0.00003741°**，最大视 V 差 **0.000513 等**，分别低于 0.01° 和 0.05 等。

HYG 的 1,348 项一对一配对由共享天体标识、视星等相容性和角距依次判定。722 项有共享标识，622 项同时满足角距 <0.01° 和视 V 差 ≤1 等，4 项仅凭角距列为候选并保留 Gaia 名称。角距 P95 为 0.004109°，三维位置差 P95 为 2.922 pc，绝对 V 差 P95 为 0.512 等。报告逐项给出 481 个超过角距 0.005°、距离差 0.5 pc 或绝对 V 差 0.5 等的记录。最大距离差为 GJ 2069B 的 7.826 pc。Gl 818.1A 的角距候选相差 6.689 等，身份尚未证实。Gl 283 A/B 在旧表同坐标，按视 V 相容性配对后分别相差 +0.017 和 +0.439 等。[逐星对照 JSON](s6-near-star-audit.json)

比邻星采用 Gaia DR3 视差 768.0665391873573 ± 0.049872905 mas，距离 1.301970531170 pc。Johnson V = 11.13 来自 Reylé 等人表 1，按该距离折算得到 M_V = 15.556994227437。距星心 0.01 pc、β = 0 的测光基准为 V = 0.556994227437，已用页面的视星等计算函数复核。世界线报告绑定了这份正式表的 SHA-256。[比邻星测光来源](https://doi.org/10.1051/0004-6361/202140985) · [世界线验收](s6-proxima-worldline.md)
