"""Independent classical TEME/EME2000 references from unmodified SOFA C routines."""
import argparse
import ctypes as c
import datetime as dt
import json
import math
from pathlib import Path


def multiply(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(3)) for j in range(3)] for i in range(3)]


def transpose(a):
    return [list(row) for row in zip(*a)]


def generate(frames_path, time_path, output):
    frames = c.CDLL(str(frames_path.resolve()))
    times = c.CDLL(str(time_path.resolve()))
    matrix = (c.c_double * 3) * 3
    frames.iauPnm80.argtypes = [c.c_double, c.c_double, matrix]
    frames.iauEqeq94.argtypes = [c.c_double, c.c_double]
    frames.iauEqeq94.restype = c.c_double
    frames.iauBp00.argtypes = [c.c_double, c.c_double, matrix, matrix, matrix]
    times.iauDtdb.argtypes = [c.c_double] * 6
    times.iauDtdb.restype = c.c_double
    rb, rp, rbp = matrix(), matrix(), matrix()
    frames.iauBp00(2451545, 0, rb, rp, rbp)
    bias_inverse = transpose(rb)

    def rotation(tt):
        pnm = matrix()
        frames.iauPnm80(2451545, tt / 86400, pnm)
        angle = -frames.iauEqeq94(2451545, tt / 86400)
        cs, sn = math.cos(angle), math.sin(angle)
        rz = [[cs, sn, 0], [-sn, cs, 0], [0, 0, 1]]
        return multiply(bias_inverse, multiply(transpose(pnm), rz))

    epochs = [dt.datetime(year, month, 1, 12) for year in [1960, 1980, 2000, 2012, 2026, 2050, 2100] for month in [1, 4, 7, 10]]
    rows = []
    for epoch in epochs:
        tt = (epoch - dt.datetime(2000, 1, 1, 12)).total_seconds()
        tdb = tt + times.iauDtdb(2451545, tt / 86400, 0, 0, 0, 0)
        r = rotation(tt)
        before, after = rotation(tt - 1), rotation(tt + 1)
        derivative = [[(after[i][j] - before[i][j]) / 2 for j in range(3)] for i in range(3)]
        rows.append(dict(ttSeconds=tt, tdbSeconds=tdb, matrix=sum(r, []), derivative=sum(derivative, [])))
    data = dict(source="Unmodified IAU SOFA 2023-10-11 C: iauPnm80, iauEqeq94, iauBp00, iauDtdb",
                model="ICRF_from_TEME = transpose(BP00.bias) * transpose(PNM80) * Rz(-Eqeq94)",
                reference="https://www.iausofa.org/2023-1011",
                eme2000ToIcrf=sum(bias_inverse, []), rows=rows)
    output.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {len(rows)} independent frame samples to {output}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--frames-library", type=Path, default=Path(r"D:\SolarSimData\reference\sofa\frames-src\sofa_frames.dll"))
    parser.add_argument("--time-library", type=Path, default=Path(r"D:\SolarSimData\reference\sofa\sofa_time.dll"))
    parser.add_argument("--output", type=Path, default=Path("scripts/fixtures/mission-frame-sofa.json"))
    args = parser.parse_args()
    generate(args.frames_library, args.time_library, args.output)
