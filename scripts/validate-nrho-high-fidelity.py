"""Independently propagate the DE440 Earth-centred NRHO equations with SciPy."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import spiceypy as spice
from scipy.integrate import solve_ivp


def body_state(target: int, epoch: float) -> np.ndarray:
    state, _ = spice.spkgeo(target, epoch, "J2000", 399)
    return np.asarray(state, dtype=float)


request = json.load(sys.stdin)
kernel = Path(request["kernelPath"])
spice.furnsh(str(kernel))
try:
    initial = np.asarray(request["initialState"], dtype=float)
    times = np.asarray(request["timesS"], dtype=float)
    expected = np.asarray(request["typescriptStates"], dtype=float)
    mu = {int(key): float(value) for key, value in request["muM3PerSec2"].items()}

    def derivative(epoch: float, state: np.ndarray) -> np.ndarray:
        position = state[:3]
        velocity = state[3:]
        radius = np.linalg.norm(position)
        acceleration = -mu[399] * position / radius**3
        for target in (301, 10):
            third = body_state(target, epoch)
            third_position = third[:3] * 1000.0
            offset = third_position - position
            acceleration += mu[target] * (
                offset / np.linalg.norm(offset)**3 - third_position / np.linalg.norm(third_position)**3
            )
        return np.r_[velocity, acceleration]

    result = solve_ivp(
        derivative,
        (float(times[0]), float(times[-1])),
        initial,
        t_eval=times,
        method="DOP853",
        rtol=2.5e-13,
        atol=np.asarray([1e-3] * 3 + [1e-9] * 3),
        max_step=180.0,
    )
    if not result.success:
        raise RuntimeError(result.message)
    independent = result.y.T
    position_error = np.linalg.norm(independent[:, :3] - expected[:, :3], axis=1)
    velocity_error = np.linalg.norm(independent[:, 3:] - expected[:, 3:], axis=1)
    print(json.dumps({
        "scipyVersion": __import__("scipy").__version__,
        "success": bool(result.success),
        "functionEvaluations": int(result.nfev),
        "maxPositionDifferenceM": float(np.max(position_error)),
        "maxPositionDifferenceSampleIndex": int(np.argmax(position_error)),
        "maxVelocityDifferenceMPerSec": float(np.max(velocity_error)),
        "maxVelocityDifferenceSampleIndex": int(np.argmax(velocity_error)),
    }))
finally:
    spice.kclear()
