"""Matched-step two-trajectory Lyapunov reference in physical time."""
import hashlib
import json
import math
import sys
import time
from pathlib import Path

import numpy as np
import scipy
from numba import njit
from scipy.integrate import DOP853


@njit
def derivative(_time, state, masses, gravity):
    # Primary coordinates and an explicit difference vector share all adaptive steps.
    # Evaluate the force difference algebraically, avoiding subtraction of two rounded accelerations.
    if state.size == 18:
        return nominal_derivative(state, masses, gravity)
    output = np.zeros(36, dtype=np.float64)
    output[:9] = state[9:18]
    output[18:27] = state[27:]
    for i in range(3):
        for j in range(i + 1, 3):
            a, b = 3*i, 3*j
            r = state[b:b+3] - state[a:a+3]
            delta = state[18+b:21+b] - state[18+a:21+a]
            square = np.dot(r, r)
            fraction = (2*np.dot(r, delta) + np.dot(delta, delta))/square
            change = math.expm1(-1.5*math.log1p(fraction))
            base = gravity/(square*math.sqrt(square))
            force = base*r
            difference = base*(delta*(1+change) + r*change)
            output[9+a:12+a] += masses[j]*force
            output[9+b:12+b] -= masses[i]*force
            output[27+a:30+a] += masses[j]*difference
            output[27+b:30+b] -= masses[i]*difference
    return output


@njit
def nominal_derivative(state, masses, gravity):
    output = np.zeros(18, dtype=np.float64)
    output[:9] = state[9:]
    for i in range(3):
        for j in range(i + 1, 3):
            a, b = 3*i, 3*j
            x = state[b] - state[a]
            y = state[b+1] - state[a+1]
            z = state[b+2] - state[a+2]
            square = x*x + y*y + z*z
            base = gravity / (square * math.sqrt(square))
            for k, separation in enumerate((x, y, z)):
                force = base * separation
                output[9+a+k] += masses[j] * force
                output[9+b+k] -= masses[i] * force
    return output


@njit
def outer_elements(state, masses, gravity):
    primary_mass = masses[0] + masses[1]
    weight = masses[1] / primary_mass
    radius_squared, speed_squared, radial = 0.0, 0.0, 0.0
    for axis in range(3):
        r = (state[6+axis] - state[axis]) - weight * (state[3+axis] - state[axis])
        v = (state[15+axis] - state[9+axis]) - weight * (state[12+axis] - state[9+axis])
        radius_squared += r*r
        speed_squared += v*v
        radial += r*v
    distance = math.sqrt(radius_squared)
    specific_energy = speed_squared/2 - gravity * (primary_mass + masses[2])/distance
    return distance, specific_energy, radial/distance


@njit
def outside_escape_limit(state, masses, gravity, radius_au):
    distance, energy, _ = outer_elements(state, masses, gravity)
    return distance > radius_au and energy > 0


@njit
def escape_segment(left, right, left_rate, right_rate, dt, masses, gravity, radius_au):
    # The endpoints of this accepted step bracket simultaneous positive energy and excess radius.
    # Locate the crossing using cubic Hermite interpolation of the Cartesian state.
    lo, hi = 0.0, 1.0
    trial = np.empty_like(left)

    def sample(fraction):
        u2 = fraction*fraction
        u3 = u2*fraction
        for i in range(trial.size):
            trial[i] = (left[i] + (3*u2-2*u3)*(right[i]-left[i])
                        + dt*((u3-2*u2+fraction)*left_rate[i] + (u3-u2)*right_rate[i]))

    while (hi-lo)*dt > 1e-8:
        middle = (lo+hi)*0.5
        sample(middle)
        if outside_escape_limit(trial, masses, gravity, radius_au):
            hi = middle
        else:
            lo = middle
    sample(hi)
    return lo*dt, hi*dt, trial


