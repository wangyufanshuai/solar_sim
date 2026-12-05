# NRHO 高保真传播对照

## 模型

从现有地月 CR3BP 9:2 南族 NRHO 种子出发，在 J2000 TDB 的 Earth-centred ICRF 中传播一个 CR3BP 周期。初态由 DE440 J2000 地月相对状态确定 ICRF 轴，传播器使用地球点质量、月球和太阳的 DE440 差分点质量引力。

明确省略地球 J2 及更高阶重力场、太阳辐射压、大气、推力，以及圆型 CR3BP 的旋转模型修正。圆型 CR3BP 的 Jacobi 常数只用于它自己的模型验收，不能作为 DE440 传播的不变量。

## 数字

| 项目 | 数值 |
| --- | ---: |
| CR3BP 周期 | 6.5622362557 d |
| 采样点 | 257 |
| DE440 传播器步数 | 3,331 |
| 拒绝步数 | 0 |
| 最小地心高度 | 377,855.158 km |
| 最小月心高度 | 16,778.035 km |
| DE440 三体相对 CR3BP 的周期末位置差 | 1,014,435.706 km |
| DE440 三体相对 CR3BP 的周期末速度差 | 3,269.033 m/s |

末端差异衡量的是圆型 CR3BP 与真实 DE440 天体运动、初态和坐标动力学的差别，不是数值积分误差。

## 独立实现

同一 Earth-centred ICRF 初态、同一 DE440 内核、同一地球中心点质量和月球／太阳差分引力由 SciPy 1.17.1 的 DOP853 独立传播。与 TypeScript 传播逐点比较，最大位置差为 **1.9816×10⁻⁵ m**，最大速度差为 **3.8798×10⁻¹¹ m/s**。验收阈值分别为 1 mm 和 1 µm/s。

DE440s 文件为 32,726,016 字节，SHA-256 为 `c1c7feeab882263fc493a9d5a5b2ddd71b54826cdf65d8d17a76126b260a49f2`。时间为 TDB 秒，坐标为 ICRF，长度为 m 或 km，具体列名见 JSON。

## 复跑

```powershell
$env:SOLAR_SIM_EPHEMERIS_DIR = 'D:/SolarSimData/ephemeris'
node --import tsx scripts/validate-nrho-high-fidelity.mts --check
```

生成器会把 Python 的独立结果通过标准输入传给 `scripts/validate-nrho-high-fidelity.py`，不写入仓库外状态，也不下载数据。
