"""Independent physical-time Cartesian five-body reference for X1."""
import json
import sys
from decimal import Decimal, localcontext

import numpy as np
import scipy
from scipy.integrate import solve_ivp


def replay_knot_drift(series):
    # Decimal.from_float treats the published binary64 Cartesian values as inputs.
    with localcontext() as context:
        context.prec = 60
        mass = [Decimal.from_float(value) for value in series["masses"]]
        gravity = Decimal.from_float(series["gravity"])
        energies = []
        for sample in series["samples"]:
            positions, velocities = [
                [[Decimal.from_float(value) for value in vector] for vector in component]
                for component in sample
            ]
            kinetic = sum(m * sum(v*v for v in velocity) / 2 for m, velocity in zip(mass, velocities))
            potential = Decimal(0)
            for i, left in enumerate(positions):
                for j in range(i+1, len(positions)):
                    distance = sum((x-y)**2 for x, y in zip(left, positions[j])).sqrt()
                    potential -= gravity * mass[i] * mass[j] / distance
            energies.append(kinetic + potential)
        initial = energies[0]
        return float(max(abs((energy - initial)/initial) for energy in energies))


def main():
    request = json.load(sys.stdin)
    bodies = request["bodies"]
    count = len(bodies)
    mass = np.asarray([body["mass"] for body in bodies], dtype=np.float64)
    initial = np.asarray([
        [body[key] for body in bodies] for key in ("position", "velocity")
    ], dtype=np.float64).reshape(-1)
    epochs = np.asarray(request["epochs"], dtype=np.float64)
    gravity = request["gravity"]

    def derivative(_time, state):
        position, velocity = state.reshape(2, count, 3)
        relative = position[None, :, :] - position[:, None, :]
        square = np.einsum("ijk,ijk->ij", relative, relative)
        np.fill_diagonal(square, np.inf)
        acceleration = gravity * np.einsum("ij,ijk,j->ik", square**-1.5, relative, mass)
        return np.concatenate((velocity, acceleration), axis=0).reshape(-1)

    def run(relative_tolerance):
        result = solve_ivp(derivative, (epochs[0], epochs[-1]), initial, t_eval=epochs,
                           method="DOP853", rtol=relative_tolerance, atol=2e-15, max_step=0.003)
        if not result.success or result.t.size != epochs.size:
            raise RuntimeError(result.message)
        return result.y.T.reshape(-1, 2, count, 3), result.nfev

    coarse, coarse_evaluations = run(4e-13)
    fine, fine_evaluations = run(5e-14)
    difference = np.linalg.norm(fine - coarse, axis=3)

    def terminal_binding(states):
        position, velocity = states[-1]
        result = []
        for i, j in ((0, 3), (3, 4)):
            offset = position[j] - position[i]
            speed = velocity[j] - velocity[i]
            energy = np.dot(speed, speed) / 2 - gravity * (mass[i] + mass[j]) / np.linalg.norm(offset)
            result.append(float(energy))
        return result

    coarse_binding = terminal_binding(coarse)
    fine_binding = terminal_binding(fine)
    json.dump({
        "scipyVersion": scipy.__version__,
        "method": "direct Cartesian DOP853",
        "referenceTolerances": [4e-13, 5e-14],
        "functionEvaluations": [coarse_evaluations, fine_evaluations],
        "referencePositionDifferenceAu": float(np.max(difference[:, 0, :])),
        "referenceVelocityDifferenceAuPerJulianYear": float(np.max(difference[:, 1, :])),
        "terminalBindingEnergyAu2PerYear2": fine_binding,
        "terminalBindingConvergenceAu2PerYear2": [abs(a-b) for a,b in zip(coarse_binding, fine_binding)],
        "states": fine.tolist(),
        "replayKnotEnergy": [replay_knot_drift(series) for series in request.get("energyReplays", [])],
    }, sys.stdout)


if __name__ == "__main__":
    main()