@njit
def integrate_interval(state, duration, masses, gravity, relative_tolerance, absolute_tolerance,
                       coefficients, weights, error3, error5, escape_radius_au=0.0):
    stage_count = weights.size
    size = state.size
    stages = np.empty((stage_count+1, size), dtype=np.float64)
    work = np.empty(size, dtype=np.float64)
    candidate = np.empty(size, dtype=np.float64)
    time, step = 0.0, 0.125
    stages[0] = derivative(0, state, masses, gravity)
    attempts, evaluations = 0, 1
    while time < duration:
        remaining = duration-time
        h = min(step, remaining)
        attempts += 1
        if time+h <= time or attempts > 1_000_000:
            raise ValueError("Matched DOP853 step did not converge")
        for stage in range(1, stage_count):
            for component in range(size):
                increment = 0.0
                for previous in range(stage):
                    increment += coefficients[stage, previous]*stages[previous, component]
                work[component] = state[component]+h*increment
            stages[stage] = derivative(time, work, masses, gravity)

        for component in range(size):
            increment = 0.0
            for stage in range(stage_count):
                increment += weights[stage]*stages[stage, component]
            candidate[component] = state[component]+h*increment
        stages[stage_count] = derivative(time+h, candidate, masses, gravity)
        evaluations += stage_count
        sum3, sum5 = 0.0, 0.0
        for component in range(size):
            error_in3, error_in5 = 0.0, 0.0
            scale = absolute_tolerance[component]+relative_tolerance*max(abs(state[component]), abs(candidate[component]))
            for stage in range(stage_count+1):
                error_in3 += error3[stage]*stages[stage, component]
                error_in5 += error5[stage]*stages[stage, component]
            sum3 += (error_in3/scale)**2
            sum5 += (error_in5/scale)**2
        denominator = sum5+0.01*sum3
        error = h*sum5/math.sqrt(size*denominator) if denominator > 0 else 0.0
        if not math.isfinite(error):
            raise ValueError("Matched DOP853 produced a nonfinite error estimate")
        factor = min(3.0, max(0.2, 0.86*max(error,1e-12)**(-1/8)))
        step = min(4.0, h*factor)
        if error <= 1:
            if escape_radius_au > 0.0 and outside_escape_limit(candidate, masses, gravity, escape_radius_au):
                lo, hi, crossing = escape_segment(state, candidate, stages[0], stages[stage_count], h,
                                                   masses, gravity, escape_radius_au)
                state[:] = crossing
                return evaluations, time+hi, time+lo
            state[:] = candidate
            stages[0] = stages[stage_count]
            time = duration if h == remaining else time+h
    return evaluations, duration, -1.0


def main():
    request = json.load(sys.stdin)
    initial = request["initial"]
    masses = np.array([b["mass"] for b in initial], dtype=np.float64)
    coords = np.array([[b[key] for b in initial] for key in ("position", "velocity")], dtype=np.float64)
    gravity = request["gravity"]
    weight = request["velocityWeightJulianYears"]
    perturbation = request["initialDistanceAu"]
    interval = request["renormalizeYears"]
    end = request["spanYears"]
    ages = set(request["observedAges"])

    def norm(displacement):
        displacement -= (displacement * masses[None, :, None]).sum(axis=1, keepdims=True)/masses.sum()
        return math.sqrt(np.sum(displacement[0]**2) + weight**2*np.sum(displacement[1]**2))

    initial_offset = np.zeros((2, 3, 3))
    initial_offset[0, 1, 0] = 1
    initial_offset *= perturbation / norm(initial_offset)
    atol = np.array([2e-15]*18 + [2e-24]*18)

    def outer_orbit(state):
        position, velocity = state[:18].reshape(2, 3, 3)
        center = lambda values: (masses[:2, None] * values[:2]).sum(axis=0) / masses[:2].sum()
        r = position[2] - center(position)
        v = velocity[2] - center(velocity)
        distance = np.linalg.norm(r)
        return {
            "distanceAu": distance,
            "radialVelocityAuPerYear": np.dot(r, v) / distance,
            "specificEnergyAu2PerYear2": np.dot(v, v) / 2 - gravity * masses.sum() / distance,
        }

    def run(rtol):
        state = np.concatenate((coords.ravel(), initial_offset.ravel()))
        log_sum = 0.0
        evaluations = 0
        windows = []
        largest_separation = 0.0
        for age in range(interval, end + 1, interval):
            count, _, _ = integrate_interval(state, interval, masses, gravity, rtol, atol,
                                              DOP853.A, DOP853.B, DOP853.E3, DOP853.E5)
            evaluations += count
            offset = state[18:].reshape(2, 3, 3)
            distance = norm(offset)
            log_sum += math.log(distance/perturbation)
            largest_separation = max(largest_separation, distance)
            offset *= perturbation/distance
            if age in ages:
                windows.append({
                    "durationJulianYears": age,
                    "inverseYears": log_sum / age,
                    "lyapunovYears": age / log_sum if log_sum > 0 else None,
                    "outerOrbit": outer_orbit(state),
                })
        return {
            "relativeTolerance": rtol, "windows": windows, "functionEvaluations": evaluations,
            "maxRenormalizationNormAu": largest_separation,
        }

    json.dump({
        "scipyVersion": scipy.__version__,
        "method": "compiled Cartesian DOP853 with the exact, explicitly evolved orbit difference",
        "runs": [run(tolerance) for tolerance in request["tolerances"]],
    }, sys.stdout, allow_nan=False)


