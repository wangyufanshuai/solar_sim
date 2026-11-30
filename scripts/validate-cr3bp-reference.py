"""Independent F7-c polynomial, propagation and ICRF checks for the supplied replay."""

import json
import math
import sys
from pathlib import Path

import numpy as np
import scipy
from scipy.integrate import solve_ivp
from scipy.optimize import brentq, root

replay = json.load(sys.stdin)
parameters = replay["parameters"]
mu = parameters["massParameter"]
du = parameters["distanceKm"]
tu = parameters["timeUnitS"]
vu = du / tu
earth = np.array([-mu, 0, 0])
moon = np.array([1 - mu, 0, 0])


def vector_field(_t, y):
    r, v = y[:3], y[3:]
    a, b = earth - r, moon - r
    acceleration = np.array([r[0] + 2*v[1], r[1] - 2*v[0], 0.0])
    acceleration += (1 - mu)*a/np.linalg.norm(a)**3 + mu*b/np.linalg.norm(b)**3
    return np.r_[v, acceleration]


def fifth_degree(x, sign_earth, sign_moon):
    """Clear both squared denominators on each signed collinear branch."""
    a, b = x + mu, x - 1 + mu
    return x*a*a*b*b - (1 - mu)*sign_earth*b*b - mu*sign_moon*a*a


lagrange = [
    [brentq(fifth_degree, 0.5, 0.96, args=(1, -1), xtol=5e-16), 0, 0],
    [brentq(fifth_degree, 1.02, 1.5, args=(1, 1), xtol=5e-16), 0, 0],
    [brentq(fifth_degree, -1.5, -0.9, args=(-1, -1), xtol=5e-16), 0, 0],
    [-mu + math.cos(math.pi/3), math.sin(math.pi/3), 0],
    [-mu + math.cos(math.pi/3), -math.sin(math.pi/3), 0],
]
lagrange_delta = np.linalg.norm(
    np.array([point["positionNormalized"] for point in replay["lagrangePoints"]]) - lagrange, axis=1
)

nodes = replay["nrho"]["samples"]
position = np.array([node["positionRotatingNormalized"] for node in nodes])
velocity = np.array([node["velocityRotatingNormalized"] for node in nodes])
times = np.array([node["timeNormalized"] for node in nodes])
rtol, atol = 2.5e-14, 3e-16
orbit = solve_ivp(vector_field, (0, times[-1]), np.r_[position[0], velocity[0]],
                  t_eval=times, method="DOP853", rtol=rtol, atol=atol, max_step=7e-4)
assert orbit.success, orbit.message
position_delta = np.linalg.norm(orbit.y[:3].T - position, axis=1) * du
velocity_delta = np.linalg.norm(orbit.y[3:].T - velocity, axis=1) * vu
radii = np.linalg.norm(position - moon, axis=1) * du

# Independent half-period solve at the published periapsis radius. The unknown epoch is
# recovered by the nonlinear solve and compared with the TypeScript result.
def half_crossing(variables):
    a, v, h = variables
    state = np.r_[moon + (3249/du)*np.array([math.sin(a), 0, math.cos(a)]), [0, v, 0]]
    result = solve_ivp(vector_field, (0, h), state, method="DOP853", rtol=rtol, atol=atol, max_step=0.003)
    assert result.success, result.message
    return result.y[[1, 3, 5], -1]


seed = [-0.055, 1.444467/vu*math.sqrt(4500/3249), 6.555*86400/tu/2]
period_fit = root(half_crossing, seed, options={"xtol": 1e-10})
assert period_fit.success, period_fit.message
reference_period_days = 2 * period_fit.x[2] * tu / 86400
period_delta_s = abs(times[-1] - 2*period_fit.x[2]) * tu

# This CSPICE dataset was generated separately from the TypeScript DE440 parser.
ref_path = Path(__file__).parent / "fixtures/de440-cspice.json"
ref = json.loads(ref_path.read_text(encoding="utf8"))["states"]
geo = {row["targetNaifId"]: np.array(row["state"]) for row in ref if row["seconds"] == 0}
r, v = np.split(geo[301] - geo[399], 2)
ix = r / np.linalg.norm(r)
iz = np.cross(r, v)
iz /= np.linalg.norm(iz)
iy = np.cross(iz, ix)
basis = np.array([ix, iy, iz])
rotating_x = np.cos(times)[:, None]*ix + np.sin(times)[:, None]*iy
rotating_y = -np.sin(times)[:, None]*ix + np.cos(times)[:, None]*iy
rotating_z = np.broadcast_to(iz, rotating_x.shape)
bases = np.stack((rotating_x, rotating_y, rotating_z), axis=1)
independent_position = np.einsum("ni,nij->nj", position, bases) * du
transport = np.cross([0, 0, 1], position)
independent_velocity = np.einsum("ni,nij->nj", velocity + transport, bases) * vu
icrf_position_delta = np.linalg.norm(independent_position - [n["positionIcrfKm"] for n in nodes], axis=1)
icrf_velocity_delta = np.linalg.norm(independent_velocity - [n["velocityIcrfKmPerSec"] for n in nodes], axis=1)

assert max(lagrange_delta) < 1e-14
assert max(position_delta) < 1e-3 and max(velocity_delta) < 1e-6
assert period_delta_s < 1e-3
assert max(icrf_position_delta) < 1e-6 and max(icrf_velocity_delta) < 1e-10

print(json.dumps({
    "scipyVersion": scipy.__version__,
    "lagrangePolynomialAndAnalyticMaxErrorNormalized": float(max(lagrange_delta)),
    "independentPeriodDays": reference_period_days,
    "periodDifferenceS": period_delta_s,
    "maxRotatingPositionErrorKm": float(max(position_delta)),
    "maxRotatingPositionErrorSampleIndex": int(np.argmax(position_delta)),
    "maxRotatingVelocityErrorKmPerSec": float(max(velocity_delta)),
    "maxIcrfProjectionPositionErrorKm": float(max(icrf_position_delta)),
    "maxIcrfProjectionVelocityErrorKmPerSec": float(max(icrf_velocity_delta)),
    "icrfBasisMaxError": float(np.max(np.abs(basis - replay["frame"]["epochIcrfAxes"]))),
    "apoluneDifferenceFromRoundedNasaEstimateKm": float(max(radii) - 71000),
}))
