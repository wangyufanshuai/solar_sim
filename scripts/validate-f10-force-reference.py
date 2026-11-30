"""Independent CSPICE/SciPy reference for the F10 force configurations."""
import argparse
import ctypes as ct
from hashlib import sha256
import json
import math
from pathlib import Path

import numpy as np
import scipy
from scipy.integrate import solve_ivp
from scipy.special import gammaln, lpmv


class Spice:
    def __init__(self, library, kernels):
        lib = ct.CDLL(str(library))
        lib.erract_c.argtypes = [ct.c_char_p, ct.c_int, ct.c_char_p]
        lib.erract_c(b"SET", 0, b"RETURN")
        scalar = ct.POINTER(ct.c_double)
        lib.furnsh_c.argtypes = [ct.c_char_p]
        lib.getmsg_c.argtypes = [ct.c_char_p, ct.c_int, ct.c_char_p]
        lib.spkgeo_c.argtypes = [ct.c_int, ct.c_double, ct.c_char_p, ct.c_int, scalar, scalar]
        lib.pxform_c.argtypes = [ct.c_char_p, ct.c_char_p, ct.c_double, scalar]
        self.lib = lib
        self.vector = (ct.c_double * 6)()
        self.matrix = (ct.c_double * 9)()
        self.lt = ct.c_double()
        for kernel in kernels:
            lib.furnsh_c(str(kernel).encode())
            self.check()

    def check(self):
        if self.lib.failed_c():
            message = ct.create_string_buffer(2048)
            self.lib.getmsg_c(b"LONG", len(message), message)
            raise RuntimeError(message.value.decode())

    def relative_position(self, target, origin, epoch):
        self.lib.spkgeo_c(target, epoch, b"J2000", origin, self.vector, ct.byref(self.lt))
        self.check()
        return np.array(self.vector[:3]) * 1000

    def body_rotation(self, frame, epoch):
        self.lib.pxform_c(frame.encode(), b"J2000", epoch, self.matrix)
        self.check()
        return np.array(self.matrix).reshape(3, 3)


def mars_rotation(epoch):
    days = epoch / 86400.0
    angles = np.deg2rad([3.37919183, 24.67682669, 81.9683988032 - 0.0000057863 * days,
                        25.1893822930 - 0.000000001 * days, (133.386276647 + 350.891985307 * days) % 360])
    def rz(angle):
        c, s = np.cos(angle), np.sin(angle)
        return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])
    def rx(angle):
        c, s = np.cos(angle), np.sin(angle)
        return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])
    a, b, c, d, e = angles
    return rz(a) @ rx(b) @ rz(c) @ rx(d) @ rz(e)


def spherical_gravity(coefficients):
    # Independent spherical-coordinate derivative of the normalized potential.
    gm = coefficients["muM3PerSec2"]
    r0 = coefficients["referenceRadiusM"]
    powers = [(n, m, coefficients["Cnm"][n][m], coefficients["Snm"][n][m])
              for n in range(1, coefficients["degree"] + 1)
              for m in range(min(n, coefficients["order"]) + 1)]
    n, m, cs, ss = np.array(powers).T
    m, n = m.astype(int), n.astype(int)
    normalization = (-1.) ** m * np.sqrt(
        (2 - (m == 0)) * (2*n + 1) * np.exp(gammaln(n-m+1) - gammaln(n+m+1)))

    def evaluate(body_position):
        x, y, z = body_position
        radius = np.linalg.norm(body_position)
        coslat = np.hypot(x, y) / radius
        sinlat = z / radius
        if coslat < 1e-9:
            raise ValueError("The spherical-coordinate oracle needs a nonpolar reference arc")
        longitude = np.arctan2(y, x)
        sinlon, coslon = np.sin(longitude), np.cos(longitude)
        cosml, sinml = np.cos(m * longitude), np.sin(m * longitude)
        p = lpmv(m, n, sinlat)
        previous = lpmv(m, n-1, sinlat)
        d_p_d_lat = ((n + m) * previous - n * sinlat * p) / coslat
        factor = normalization * (r0 / radius) ** n
        shape = cs*cosml + ss*sinml
        radial = -(1 + np.sum((n+1)*factor*p*shape))
        latitudinal = np.sum(factor*d_p_d_lat*shape)
        longitudinal = np.sum(factor*p*m*(-cs*sinml+ss*cosml)) / coslat
        return gm / radius**2 * (
            radial * np.array([coslat*coslon, coslat*sinlon, sinlat]) +
            latitudinal * np.array([-sinlat*coslon, -sinlat*sinlon, coslat]) +
            longitudinal * np.array([-sinlon, coslon, 0]))

    return evaluate


