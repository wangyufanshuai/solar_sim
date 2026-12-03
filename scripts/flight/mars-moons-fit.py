"""
Roadmap 美 12-b: fit mean elements of Phobos and Deimos to JPL Horizons vectors (mar099), for
app/components/flight/marsMoons.ts. Usage:
    python -I scripts/flight/mars-moons-fit.py <dir with horizons-401-vectors.txt, horizons-402-vectors.txt> <outDir>

Model (the same as marsMoons.ts): a Kepler ellipse referred to the satellite's Laplace plane, whose
node and periapsis turn at Mars's J2 secular rates
    dΩ/dt = −1.5 n J2 (R/p)² cos i,  dω/dt = 0.75 n J2 (R/p)² (5 cos² i − 1),  p = a (1 − e²),
with the mean longitude advancing at a fitted rate n. Fitted: a, n, e cos ϖ, e sin ϖ, i, Ω, λ at the
epoch (7 numbers) by least squares on positions over the fit window. Laplace poles from the JPL SSD
mean-element table (Phobos: tilt 0, so Mars's IAU pole; Deimos 316.6°, 53.5°). Not modelled: J2
short-period terms, the Sun, the other moon, Phobos's tidal acceleration.

Writes <outDir>/mars-moons-fit.json (constants, residuals), <outDir>/mars-moons-error.png (error
curve), and app/components/flight/data/mars-moons-reference.json (the test window from Horizons,
every 30 min, for marsMoons.test.ts).
"""
import json
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from scipy.optimize import least_squares

GM = 42828.37  # km³/s², Mars
J2, RJ2 = 1.9566e-3, 3396.0  # unnormalised, reference radius km
FIT = ("2029-09-01", "2029-10-01")
TEST = ("2029-10-14", "2029-10-18")
EPOCH_S = 937_483_200.0  # 2029-09-16 00:00 TDB (the fit window's middle), seconds from J2000
POLES = {"401": (317.68143, 52.8865), "402": (316.6, 53.5)}


def jd_of(date):
    y, m, d = map(int, date.split("-"))
    a = (14 - m) // 12
    yy, mm = y + 4800 - a, m + 12 * a - 3
    return d + (153 * mm + 2) // 5 + 365 * yy + yy // 4 - yy // 100 + yy // 400 - 32045 - 0.5


def read(path):
    rows, on = [], False
    for line in Path(path).read_text().splitlines():
        if line.startswith("$$SOE"):
            on = True
        elif line.startswith("$$EOE"):
            break
        elif on:
            f = line.split(",")
            rows.append([float(f[0])] + [float(v) for v in f[2:5]])
    a = np.array(rows)
    return (a[:, 0] - 2451545.0) * 86400.0, a[:, 1:4]


def laplace_frame(ra, dec):
    ra, dec = np.radians(ra), np.radians(dec)
    p = np.array([np.cos(dec) * np.cos(ra), np.cos(dec) * np.sin(ra), np.sin(dec)])
    x = np.cross([0, 0, 1.0], p)
    x /= np.linalg.norm(x)
    return np.array([x, np.cross(p, x), p])  # rows: X, Y, pole


def positions(params, t, frame):
    a, n, k, h, inc, node0, lam0 = params
    e2 = k * k + h * h
    q = 1.5 * n * J2 * (RJ2 / (a * (1 - e2))) ** 2
    dt = t - EPOCH_S
    node = node0 - q * np.cos(inc) * dt
    peri = np.arctan2(h, k) + (-q * np.cos(inc) + 0.5 * q * (5 * np.cos(inc) ** 2 - 1)) * dt
    lam = lam0 + n * dt
    e, M, w = np.sqrt(e2), lam - peri, peri - node
    E = M.copy()
    for _ in range(8):
        E -= (E - e * np.sin(E) - M) / (1 - e * np.cos(E))
    xo, yo = a * (np.cos(E) - e), a * np.sqrt(1 - e2) * np.sin(E)
    cw, sw, cO, sO, ci, si = np.cos(w), np.sin(w), np.cos(node), np.sin(node), np.cos(inc), np.sin(inc)
    x1, y1 = xo * cw - yo * sw, xo * sw + yo * cw
    lap = np.stack([x1 * cO - y1 * ci * sO, x1 * sO + y1 * ci * cO, y1 * si], axis=1)
    return lap @ frame


def fit(t, r, frame, guess):
    sel = (t >= (jd_of(FIT[0]) - 2451545) * 86400) & (t < (jd_of(FIT[1]) - 2451545) * 86400)
    res = least_squares(lambda p: (positions(p, t[sel], frame) - r[sel]).ravel(), guess, x_scale="jac", xtol=1e-15, ftol=1e-15)
    return res.x


