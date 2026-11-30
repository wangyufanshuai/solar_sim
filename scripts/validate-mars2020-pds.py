"""Compare the local Mars 2020 maneuver brackets and entry forecast with two NAIF PDS SPKs."""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
from pathlib import Path

os.environ.setdefault("CSPICE_SHARED_LIB", os.environ.get(
    "SOLAR_SIM_CSPICE_DLL", "D:/SolarSimData/reference/cspice/cspice.dll"))
import spiceypy as spice
from spiceypy.utils.exceptions import SpiceSPKINSUFFDATA

SPACECRAFT = -168
# The EDL kernel stores the DIMU-A state directly in inertial axes about Mars.
EDL_DIMU_A = -168031
SUN = 10
MARS = 499


def identity(path: Path) -> dict:
    with path.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    return {"name": path.name, "bytes": path.stat().st_size, "sha256": digest}


def coverage_for(path: Path, target: int) -> list[list[float]]:
    coverage = spice.spkcov(str(path), target)
    windows = [list(spice.wnfetd(coverage, i)) for i in range(spice.wncard(coverage))]
    if not windows:
        raise ValueError(f"Target {target} is absent from {path.name}")
    return windows


def state_at(target: int, epoch: float, center: int) -> dict:
    vector, _ = spice.spkgeo(target, epoch, "J2000", center)
    return {
        "tdb": {"scale": "TDB", "secondsSinceJ2000": epoch},
        "posKm": vector[:3].tolist(), "velKmPerSec": vector[3:].tolist(),
    }


def error_against(check: dict, estimate: dict) -> dict:
    return {
        "positionDifferenceKm": math.dist(estimate["posKm"], check["posKm"]),
        "velocityDifferenceMPerSec": 1000 * math.dist(estimate["velKmPerSec"], check["velKmPerSec"]),
    }


def check_maneuvers(report: dict, cruise: Path) -> dict:
    windows = coverage_for(cruise, SPACECRAFT)
    probes = []
    for maneuver in report["maneuvers"]:
        bracket = []
        for side in ("before", "after"):
            archived = maneuver[side]
            epoch = archived["tdb"]["secondsSinceJ2000"]
            if not any(left <= epoch <= right for left, right in windows):
                raise ValueError(f"Missing PDS coverage for {maneuver['id']} {side}")
            reference = state_at(SPACECRAFT, epoch, SUN)
            bracket.append({"side": side, "reference": reference, **error_against(reference, archived)})
        probes.append({"id": maneuver["id"], "bracket": bracket})
    # OD138's September correction is within 19:55–20:55 TDB, before the hourly archive seam.
    tcm2_start = next(row for row in report["maneuvers"] if row["id"] == "TCM-2")["before"]["tdb"]["secondsSinceJ2000"]
    scan = []
    # Probe the last three hours before the Horizons bracket. Over a 300 s interval,
    # a solar point-mass trapezoid gives a coarse check for resolved changes in velocity.
    gm_sun_km3_per_s2 = 132712440041.28
    for start in range(-10800, 0, 300):
        a, b = (state_at(SPACECRAFT, tcm2_start + offset, SUN) for offset in (start, start + 300))
        ra, rb = a["posKm"], b["posKm"]
        va, vb = a["velKmPerSec"], b["velKmPerSec"]
        ga = -gm_sun_km3_per_s2 / math.hypot(*ra)**3
        gb = -gm_sun_km3_per_s2 / math.hypot(*rb)**3
        residual = [v2 - v1 - 150 * (ga * r1 + gb * r2) for r1, r2, v1, v2 in zip(ra, rb, va, vb)]
        scan.append({"startTdb": a["tdb"], "residualMPerSec": 1000 * math.hypot(*residual)})
    return {
        "targetNaifId": SPACECRAFT, "centerNaifId": SUN, "coverageTdbSeconds": windows, "maneuvers": probes,
        "tcm2EarlierBracket": {
            "before": state_at(SPACECRAFT, tcm2_start - 7200, SUN),
            "after": state_at(SPACECRAFT, tcm2_start - 3600, SUN),
            "pointMassProbe": {"stepS": 300, "sunGmKm3PerSec2": gm_sun_km3_per_s2, "samples": scan},
        },
    }