def offset_norm(offset, masses, velocity_weight):
    offset -= (offset*masses[None, :, None]).sum(axis=1, keepdims=True)/masses.sum()
    return math.sqrt(np.sum(offset[0]**2) + velocity_weight**2*np.sum(offset[1]**2))


def seed_offset(masses, velocity_weight, size):
    offset = np.zeros((2, 3, 3))
    offset[0, 1, 0] = 1
    offset *= size / offset_norm(offset, masses, velocity_weight)
    return offset.ravel()


def state_arrays(initial):
    masses = np.array([b["mass"] for b in initial], dtype=np.float64)
    state = np.array([[b[key] for b in initial] for key in ("position", "velocity")], dtype=np.float64)
    return masses, state.ravel()


def stellar_energy(state, masses, gravity):
    position, velocity = state[:18].reshape(2, 3, 3)
    kinetic = np.sum(masses[:, None] * velocity**2) / 2
    potential = sum(masses[i] * masses[j] / np.linalg.norm(position[j] - position[i])
                    for i in range(3) for j in range(i+1, 3))
    return kinetic - gravity * potential


def run_ensemble_sample(initial, config, tolerance):
    masses, nominal = state_arrays(initial)
    gravity = config["gravity"]
    weight = config["velocityWeightJulianYears"]
    delta_au = config["initialShadowDistanceAu"]
    radius = config["escapeRadiusAu"]
    state = np.concatenate((nominal, seed_offset(masses, weight, delta_au)))
    atol = np.array([tolerance["nominalAbsolute"]]*18 + [tolerance["shadowAbsolute"]]*18)
    coefficients = (DOP853.A, DOP853.B, DOP853.E3, DOP853.E5)
    initial_energy = stellar_energy(nominal, masses, gravity)
    elapsed, log_sum, max_norm = 0.0, 0.0, 0.0
    evaluations, intervals = 0, 0
    escape = None

    def advance(values, duration, absolute_tolerance):
        nonlocal elapsed, evaluations, escape
        evaluations_used, advanced, lower_bound = integrate_interval(
            values, duration, masses, gravity, tolerance["relative"], absolute_tolerance, *coefficients, radius,
        )
        evaluations += evaluations_used
        if lower_bound >= 0:
            distance, energy, radial = outer_elements(values, masses, gravity)
            escape = {
                "elapsedJulianYears": elapsed + advanced,
                "lowerBracketJulianYears": elapsed + lower_bound,
                "distanceAu": distance,
                "specificEnergyAu2PerYear2": energy,
                "radialVelocityAuPerYear": radial,
            }
        elapsed += advanced

    while elapsed < config["lyapunovLimitYears"] and escape is None:
        advance(state, min(config["renormalizationYears"], config["lyapunovLimitYears"]-elapsed), atol)
        offset = state[18:].reshape(2, 3, 3)
        distance = offset_norm(offset, masses, weight)
        if not math.isfinite(distance) or distance <= 0:
            raise ValueError("Lost the explicit Lyapunov perturbation")
        log_sum += math.log(distance / delta_au)
        max_norm = max(max_norm, distance)
        offset *= delta_au / distance
        intervals += 1
    measure_ends = elapsed

    # Once the finite-time measurement ends, advance only the physical state.
    nominal = state[:18].copy()
    while elapsed < config["stellarLimitYears"] and escape is None:
        advance(nominal, min(5000, config["stellarLimitYears"]-elapsed), atol[:18])
    distance, energy, radial = outer_elements(nominal, masses, gravity)
    return {
        "measurementYears": measure_ends,
        "inverseYears": log_sum / measure_ends,
        "lyapunovYears": measure_ends / log_sum if log_sum > 0 else None,
        "renormalizationIntervals": intervals,
        "maxRenormalizationNormAu": max_norm,
        "integratedThroughYears": elapsed,
        "escape": escape,
        "outerOrbitAtEnd": {
            "distanceAu": distance,
            "specificEnergyAu2PerYear2": energy,
            "radialVelocityAuPerYear": radial,
        },
        "terminalRelativeEnergyError": abs(stellar_energy(nominal, masses, gravity)/initial_energy - 1),
        "functionEvaluations": evaluations,
    }


