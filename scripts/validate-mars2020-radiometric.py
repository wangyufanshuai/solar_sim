"""Cross-check Mars 2020 two-way geometric light time against its NAIF PDS SPK."""

from __future__ import annotations

import hashlib
import json
import math
import sys
from pathlib import Path

import spiceypy as spice

C = 299_792_458.0


def identity(path: Path) -> dict:
    with path.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    return {"name": path.name, "bytes": path.stat().st_size, "sha256": digest}


def in_coverage(windows: list[tuple[float, float]], epoch: float) -> bool:
    return any(left <= epoch <= right for left, right in windows)


def state_at(target: int, epoch: float) -> tuple[list[float], list[float]]:
    state, _ = spice.spkgeo(target, epoch, "J2000", 0)
    return state[:3], state[3:]


def distance(a: list[float], b: list[float]) -> float:
    return math.dist(a, b)


def solve_one_way(emitter: int, receiver: int, reception: float, tolerance: float = 1e-10) -> dict:
    receiver_position, _ = state_at(receiver, reception)
    delay = 0.0
    for iteration in range(1, 25):
        emission = reception - delay
        emitter_position, _ = state_at(emitter, emission)
        range_m = distance(emitter_position, receiver_position) * 1000.0
        next_delay = range_m / C
        residual = abs(next_delay - delay)
        if residual <= tolerance:
            return {"emissionTdbSeconds": emission, "receptionTdbSeconds": reception,
                    "rangeM": range_m, "lightTimeS": next_delay,
                    "iterations": iteration, "residualSeconds": residual}
        delay = next_delay
    raise RuntimeError("CSPICE light-time iteration did not converge")


def solve_one_way_cn(target: int, observer: int, reception: float) -> dict:
    state, light_time = spice.spkez(target, reception, "J2000", "CN", observer)
    return {
        "emissionTdbSeconds": reception - light_time,
        "receptionTdbSeconds": reception,
        "rangeM": C * light_time,
        "lightTimeS": light_time,
    }


def two_way(reception: float, half_step: float) -> dict:
    return_leg = solve_one_way(-168, 399, reception)
    outbound = solve_one_way(399, -168, return_leg["emissionTdbSeconds"])
    def range_at(epoch: float) -> float:
        inbound = solve_one_way(-168, 399, epoch)
        outbound_at = solve_one_way(399, -168, inbound["emissionTdbSeconds"])
        return C * (epoch - outbound_at["emissionTdbSeconds"]) / 2.0
    before = range_at(reception - half_step)
    after = range_at(reception + half_step)
    return {
        "receptionTdbSeconds": reception,
        "turnaroundTdbSeconds": return_leg["emissionTdbSeconds"],
        "rangeM": C * (reception - outbound["emissionTdbSeconds"]) / 2.0,
        "rangeRateMPerSec": (after - before) / (2.0 * half_step),
        "outbound": outbound,
        "returnLeg": return_leg,
        "maxGeometricResidualS": max(outbound["residualSeconds"], return_leg["residualSeconds"]),
    }


def two_way_cn(reception: float, half_step: float) -> dict:
    return_leg = solve_one_way_cn(-168, 399, reception)
    outbound = solve_one_way_cn(399, -168, return_leg["emissionTdbSeconds"])

    def range_at(epoch: float) -> float:
        inbound = solve_one_way_cn(-168, 399, epoch)
        outbound_at = solve_one_way_cn(399, -168, inbound["emissionTdbSeconds"])
        return C * (epoch - outbound_at["emissionTdbSeconds"]) / 2.0

    before = range_at(reception - half_step)
    after = range_at(reception + half_step)
    return {
        "receptionTdbSeconds": reception,
        "turnaroundTdbSeconds": return_leg["emissionTdbSeconds"],
        "rangeM": C * (reception - outbound["emissionTdbSeconds"]) / 2.0,
        "rangeRateMPerSec": (after - before) / (2.0 * half_step),
        "outbound": outbound,
        "returnLeg": return_leg,
    }


request = json.load(sys.stdin)
de440 = Path(request["de440Path"])
cruise = Path(request["cruisePath"])
epochs = [float(value) for value in request["epochsTdbSeconds"]]
half_step = float(request["rangeRateHalfStepS"])
spice.furnsh(str(de440))
spice.furnsh(str(cruise))
try:
    coverage_window = spice.spkcov(str(cruise), -168)
    windows = [tuple(spice.wnfetd(coverage_window, i)) for i in range(spice.wncard(coverage_window))]
    rows = []
    for epoch in epochs:
        available = in_coverage(windows, epoch - half_step) and in_coverage(windows, epoch + half_step)
        if not available:
            rows.append({"receptionTdbSeconds": epoch, "available": False})
            continue
        row = two_way(epoch, half_step)
        cn = two_way_cn(epoch, half_step)
        rows.append({"available": True, **row, "cspiceCn": cn,
                     "geometricVsCspiceCn": {
                         "rangeDifferenceM": row["rangeM"] - cn["rangeM"],
                         "rangeRateDifferenceMPerSec": row["rangeRateMPerSec"] - cn["rangeRateMPerSec"],
                         "turnaroundDifferenceS": row["turnaroundTdbSeconds"] - cn["turnaroundTdbSeconds"],
                     }})
    print(json.dumps({
        "source": {"de440": identity(de440), "cruise": identity(cruise)},
        "targetNaifId": -168,
        "observerNaifId": 399,
        "frame": "J2000",
        "center": "SSB",
        "timeScale": "TDB",
        "coverageTdbSeconds": windows,
        "rows": rows,
    }))
finally:
    spice.kclear()
