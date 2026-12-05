"""Validate a forward Earth-centred DE440 free return with CSPICE and SciPy."""

import json
import sys

import numpy as np
import scipy
import spiceypy as spice
from scipy.integrate import solve_ivp
from scipy.optimize import least_squares


def radius(state):
    return float(np.linalg.norm(state[:3]))


def radial_speed(state):
    return float(np.dot(state[:3], state[3:]) / radius(state))


def tidal_acceleration(position, third, gm):
    offset = third - position
    return gm * (offset / np.linalg.norm(offset)**3 - third / np.linalg.norm(third)**3)


def derive_seed(request):
    """Continue a lunar-apsis interior shot from the circular seed to DE440."""
    replay = request["replay"]
    epoch = replay["frame"]["orientationEpochTdbSeconds"]
    axes = np.asarray(replay["frame"]["axesAtOrientationEpoch"])
    distance = replay["parameters"]["distanceKm"]
    time_unit = replay["parameters"]["timeUnitS"]
    earth_gm = replay["parameters"]["earthMuKm3PerSec2"]
    moon_gm = replay["parameters"]["moonMuKm3PerSec2"]
    sun_gm = request["sunGmKm3PerSec2"]
    targets = replay["design"]["target"]
    lunar_target = replay["radiiKm"]["moon"] + targets["lunarPeriluneAltitudeKm"]
    earth_target = replay["radiiKm"]["earth"] + targets["vacuumEarthPerigeeAltitudeKm"]
    launch_position = axes @ np.asarray(request["tli"]["positionM"]) / 1000
    launch_velocity = np.asarray(request["tli"]["velocityMPerSec"]) / 1000
    events = {event["kind"]: event for event in replay["events"]}
    perilune, perigee = events["lunar-perilune"], events["earth-perigee"]
    theta = perilune["timeS"] / time_unit
    tangent = np.array([-np.sin(theta), np.cos(theta), 0])
    moon_barycentric_radius = distance * (1 + replay["primaries"]["earth"][0])
    initial_lunar_velocity = axes @ replay["samples"][perilune["sampleIndex"]]["velocityIcrfKmPerSec"]
    relative_speed = initial_lunar_velocity @ tangent - moon_barycentric_radius / time_unit
    # Scale both coast times to 10,000 s per solver unit. Leave lunar-relative Vz at zero.
    seed = [theta, 0, relative_speed, perilune["timeS"] / 1e4, perigee["timeS"] / 1e4]

    def body(target, elapsed):
        state, _ = spice.spkgeo(target, epoch + elapsed, "J2000", 399)
        return axes @ state[:3], axes @ state[3:]

    def moon(t):
        angle = t / time_unit
        circular_position = distance * np.array([np.cos(angle), np.sin(angle), 0])
        circular_velocity = distance / time_unit * np.array([-np.sin(angle), np.cos(angle), 0])
        if fraction == 0:
            return circular_position, circular_velocity
        position, velocity = body(301, t)
        return ((1 - fraction) * circular_position + fraction * position,
                (1 - fraction) * circular_velocity + fraction * velocity)

    def derivative(t, state):
        position = state[:3]
        acceleration = -earth_gm * position / radius(state)**3
        acceleration += tidal_acceleration(position, moon(t)[0], moon_gm)
        if fraction:
            acceleration += tidal_acceleration(position, body(10, t)[0], fraction * sun_gm)
        return np.r_[state[3:], acceleration]

    def endpoint(t, state, end):
        result = solve_ivp(derivative, (t, end), state, method="DOP853", rtol=2e-11, atol=5e-10)
        if not result.success:
            raise RuntimeError(result.message)
        return result.y[:, -1]

    def endpoints(values):
        longitude, latitude, tangent_speed, lunar_time, earth_time = values
        lunar_time *= 1e4
        earth_time *= 1e4
        position, velocity = moon(lunar_time)
        radial = np.array([
            np.cos(longitude) * np.cos(latitude), np.sin(longitude) * np.cos(latitude), np.sin(latitude),
        ])
        tangential = np.array([-np.sin(longitude), np.cos(longitude), 0])
        state = np.r_[position + lunar_target * radial, velocity + tangent_speed * tangential]
        return endpoint(lunar_time, state, 0), endpoint(lunar_time, state, earth_time)

    def residual(values):
        start, end = endpoints(values)
        return np.r_[(start[:3] - launch_position) / 100,
                     (radius(end) - earth_target) / 100, radial_speed(end)]

    for step in range(26):
        fraction = step / 25
        fit = least_squares(residual, seed, x_scale=[0.01, 0.01, 0.1, 0.1, 0.1],
                            diff_step=1e-7, max_nfev=40, gtol=1e-10)
        if np.linalg.norm(fit.fun) > 1e-5:
            raise RuntimeError(f"Interior shot failed at DE440 fraction {fraction}: {fit.fun}")
        seed = fit.x
    departure, _ = endpoints(seed)
    return {
        "deltaVMPerSec": (1000 * (axes.T @ departure[3:] - launch_velocity)).tolist(),
        "lunarTimeS": float(seed[3] * 1e4),
        "earthTimeS": float(seed[4] * 1e4),
    }