def main():
    src, out = Path(sys.argv[1]), Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    report, fixture = {"epochTdbS": EPOCH_S, "fitWindow": FIT, "testWindow": TEST, "gm": GM, "j2": J2, "rJ2": RJ2}, {"source": "JPL Horizons API, mar099, CENTER=500@499, ICRF, TDB", "moons": {}}
    plt.figure(figsize=(8, 3.6), dpi=150)
    t_test0 = (jd_of(TEST[0]) - 2451545) * 86400
    t_test1 = (jd_of(TEST[1]) - 2451545) * 86400
    for mid, name, color in (("401", "Phobos", "#c0503a"), ("402", "Deimos", "#3a6fc0")):
        t, r = read(src / f"horizons-{mid}-vectors.txt")
        frame = laplace_frame(*POLES[mid])
        rl = r @ frame.T
        a0 = float(np.mean(np.linalg.norm(r, axis=1)))
        lam_at = np.arctan2(rl[:, 1], rl[:, 0])
        k0 = int(np.argmin(abs(t - EPOCH_S)))
        nrm = np.cross(rl[k0], rl[k0 + 1])
        nrm /= np.linalg.norm(nrm)
        guess = [a0, np.sqrt(GM / a0**3), 0.0, 0.0, np.arccos(nrm[2]), np.arctan2(nrm[0], -nrm[1]), lam_at[k0]]
        p = fit(t, r, frame, guess)
        err = np.linalg.norm(positions(p, t, frame) - r, axis=1)
        fit_sel = t < (jd_of(FIT[1]) - 2451545) * 86400
        test_sel = (t >= t_test0) & (t <= t_test1)
        a, n, k, h, inc, node0, lam0 = p
        report[name] = {
            "laplacePoleDeg": POLES[mid], "aKm": a, "nDegPerDay": np.degrees(n) * 86400, "e": float(np.hypot(k, h)),
            "longPeriDeg": float(np.degrees(np.arctan2(h, k)) % 360), "iDeg": float(np.degrees(inc)), "nodeDeg": float(np.degrees(node0) % 360),
            "lambdaDeg": float(np.degrees(lam0) % 360), "params": list(map(float, p)),
            "fitErrKm": {"rms": float(np.sqrt(np.mean(err[fit_sel] ** 2))), "max": float(err[fit_sel].max())},
            "testErrKm": {"rms": float(np.sqrt(np.mean(err[test_sel] ** 2))), "max": float(err[test_sel].max())},
        }
        step = 3  # 10 min rows → every 30 min
        idx = np.nonzero(test_sel)[0][::step]
        fixture["moons"][mid] = {"tdbS": [float(x) for x in t[idx]], "posKm": [[round(float(v), 3) for v in r[i]] for i in idx]}
        days = (t - (jd_of("2029-10-16") - 2451545) * 86400) / 86400
        plt.plot(days, err, lw=1.2, color=color, label=f"{name}（火卫{'一' if mid == '401' else '二'}）")
    plt.axvspan(*(np.array([(jd_of(d) - jd_of("2029-10-16")) for d in FIT])), color="#888", alpha=0.15, lw=0)
    plt.axvspan(jd_of(TEST[0]) - jd_of("2029-10-16"), jd_of(TEST[1]) - jd_of("2029-10-16"), color="#e0a030", alpha=0.18, lw=0)
    plt.rcParams["font.sans-serif"] = ["Microsoft YaHei", "SimHei", "DejaVu Sans"]
    plt.xlabel("距 2029-10-16 00:00 TDB（天）；灰：拟合区间，黄：检验区间（捕获窗口）", fontname="Microsoft YaHei")
    plt.ylabel("位置误差 |model − Horizons|（km）", fontname="Microsoft YaHei")
    plt.legend(prop={"family": "Microsoft YaHei"}, frameon=False)
    plt.grid(alpha=0.3, lw=0.5)
    plt.tight_layout()
    plt.savefig(out / "mars-moons-error.png")
    (out / "mars-moons-fit.json").write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    Path("app/components/flight/data/mars-moons-reference.json").write_text(json.dumps(fixture) + "\n", encoding="utf-8")
    print(json.dumps({k: (v if not isinstance(v, dict) else {kk: v[kk] for kk in ("aKm", "nDegPerDay", "e", "iDeg", "fitErrKm", "testErrKm") if kk in v}) for k, v in report.items()}, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    main()
