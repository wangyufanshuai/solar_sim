"""Compare mission samples against a separate CSPICE/SciPy Newtonian propagation."""
import argparse
import ctypes as ct
import json
from pathlib import Path
import sys

import numpy as np
import scipy
from scipy.integrate import solve_ivp


def spice_geometry(library, kernel):
    spice = ct.CDLL(library)
    spice.erract_c.argtypes = [ct.c_char_p, ct.c_int, ct.c_char_p]
    spice.erract_c(b"SET", 0, b"RETURN")
    spice.furnsh_c.argtypes = [ct.c_char_p]
    spice.spkgeo_c.argtypes = [
        ct.c_int, ct.c_double, ct.c_char_p, ct.c_int,
        ct.POINTER(ct.c_double), ct.POINTER(ct.c_double),
    ]
    spice.getmsg_c.argtypes = [ct.c_char_p, ct.c_int, ct.c_char_p]

    def check():
        if spice.failed_c():
            error = ct.create_string_buffer(2048)
            spice.getmsg_c(b"LONG", len(error), error)
            raise RuntimeError(error.value.decode())

    spice.furnsh_c(str(Path(kernel).resolve()).encode())
    check()
    vector, light_time = (ct.c_double * 6)(), ct.c_double()

    def state(body, epoch, center):
        if body == center:
            return (0.0,) * 6
        spice.spkgeo_c(body, epoch, b"J2000", center, vector, ct.byref(light_time))
        check()
        return tuple(vector)

    return state


def max_gap(errors, epochs):
    index = int(np.argmax(errors))
    return {"value": float(errors[index]), "index": index, "tdbSecondsSinceJ2000": float(epochs[index])}


def compare(inputs, spice, curves=False):
    # Compare in kilometres using separate SPICE state evaluation and SciPy propagation.
    body_masses = {body["naifId"]: body["gmKm3PerSec2"] for body in inputs["bodies"]}
    burns = inputs["burns"]
    model = inputs["design"]
    parking = model["parkingStateEarthCentered"]
    continuous = np.r_[np.array(parking["positionM"]) / 1_000,
                       np.array(parking["velocityMPerSec"]) / 1_000, parking["massKg"]]
    center_before = inputs["legs"][0]["naifId"]
    reports, frame_switches = [], []
    reference_insertion = None

    def gravity(position, epoch, center):
        acceleration = -body_masses[center] * position / np.linalg.norm(position)**3
        for body, gm in body_masses.items():
            if body == center:
                continue
            planet = np.array(spice(body, epoch, center)[:3])
            delta = planet - position
            acceleration += gm * (delta / np.linalg.norm(delta)**3 - planet / np.linalg.norm(planet)**3)
        return acceleration

    def propagate(y0, start, end, epochs, center, burn, max_step):
        def rhs(elapsed, y):
            acceleration = gravity(y[:3], start + elapsed, center)
            mass_rate = 0
            if burn:
                force = burn["thrustN"]
                velocity = y[3:6]
                acceleration += burn["direction"] * force / (1_000 * y[6]) * (velocity / np.linalg.norm(velocity))
                mass_rate = -force / (burn["ispS"] * 9.80665)
            return np.r_[y[3:6], acceleration, mass_rate]

        result = solve_ivp(
            rhs, (0, end - start), y0, t_eval=epochs - start, method="DOP853",
            rtol=3e-14, atol=[1e-9] * 3 + [1e-12] * 3 + [1e-9], max_step=max_step,
        )
        if not result.success:
            raise RuntimeError(result.message)
        return result.y.T

    coarse_steps = {
        "earth-departure": 600, "cruise": 7_200, "mars-approach": 400,
        "mars-capture": 4, "mars-orbit": 45,
    }
    for leg in inputs["legs"]:
        name, center = leg["id"], leg["naifId"]
        records = np.array(leg["rows"])
        epochs = records[:, 0]
        nominal = records[:, 1:]
        start, end = epochs[0], epochs[-1]
        initial = nominal[0].copy()
        if center != center_before:
            before = continuous.copy()
            continuous[:6] += np.array(spice(center_before, start, center))
            # Differentiate the SPICE centre velocity with a fourth-order stencil.
            h = 60
            def center_velocity(dt):
                return np.array(spice(center_before, start + dt, center)[3:])
            center_acceleration = (
                center_velocity(-2 * h) - 8 * center_velocity(-h) +
                8 * center_velocity(h) - center_velocity(2 * h)
            ) / (12 * h)
            predicted = gravity(before[:3], start, center_before) + center_acceleration
            difference = gravity(continuous[:3], start, center) - predicted
            frame_switches.append({
                "enteringLeg": name, "tdbSecondsSinceJ2000": float(start),
                "differentialAccelerationMPerSec2": float(1_000 * np.linalg.norm(difference)),
            })
        center_before = center

        def make_reference(y0):
            if name == "earth-departure":
                cutoff = model["earthBurnEndTdbS"]
                on = epochs <= cutoff
                if not np.any(epochs == cutoff):
                    raise ValueError("Earth departure samples must include the burn cutoff")
                injection = propagate(y0, start, cutoff, epochs[on], center, burns["earth"], 4)
                coast = propagate(injection[-1], cutoff, end, epochs[~on], center, None, coarse_steps[name])
                return np.vstack([injection, coast])
            burn = burns["mars"] if name == "mars-capture" else None
            return propagate(y0, start, end, epochs, center, burn, coarse_steps[name])

        def errors(expected, include_rows=False):
            difference = expected - nominal
            position = np.linalg.norm(difference[:, :3], axis=1)
            velocity = np.linalg.norm(difference[:, 3:6], axis=1)
            mass = np.abs(difference[:, 6])
            report = {
                "positionKm": max_gap(position, epochs),
                "velocityKmPerSec": max_gap(velocity, epochs),
                "massKg": max_gap(mass, epochs),
            }
            if include_rows:
                report["rows"] = np.column_stack((epochs, 1000 * position, 1000 * velocity, mass)).tolist()
            return report

        independently_started = make_reference(initial)
        reference = independently_started if name == "earth-departure" else make_reference(continuous)
        continuous = reference[-1].copy()
        reports.append({
            "id": name,
            "independentLeg": errors(independently_started),
            "continuousFromParkingOrbit": errors(reference, curves),
        })
        if name == "mars-capture":
            relative = continuous[:6]
            radius, velocity = relative[:3], relative[3:]
            mars_mu = body_masses[center]
            h = np.cross(radius, velocity)
            e = np.linalg.norm(np.cross(velocity, h) / mars_mu - radius / np.linalg.norm(radius))
            energy = np.dot(velocity, velocity) / 2 - mars_mu / np.linalg.norm(radius)
            a = -mars_mu / (2 * energy)
            reference_insertion = {
                "semimajorAxisKm": float(a), "eccentricity": float(e),
                "periapsisRadiusKm": float(a * (1 - e)), "apoapsisRadiusKm": float(a * (1 + e)),
            }

    return {"scipyVersion": scipy.__version__, "legs": reports, "referenceInsertion": reference_insertion,
            "frameSwitches": frame_switches}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--library", required=True)
    parser.add_argument("--kernel", required=True)
    parser.add_argument("--curves", action="store_true")
    args = parser.parse_args()
    evaluator = spice_geometry(args.library, args.kernel)
    print(json.dumps(compare(json.load(sys.stdin), evaluator, args.curves), allow_nan=False))