def write_result(path, report):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(report, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    temporary.replace(path)


def run_ensemble(directory):
    manifest = directory / "manifest.json"
    input_bytes = manifest.read_bytes()
    config = json.loads(input_bytes)
    fingerprint = hashlib.sha256(input_bytes + Path(__file__).read_bytes()).hexdigest()
    for sample in config["samples"]:
        for tolerance in config["tolerances"]:
            case_id = f'stars-{sample["id"]:02}-{tolerance["name"]}'
            path = directory / f"{case_id}.json"
            if path.exists():
                report = json.loads(path.read_text(encoding="utf-8"))
                if report["fingerprint"] != fingerprint or report["caseId"] != case_id:
                    raise ValueError(f"{path} does not match the frozen run")
                if report["status"] == "completed":
                    continue
            started = time.monotonic()
            report = {"fingerprint": fingerprint, "caseId": case_id, "sampleId": sample["id"],
                      "tolerance": tolerance["name"]}
            try:
                report.update(run_ensemble_sample(sample["stars"], config, tolerance))
                report["status"] = "completed"
            except (ArithmeticError, ValueError) as error:
                report.update(status="failed", reason=str(error))
            report["wallTimeSeconds"] = time.monotonic() - started
            write_result(path, report)
            print(json.dumps({key: report.get(key) for key in
                              ("caseId", "status", "lyapunovYears", "escape", "wallTimeSeconds")}), flush=True)


def smoke_test(directory):
    from scipy.integrate import solve_ivp

    config = json.loads((directory / "manifest.json").read_bytes())
    gravity = config["gravity"]
    weight = config["velocityWeightJulianYears"]
    masses, nominal = state_arrays(config["samples"][0]["stars"])
    initial = np.concatenate((nominal, seed_offset(masses, weight, config["initialShadowDistanceAu"])))
    atol = np.array([2e-15]*18 + [2e-24]*18)
    coefficients = (DOP853.A, DOP853.B, DOP853.E3, DOP853.E5)
    state = initial.copy()
    integrate_interval(state, 100, masses, gravity, 2e-13, atol, *coefficients)
    reference = solve_ivp(derivative, (0, 100), initial, method="DOP853",
                          rtol=5e-14, atol=atol/4, args=(masses, gravity))
    assert reference.success
    residual = state - reference.y[:, -1]
    r_v = residual[:18].reshape(2, 3, 3)
    short_position_error = np.max(np.linalg.norm(r_v[0], axis=1))
    short_velocity_error = np.max(np.linalg.norm(r_v[1], axis=1))
    offset_error = offset_norm(residual[18:].reshape(2, 3, 3), masses, weight)

    # Check the 18-component continuation against the same short reference.
    continuation = nominal.copy()
    integrate_interval(continuation, 100, masses, gravity, 1e-13, atol[:18]/2, *coefficients)
    short_nominal_error = np.max(np.abs(continuation - reference.y[:18, -1]))
    assert max(short_position_error, short_velocity_error, short_nominal_error) < 1e-8
    assert offset_error < 1e-15

    radius = config["escapeRadiusAu"]
    mu = gravity * masses.sum()
    a, eccentricity = 500.0, 1.2
    beta = math.sqrt(eccentricity**2 - 1)
    n = math.sqrt(mu/a**3)

    def hyperbola(r):
        h = math.acosh((r/a + 1)/eccentricity)
        epoch = (eccentricity*math.sinh(h) - h)/n
        p = (a*(eccentricity-math.cosh(h)), a*beta*math.sinh(h))
        velocity = (-a*math.sinh(h)*n/(r/a), a*beta*math.cosh(h)*n/(r/a))
        state = np.zeros(18)
        state[6:8], state[15:17] = p, velocity
        rate = np.zeros(18)
        rate[6:8], rate[15:17] = velocity, -mu*np.array(p)/r**3
        return epoch, state, rate

    before, left, left_rate = hyperbola(radius-0.2)
    after, right, right_rate = hyperbola(radius+0.2)
    expected = hyperbola(radius)[0]
    assert not outside_escape_limit(left, masses, gravity, radius)
    assert outside_escape_limit(right, masses, gravity, radius)
    bound_state = right.copy()
    bound_state[15:18] *= .1
    assert not outside_escape_limit(bound_state, masses, gravity, radius)
    lo, hi, _ = escape_segment(left, right, left_rate, right_rate, after-before, masses, gravity, radius)
    hyperbola_error = abs(before+hi-expected)
    assert hyperbola_error < 1e-7

    # Radius already exceeds the threshold. A prescribed polynomial crosses
    # the energy threshold later, which supplies the other event ordering.
    def polynomial(t):
        value, rate = np.zeros(18), np.zeros(18)
        value[6] = radius+1 + .01*t + .25*t*t
        value[15] = rate[6] = .01 + .5*t
        rate[15] = .5
        return value, rate

    from scipy.optimize import brentq
    left, left_rate = polynomial(0)
    right, right_rate = polynomial(1)
    expected = brentq(lambda t: (.01+.5*t)**2/2 - mu/(radius+1+.01*t+.25*t*t), 0, 1)
    _, hi, _ = escape_segment(left, right, left_rate, right_rate, 1.0, masses, gravity, radius)
    energy_crossing_error = abs(hi-expected)
    assert energy_crossing_error < 1e-8

    # Exercise the normal run path through a final partial renormalization interval.
    short = {**config, "lyapunovLimitYears": 150, "stellarLimitYears": 160}
    sample = run_ensemble_sample(config["samples"][0]["stars"], short, config["tolerances"][0])
    assert sample["escape"] is None and sample["measurementYears"] == 150 and sample["integratedThroughYears"] == 160
    assert sample["renormalizationIntervals"] == 2
    summary = {
        "scipyVersion": scipy.__version__,
        "shortArcYears": 100,
        "maxPositionDifferenceAu": float(short_position_error),
        "maxVelocityDifferenceAuPerJulianYear": float(short_velocity_error),
        "explicitPerturbationDifferenceAu": offset_error,
        "nominalContinuationComponentDifference": float(short_nominal_error),
        "hyperbolaCrossingErrorYears": hyperbola_error,
        "energyThresholdCrossingErrorYears": energy_crossing_error,
        "partialRenormalizationVerified": True,
    }
    write_result(directory / "stellar-smoke.json", summary)
    print(json.dumps(summary, allow_nan=False))


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--ensemble":
        run_ensemble(Path(sys.argv[2]))
    elif len(sys.argv) == 3 and sys.argv[1] == "--smoke":
        smoke_test(Path(sys.argv[2]))
    elif len(sys.argv) == 1:
        main()
    else:
        raise SystemExit("Expected --ensemble RUN_DIRECTORY or --smoke RUN_DIRECTORY")
