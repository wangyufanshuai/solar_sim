# Mars 2020 双程几何测距诊断

## 口径

诊断用 Earth geocentre 作为观察者，Mars 2020 `-168` 作为目标，在 SSB-centred ICRF、TDB 中计算两段几何光行时。目标档案来自已有的 JPL Horizons 小时状态表，源节点间隔为 3600.0000287 s，在源坐标系内用 cubic Hermite 插值。地球状态来自 DE440s。

双程测距使用 `range = c · (t3 − t1) / 2`。距离率是接收 TDB 历元的 30 s 中心差分，正值表示目标远离观察者。模型不包含 Shapiro 延迟、等离子体、地面站坐标、地球自转或相对论 Doppler。

## 样本

| 接收历元距档案起点 | 几何测距 | 距离率 | 出站光行时 | 回程光行时 |
| ---: | ---: | ---: | ---: | ---: |
| 7 d | 2,408.154 km | 3,824.567 m/s | 8.033400 s | 8.032071 s |
| 30 d | 9,956.961 km | 3,915.699 m/s | 33.214744 s | 33.210948 s |
| 90 d | 43,344.842 km | 10,370.585 m/s | 144.575615 s | 144.590042 s |
| 150 d | 118,111.848 km | 17,659.062 m/s | 393.941199 s | 394.016237 s |
| 190 d | 182,556.956 km | 19,119.557 m/s | 608.883141 s | 609.005776 s |
| 202 d | 202,809.613 km | 18,994.176 m/s | 676.432547 s | 676.567556 s |

表中的距离单位为 km，距离率单位为 m/s。每一行的最大几何光行时残差约为 1.1×10⁻¹¹–3.1×10⁻¹¹ s。

## NAIF PDS 对照

同一组接收时刻使用已批准的 `m2020_cruise_od138_v1.bsp`。PDS 覆盖完整包含这些样本。Horizons 档案和 PDS 的双程测距差最大约 71.5 m。距离率差最大值为 0.298 m/s，主要来自两种轨迹源的状态差异与小时档案插值。这个对照是源星历之间的几何一致性诊断，不是 DSN 测量残差重建。

同一份 PDS SPK 还用 CSPICE `spkez` 的 converged Newtonian light time（`CN`）复算。自写几何固定点迭代与 `CN` 的测距、距离率和转发时刻差在当前 Float64 输出下为 0。这样 71.5 m 的主差异归因于 Horizons 与 PDS 的任务状态源，而不是光行时求解器。

DE440s 文件为 32,726,016 字节，SHA-256 为 `c1c7feeab882263fc493a9d5a5b2ddd71b54826cdf65d8d17a76126b260a49f2`。Mars 2020 PDS 巡航 SPK 为 523,264 字节，SHA-256 为 `f425717d997524ad703e94ce7ccc3328a20c3bddf142b1fba989d1653f78ab88`。完整逐行数字见 [报告 JSON](mars2020-radiometric-report.json)。

## 复跑

```powershell
$env:SOLAR_SIM_MARS2020_DIR = 'D:/SolarSimData/missions/mars2020'
$env:SOLAR_SIM_EPHEMERIS_DIR = 'D:/SolarSimData/ephemeris'
node --import tsx scripts/validate-mars2020-radiometric.mts --check
```
