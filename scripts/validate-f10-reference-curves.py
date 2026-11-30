"""Independent SciPy propagation for the Apollo-style and TCM-3 workbench presets."""

import argparse
import json
import math
import sys

import numpy as np
import scipy
import spiceypy as spice
from scipy.integrate import solve_ivp


def geometric_state(target, epoch, center):
    return spice.spkgeo(target, float(epoch), "J2000", center)[0]


def propagate_preset(case, archive):
    state = np.array(case["initial"], dtype=float)
    center = case["initialOrigin"]
    initial_epoch = case["epochTdbS"]
    series = []
    for leg in case["legs"]:
        nominal = np.array(leg["states"], dtype=float)
        epochs = nominal[:, 0]
        start, end = epochs[0], epochs[-1]
        origin = leg["origin"]
        if center != origin:
            state[:6] += geometric_state(center, start, origin)
        center = origin

        if leg["impulse"] is not None:
            delta_v = np.array(leg["impulse"]["deltaVKmPerSec"])
            state[3:6] += delta_v
            state[6] *= math.exp(-1000 * np.linalg.norm(delta_v) / (9.80665 * leg["impulse"]["ispS"]))
            evaluated = state[None, :]
        else:
            circular = leg.get("circular")
            circular_axes = np.array(circular["axes"]) if circular else None
            sun_force = leg["radiation"]

            def rate(elapsed, y):
                epoch = start + elapsed
                position = y[:3]
                acceleration = -leg["muKm3PerSec2"] * position / np.linalg.norm(position) ** 3
                for body in leg["thirdBodies"]:
                    if circular and body["id"] == circular["id"]:
                        phase = (epoch - initial_epoch) / circular["timeUnitS"]
                        relative_body = circular["distanceKm"] * (
                            math.cos(phase) * circular_axes[0] + math.sin(phase) * circular_axes[1])
                    else:
                        relative_body = geometric_state(body["id"], epoch, origin)[:3]
                    delta = relative_body - position
                    acceleration += body["muKm3PerSec2"] * (
                        delta / np.linalg.norm(delta) ** 3 - relative_body / np.linalg.norm(relative_body) ** 3)
                if sun_force:
                    sun = geometric_state(10, epoch, origin)[:3]
                    away = position - sun
                    closest_fraction = np.clip(-np.dot(sun, away) / np.dot(away, away), 0, 1)
                    if np.linalg.norm(sun + closest_fraction * away) > leg["radiusKm"]:
                        distance = np.linalg.norm(away)
                        pressure = 1361 / 299_792_458 * (149_597_870.7 / distance) ** 2
                        acceleration += pressure * sun_force / (1000 * y[6]) * away / distance
                return np.r_[y[3:6], acceleration, 0.0]

            result = solve_ivp(
                rate, (0, end - start), state, method="DOP853", t_eval=epochs - start,
                rtol=3e-14, atol=[1e-9] * 3 + [1e-12] * 3 + [1e-9], max_step=leg["referenceMaxStepS"],
            )
            if not result.success:
                raise RuntimeError(result.message)
            evaluated = result.y.T
            state = evaluated[-1].copy()

        difference = evaluated - nominal[:, 1:]
        position_m = 1000 * np.linalg.norm(difference[:, :3], axis=1)
        velocity_m_per_s = 1000 * np.linalg.norm(difference[:, 3:6], axis=1)
        rows = []
        for i, epoch in enumerate(epochs):
            archive_position_m, archive_velocity_m_per_s = None, None
            if archive and any(low <= epoch <= high for low, high in archive["coverageTdbSeconds"]):
                sample = geometric_state(archive["targetNaifId"], epoch, origin)
                archive_position_m = float(1000 * np.linalg.norm(nominal[i, 1:4] - sample[:3]))
                archive_velocity_m_per_s = float(1000 * np.linalg.norm(nominal[i, 4:7] - sample[3:]))
            rows.append([float(epoch), float(position_m[i]), float(velocity_m_per_s[i]), float(abs(difference[i, 6])),
                         archive_position_m, archive_velocity_m_per_s])
        series.append({"segmentId": leg["id"], "originNaifId": origin, "rows": rows})

    return {"id": case["id"], "scriptSha256": case["scriptSha256"], "series": series}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--kernel", required=True)
    parser.add_argument("--cruise-spk", required=True)
    args = parser.parse_args()
    inputs = json.load(sys.stdin)
    spice.furnsh(args.kernel)
    spice.furnsh(args.cruise_spk)
    comparisons = [
        propagate_preset(case, inputs["archive"] if case["id"] == "mars2020-tcm3" else None)
        for case in inputs["cases"]
    ]
    print(json.dumps({"scipyVersion": scipy.__version__, "spiceVersion": spice.tkvrsn("TOOLKIT"),
                      "comparisons": comparisons}, allow_nan=False))