def visible_disk(sun_vector, position, central_radius):
    center = -position
    center_range = np.linalg.norm(center)
    solar_range = np.linalg.norm(sun_vector)
    if center_range >= solar_range:
        return 1
    if center_range < central_radius:
        return 0
    separation = np.arctan2(np.linalg.norm(np.cross(sun_vector, center)), np.dot(sun_vector, center))
    s = math.asin(695700000.0 / solar_range)
    p = math.asin(central_radius / center_range)
    if separation >= p + s:
        return 1
    if separation <= abs(p - s):
        return max(0, 1 - (p/s)**2)
    # Spherical contact geometry, with area calculated in the apparent angular plane.
    along = (separation**2 + s*s - p*p) / (2*separation)
    def cap(distance, radius):
        return radius**2 * math.acos(max(-1, min(1, distance/radius))) - distance * math.sqrt(max(0, radius**2-distance**2))
    return max(0, min(1, 1 - (cap(along, s) + cap(separation-along, p)) / (math.pi*s*s)))


def compare(reference, spice, coefficients):
    gravity = spherical_gravity(coefficients)
    center = reference["naifId"]
    orientation = reference["bodyFixedFrame"]
    central_radius = reference["radiusM"]
    initial = np.asarray(reference["initial"], dtype=float)
    epochs = np.asarray(reference["epochs"], dtype=float)
    start = epochs[0]
    radiation = reference.get("radiation")
    atmosphere = reference.get("atmosphere")

    def acceleration(epoch, y):
        pos, vel = y[:3], y[3:]
        transform = mars_rotation(epoch) if orientation == "MRO120D-secular" else spice.body_rotation(orientation, epoch)
        force = transform @ gravity(transform.T @ pos)
        for body in reference.get("thirdBodies", []):
            body_pos = spice.relative_position(body["naifId"], center, epoch)
            relative = body_pos - pos
            force += body["gm"] * (relative / np.linalg.norm(relative)**3 - body_pos / np.linalg.norm(body_pos)**3)
        if radiation:
            sun_dir = spice.relative_position(10, center, epoch) - pos
            visibility = visible_disk(sun_dir, pos, central_radius)
            distance = np.linalg.norm(sun_dir)
            pressure = 1361/299792458 * (149597870700 / distance)**2
            force -= sun_dir / distance * pressure * visibility * radiation["coefficientOfReflectivity"] * radiation["areaM2"] / reference["massKg"]
        if atmosphere:
            altitude = max(0, np.linalg.norm(pos) - central_radius)
            density = atmosphere["referenceDensityKgPerM3"] * math.exp(
                (atmosphere["referenceAltitudeM"] - altitude) / atmosphere["scaleHeightM"])
            relative = vel - np.cross(atmosphere["rotationRadPerSec"] * transform[:, 2], pos)
            force -= 0.5 * density * atmosphere["dragCoefficient"] * atmosphere["areaM2"] / reference["massKg"] * np.linalg.norm(relative) * relative
        return force

    result = solve_ivp(lambda t, y: np.r_[y[3:], acceleration(start + t, y)],
                       (0, epochs[-1] - start), initial, method="DOP853", t_eval=epochs-start,
                       rtol=3e-14, atol=[1e-7]*3+[1e-10]*3, max_step=reference["maxStepS"]/2)
    if not result.success:
        raise RuntimeError(result.message)
    actual = np.asarray(reference["rows"], dtype=float)
    error = actual - result.y.T
    max_position = np.linalg.norm(error[:, :3], axis=1).max()
    max_speed = np.linalg.norm(error[:, 3:], axis=1).max()
    acceleration_error = np.linalg.norm(acceleration(start, initial) - reference["initialAccelerationMPerSec2"])
    return {"id": reference["id"], "samples": len(epochs), "maxPositionM": float(max_position),
            "maxSpeedMPerSec": float(max_speed), "initialAccelerationMPerSec2": float(acceleration_error)}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("input", type=Path)
    parser.add_argument("--cspice", required=True, type=Path)
    parser.add_argument("--ephemeris", required=True, type=Path)
    parser.add_argument("--orientations", required=True, type=Path)
    args = parser.parse_args()
    request = json.loads(args.input.read_text(encoding="utf-8"))
    names = ["SPICEEarthPredictedKernel.bpc", "SPICEEarthCurrentKernel.bpc", "earth_latest_high_prec.bpc",
             "SPICELunaCurrentKernel.bpc", "SPICELunaFrameKernel.tf"]
    kernels = [args.ephemeris] + [args.orientations / name for name in names]
    spice = Spice(args.cspice, kernels)
    result = {
        "implementation": f"CSPICE and SciPy {scipy.__version__}, spherical partial derivatives",
        "kernelSha256": {path.name: sha256(path.read_bytes()).hexdigest() for path in kernels},
        "cases": [compare(case, spice, request["coefficients"][case["body"]]) for case in request["cases"]],
    }
    print(json.dumps(result))


if __name__ == "__main__":
    main()
