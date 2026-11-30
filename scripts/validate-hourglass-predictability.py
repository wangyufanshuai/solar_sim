"""Generate X4-a first-passage statistics for the 64 AU Hourglass system."""
from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path

import numpy as np

REFERENCE_PATH = Path(__file__).with_name("validate-hourglass-lyapunov-reference.py")
_spec = importlib.util.spec_from_file_location("hourglass_reference", REFERENCE_PATH)
if _spec is None or _spec.loader is None:
    raise RuntimeError(f"Cannot load {REFERENCE_PATH}")
reference = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(reference)


def integrate(state: np.ndarray, duration: float, masses: np.ndarray, gravity: float,
              relative_tolerance: float, absolute_tolerance: np.ndarray) -> None:
    reference.integrate_interval(
        state,
        duration,
        masses,
        gravity,
        relative_tolerance,
        absolute_tolerance,
        reference.DOP853.A,
        reference.DOP853.B,
        reference.DOP853.E3,
        reference.DOP853.E5,
    )


def phase_difference_norm(first: np.ndarray, second: np.ndarray, masses: np.ndarray,
                          velocity_weight: float) -> float:
    difference = (first - second).reshape(2, 3, 3)
    position, velocity = difference
    total_mass = float(masses.sum())
    position = position - (position * masses[None, :, None]).sum(axis=1, keepdims=True) / total_mass
    velocity = velocity - (velocity * masses[None, :, None]).sum(axis=1, keepdims=True) / total_mass
    return float(np.sqrt(np.sum(position * position) + velocity_weight ** 2 * np.sum(velocity * velocity)))


def make_nominal_checkpoints(initial: np.ndarray, masses: np.ndarray, gravity: float,
                             relative_tolerance: float, absolute_tolerance: np.ndarray,
                             sample_step_years: float, horizon_years: float) -> list[np.ndarray]:
    checkpoints = [initial.copy()]
    state = initial.copy()
    elapsed = 0.0
    while elapsed < horizon_years:
        duration = min(sample_step_years, horizon_years - elapsed)
        integrate(state, duration, masses, gravity, relative_tolerance, absolute_tolerance)
        checkpoints.append(state.copy())
        elapsed += duration
    return checkpoints


def refine_crossing(previous_perturbed: np.ndarray, previous_nominal: np.ndarray, start_time: float,
                    duration: float, threshold: float, masses: np.ndarray, gravity: float,
                    relative_tolerance: float, absolute_tolerance: np.ndarray,
                    velocity_weight: float) -> tuple[float, float]:
    low, high = 0.0, duration
    for _ in range(28):
        middle = (low + high) / 2.0
        perturbed = previous_perturbed.copy()
        nominal = previous_nominal.copy()
        integrate(perturbed, middle, masses, gravity, relative_tolerance, absolute_tolerance)
        integrate(nominal, middle, masses, gravity, relative_tolerance, absolute_tolerance)
        if phase_difference_norm(perturbed, nominal, masses, velocity_weight) >= threshold:
            high = middle
        else:
            low = middle
    return start_time + low, start_time + high


def run_passage(initial: np.ndarray, direction: np.ndarray, initial_error: float,
                nominal_checkpoints: list[np.ndarray], masses: np.ndarray, gravity: float,
                velocity_weight: float, relative_tolerance: float, absolute_tolerance: np.ndarray,
                sample_step_years: float, horizon_years: float, thresholds: list[float]) -> dict:
    perturbed = initial + direction * initial_error
    remaining = {threshold: None for threshold in thresholds}
    brackets: dict[float, list[float] | None] = {threshold: None for threshold in thresholds}
    elapsed = 0.0
    checkpoint_index = 0
    while elapsed < horizon_years and any(value is None for value in remaining.values()):
        previous = perturbed.copy()
        nominal_start = nominal_checkpoints[checkpoint_index]
        start_time = elapsed
        duration = min(sample_step_years, horizon_years - elapsed)
        integrate(perturbed, duration, masses, gravity, relative_tolerance, absolute_tolerance)
        elapsed += duration
        checkpoint_index += 1
        nominal_end = nominal_checkpoints[checkpoint_index]
        distance = phase_difference_norm(perturbed, nominal_end, masses, velocity_weight)
        for threshold in thresholds:
            if remaining[threshold] is None and distance >= threshold:
                low, high = refine_crossing(
                    previous,
                    nominal_start,
                    start_time,
                    duration,
                    threshold,
                    masses,
                    gravity,
                    relative_tolerance,
                    absolute_tolerance,
                    velocity_weight,
                )
                remaining[threshold] = (low + high) / 2.0
                brackets[threshold] = [low, high]
    return {
        "firstCrossingYearsByThreshold": {str(threshold): remaining[threshold] for threshold in thresholds},
        "bracketYearsByThreshold": {str(threshold): brackets[threshold] for threshold in thresholds},
    }