def verify(request):
    epoch = request["epochTdbSeconds"]
    gm_earth, gm_moon, gm_sun = request["gmKm3PerSec2"]
    earth_radius = request["radiiKm"]["earth"]
    moon_radius = request["radiiKm"]["moon"]
    interface_radius = earth_radius + request["interfaceAltitudeKm"]
    times = np.asarray(request["sampleTimesS"])
    expected = np.asarray(request["states"])

    def body(target, elapsed):
        return np.asarray(spice.spkgeo(target, epoch + elapsed, "J2000", 399)[0])

    def derivative(t, state):
        position = state[:3]
        acceleration = -gm_earth * position / radius(state)**3
        acceleration += tidal_acceleration(position, body(301, t)[:3], gm_moon)
        acceleration += tidal_acceleration(position, body(10, t)[:3], gm_sun)
        return np.r_[state[3:], acceleration]

    def lunar_radial_speed(t, state):
        return radial_speed(state - body(301, t))

    def earth_radial_speed(_t, state):
        return radial_speed(state)

    def earth_interface(_t, state):
        return radius(state) - interface_radius

    def earth_surface(_t, state):
        return radius(state) - earth_radius

    def moon_surface(t, state):
        return radius(state - body(301, t)) - moon_radius

    lunar_radial_speed.direction = earth_radial_speed.direction = 1
    earth_surface.terminal = moon_surface.terminal = True
    result = solve_ivp(
        derivative, (times[0], times[-1]), np.asarray(request["initialState"]),
        t_eval=times, method="DOP853", rtol=2.3e-14, atol=1e-10, max_step=45,
        events=(lunar_radial_speed, earth_radial_speed, earth_interface, earth_surface, moon_surface),
    )
    if not result.success or result.status != 0:
        raise RuntimeError(f"Independent propagation ended before the replay horizon: {result.message}")

    def event_row(t, state, surface_radius):
        speed = np.linalg.norm(state[3:])
        radial = radial_speed(state)
        return {
            "timeS": float(t),
            "altitudeKm": radius(state) - surface_radius,
            "radialSpeedMPerSec": 1000 * radial,
            "speedKmPerSec": float(speed),
            "flightPathAngleDeg": float(np.degrees(np.arcsin(np.clip(radial / speed, -1, 1)))),
        }

    lunar_events, earth_events, interfaces = [
        list(zip(times_found, states_found))
        for times_found, states_found in zip(result.t_events[:3], result.y_events[:3])
    ]
    (moon_t, moon_state), = lunar_events
    (earth_t, earth_state), = [(t, state) for t, state in earth_events if t > moon_t]
    (in_t, in_state), (out_t, out_state) = interfaces
    difference = (result.y.T - expected) * 1000
    return {
        "scipyVersion": scipy.__version__,
        "spiceypyVersion": spice.__version__,
        "cspiceVersion": spice.tkvrsn("TOOLKIT"),
        "functionEvaluations": result.nfev,
        "maxPositionDifferenceM": float(np.max(np.linalg.norm(difference[:, :3], axis=1))),
        "maxVelocityDifferenceMPerSec": float(np.max(np.linalg.norm(difference[:, 3:], axis=1))),
        "surfaceCrossings": {"earth": result.t_events[3].tolist(), "moon": result.t_events[4].tolist()},
        "events": {
            "perilune": event_row(moon_t, moon_state - body(301, moon_t), moon_radius),
            "perigee": event_row(earth_t, earth_state, earth_radius),
            "interfaceIn": event_row(in_t, in_state, earth_radius),
            "interfaceOut": event_row(out_t, out_state, earth_radius),
        },
    }


if __name__ == "__main__":
    request = json.load(sys.stdin)
    spice.furnsh(request["kernelPath"])
    try:
        result = derive_seed(request) if "--derive-seed" in sys.argv else verify(request)
        print(json.dumps(result, allow_nan=False))
    finally:
        spice.kclear()