def check_entry(report: dict, edl: Path) -> dict:
    windows = coverage_for(edl, EDL_DIMU_A)
    metadata = {"targetNaifId": EDL_DIMU_A, "centerNaifId": MARS, "coverageTdbSeconds": windows}
    published = report["shortArc"]["entry"]["tdb"]["secondsSinceJ2000"] - report["shortArc"]["entryTimeDifferenceS"]
    entry_radius_km = report["entryReference"]["radiusKm"]

    def radial_residual(epoch):
        return math.hypot(*state_at(EDL_DIMU_A, epoch, MARS)["posKm"]) - entry_radius_km

    lo = hi = None
    for left, right in windows:
        a, b = max(left, published - 120), min(right, published + 120)
        if a <= b and radial_residual(a) >= 0 >= radial_residual(b):
            lo, hi = a, b
            break
    if lo is None:
        # Some EDL archives start after the conventionally defined entry sphere.
        closest = min((min(right, max(left, published)) for left, right in windows), key=lambda t: abs(t - published))
        return {**metadata, "inwardRoot": None,
                "nearestToPublished": state_at(EDL_DIMU_A, closest, MARS),
                "nearestEpochDifferenceS": closest - published, "nearestRadiusResidualKm": radial_residual(closest)}
    while hi - lo > 1e-6:
        mid = (hi + lo) / 2
        if radial_residual(mid) > 0:
            lo = mid
        else:
            hi = mid
    root = (hi + lo) / 2
    ref = state_at(EDL_DIMU_A, root, MARS)
    predicted = report["shortArc"]["entry"]
    r, v = ref["posKm"], ref["velKmPerSec"]
    speed = math.hypot(*v)
    radial_speed = sum(a * b for a, b in zip(r, v)) / math.hypot(*r)
    if radial_speed >= 0:
        raise ValueError("EDL sphere root must be inward")
    angle = math.degrees(math.asin(radial_speed / speed))
    return {
        **metadata,
        "sphereResidualKm": math.hypot(*r) - entry_radius_km,
        "inwardRoot": ref, "publishedEpochDifferenceS": root - published,
        "forecastMinusSpiceS": predicted["tdb"]["secondsSinceJ2000"] - root,
        "forecastMinusSpiceSpeedMPerSec": 1000 * (predicted["inertialSpeedKmPerSec"] - speed),
        "forecastMinusSpiceFlightPathAngleDeg": predicted["inertialFlightPathAngleDeg"] - angle,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--de440", type=Path, required=True)
    parser.add_argument("--cruise", type=Path, required=True)
    parser.add_argument("--edl", type=Path, required=True)
    parser.add_argument("--mars-satellites", type=Path, help="Local supplementary kernel resolving Mars centre 499 if needed")
    options = parser.parse_args()
    report = json.loads(options.report.read_text(encoding="utf-8"))["benchmark"]

    def load(mission):
        spice.kclear()
        spice.furnsh(str(options.de440.resolve()))
        if options.mars_satellites:
            spice.furnsh(str(options.mars_satellites.resolve()))
        spice.furnsh(str(mission.resolve()))

    try:
        load(options.cruise)
        cruise_comparison = check_maneuvers(report, options.cruise)
        load(options.edl)
        entry_comparison = check_entry(report, options.edl)
    except SpiceSPKINSUFFDATA as error:
        raise SystemExit(f"SPK centre chain is incomplete: {error}") from error
    finally:
        spice.kclear()
    print(json.dumps({
        "frame": "ICRF", "timeScale": "TDB", "cspice": spice.tkvrsn("TOOLKIT"),
        "source": {
            "de440": identity(options.de440), "cruise": identity(options.cruise), "edl": identity(options.edl),
            "marsSatellites": identity(options.mars_satellites) if options.mars_satellites else None,
        },
        "cruise": cruise_comparison, "entry": entry_comparison,
    }, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