def quantile(values: list[float], fraction: float) -> float | None:
    if not values:
        return None
    return float(np.quantile(np.asarray(values, dtype=np.float64), fraction, method="linear"))


def summarize(passages: list[dict], thresholds: list[float], direction_count: int) -> dict:
    median: dict[str, float | None] = {}
    p10: dict[str, float | None] = {}
    p90: dict[str, float | None] = {}
    not_reached: dict[str, int] = {}
    for threshold in thresholds:
        values = [
            float(passage["firstCrossingYearsByThreshold"][str(threshold)])
            for passage in passages
            if passage["firstCrossingYearsByThreshold"][str(threshold)] is not None
        ]
        key = str(threshold)
        median[key] = quantile(values, 0.5)
        p10[key] = quantile(values, 0.1)
        p90[key] = quantile(values, 0.9)
        not_reached[key] = direction_count - len(values)
    return {
        "directionCount": direction_count,
        "medianYearsByThreshold": median,
        "p10YearsByThreshold": p10,
        "p90YearsByThreshold": p90,
        "notReachedByThreshold": not_reached,
    }


def compatibility(initial: np.ndarray, masses: np.ndarray, gravity: float, velocity_weight: float,
                  relative_tolerance: float, absolute_tolerance: np.ndarray,
                  checkpoints: list[float], initial_error: float) -> list[float]:
    direction = reference.seed_offset(masses, velocity_weight, 1.0)
    perturbed = initial + direction * initial_error
    nominal = initial.copy()
    distances: list[float] = []
    elapsed = 0.0
    for checkpoint in checkpoints:
        duration = checkpoint - elapsed
        integrate(perturbed, duration, masses, gravity, relative_tolerance, absolute_tolerance)
        integrate(nominal, duration, masses, gravity, relative_tolerance, absolute_tolerance)
        elapsed = checkpoint
        distances.append(phase_difference_norm(perturbed, nominal, masses, velocity_weight))
    return distances


def main() -> None:
    request = json.load(sys.stdin)
    initial_records = request["initial"]
    masses = np.asarray([body["mass"] for body in initial_records], dtype=np.float64)
    initial = np.asarray(
        [component for key in ("position", "velocity") for body in initial_records for component in body[key]],
        dtype=np.float64,
    )
    gravity = float(request["gravity"])
    velocity_weight = float(request["velocityWeightJulianYears"])
    thresholds = [float(value) for value in request["thresholdsAu"]]
    sample_step_years = float(request["sampleStepYears"])
    horizon_years = float(request["horizonYears"])
    directions = request["directions"]
    results = []
    for tolerance in request["tolerances"]:
        absolute_tolerance = np.asarray(
            [tolerance["nominalAbsolute"]] * 18 + [tolerance["shadowAbsolute"]] * 18,
            dtype=np.float64,
        )
        full_absolute_tolerance = np.asarray([tolerance["nominalAbsolute"]] * 18, dtype=np.float64)
        nominal_checkpoints = make_nominal_checkpoints(
            initial,
            masses,
            gravity,
            float(tolerance["relative"]),
            full_absolute_tolerance,
            sample_step_years,
            horizon_years,
        )
        for initial_error in request["initialErrorAu"]:
            passages = []
            for direction in directions:
                position = np.asarray(direction["position"], dtype=np.float64)
                velocity = np.asarray(direction["velocity"], dtype=np.float64)
                vector = np.concatenate((position.ravel(), velocity.ravel()))
                passage = run_passage(
                    initial,
                    vector,
                    float(initial_error),
                    nominal_checkpoints,
                    masses,
                    gravity,
                    velocity_weight,
                    float(tolerance["relative"]),
                    full_absolute_tolerance,
                    sample_step_years,
                    horizon_years,
                    thresholds,
                )
                passages.append({"directionId": int(direction["id"]), **passage})
            results.append({
                "tolerance": tolerance["name"],
                "initialErrorAu": initial_error,
                "passages": passages,
                "summary": summarize(passages, thresholds, len(directions)),
            })
    compatibility_distances = compatibility(
        initial,
        masses,
        gravity,
        velocity_weight,
        float(request["compatibility"]["relativeTolerance"]),
        np.asarray(request["compatibility"]["absoluteTolerance"], dtype=np.float64),
        [float(value) for value in request["compatibility"]["checkpointsYears"]],
        float(request["compatibility"]["initialErrorAu"]),
    )
    print(json.dumps({"runs": results, "compatibilityDistancesAu": compatibility_distances}, allow_nan=False))


if __name__ == "__main__":
    main()


