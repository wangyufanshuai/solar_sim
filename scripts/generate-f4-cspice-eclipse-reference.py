"""Generate an independent CSPICE gfoclt reference for Earth occulting the Sun as seen from Moon."""
import argparse
import ctypes as ct
import hashlib
import json
import os
from pathlib import Path

from spiceypy.utils.support_types import SpiceCell


def main() -> None:
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser()
    parser.add_argument("--library", type=Path, default=Path(os.getenv("CSPICE_REFERENCE_LIBRARY", r"D:\SolarSimData\reference\cspice\cspice.dll")))
    parser.add_argument("--kernel", type=Path, default=Path(os.getenv("SOLAR_SIM_EPHEMERIS_DIR", r"D:\SolarSimData\ephemeris")) / "de440s.bsp")
    parser.add_argument("--pck", type=Path, default=Path(r"D:\SolarSimData\reference\cspice\pck00011.tpc"))
    parser.add_argument("--output", type=Path, default=root / "scripts/fixtures/f4-cspice-moon-eclipse.json")
    args = parser.parse_args()

    lib = ct.CDLL(str(args.library))
    lib.erract_c.argtypes = [ct.c_char_p, ct.c_int, ct.c_char_p]
    lib.erract_c(b"SET", 0, b"RETURN")
    lib.failed_c.restype = ct.c_int
    lib.getmsg_c.argtypes = [ct.c_char_p, ct.c_int, ct.c_char_p]
    lib.furnsh_c.argtypes = [ct.c_char_p]
    lib.wninsd_c.argtypes = [ct.c_double, ct.c_double, ct.POINTER(SpiceCell)]
    lib.spkez_c.argtypes = [ct.c_int, ct.c_double, ct.c_char_p, ct.c_char_p, ct.c_int, ct.POINTER(ct.c_double), ct.POINTER(ct.c_double)]
    lib.gfoclt_c.argtypes = [ct.c_char_p, ct.c_char_p, ct.c_char_p, ct.c_char_p,
                             ct.c_char_p, ct.c_char_p, ct.c_char_p, ct.c_char_p,
                             ct.c_char_p, ct.c_double, ct.POINTER(SpiceCell), ct.POINTER(SpiceCell)]

    def check(where: str) -> None:
        if lib.failed_c():
            message = ct.create_string_buffer(2000)
            lib.getmsg_c(b"LONG", len(message), message)
            raise RuntimeError(f"{where}: {message.value.decode('ascii', errors='replace')}")

    lib.furnsh_c(str(args.kernel).encode("utf-8")); check("DE440")
    lib.furnsh_c(str(args.pck).encode("utf-8")); check("PCK")
    start = 848103218.6091766
    end = start + 365 * 86400
    confinement = SpiceCell.double(8)
    result = SpiceCell.double(32)
    lib.wninsd_c(start, end, ct.byref(confinement)); check("confinement")
    lib.gfoclt_c(b"ANY", b"Earth", b"ELLIPSOID", b"IAU_EARTH", b"Sun", b"ELLIPSOID", b"IAU_SUN", b"NONE", b"Moon", 300.0, ct.byref(confinement), ct.byref(result)); check("gfoclt")
    intervals = list(result)
    if len(intervals) % 2 or not intervals:
        raise RuntimeError(f"Expected nonempty interval pairs, got {intervals}")
    sun_radius_km = 695_700.0
    earth_radius_km = 6_378.137
    def state(target: int, epoch: float) -> list[float]:
        values = (ct.c_double * 6)()
        light_time = ct.c_double()
        lib.spkez_c(target, epoch, b"J2000", b"NONE", 301, values, ct.byref(light_time))
        check("spkez")
        return list(values)[:3]
    def sphere_gap(epoch: float) -> float:
        moon = [0.0, 0.0, 0.0]
        earth = state(399, epoch)
        sun = state(10, epoch)
        sun_from_moon = [sun[index] - moon[index] for index in range(3)]
        earth_from_moon = [earth[index] - moon[index] for index in range(3)]
        norm = lambda vector: sum(value * value for value in vector) ** 0.5
        sun_distance, earth_distance = norm(sun_from_moon), norm(earth_from_moon)
        cosine = max(-1.0, min(1.0, sum(sun_from_moon[index] * earth_from_moon[index] for index in range(3)) / (sun_distance * earth_distance)))
        separation = __import__("math").acos(cosine)
        return separation - __import__("math").asin(sun_radius_km / sun_distance) - __import__("math").asin(earth_radius_km / earth_distance)
    samples = []
    step = 300.0
    cursor = start
    previous = sphere_gap(cursor)
    while cursor < end:
        next_epoch = min(end, cursor + step)
        current = sphere_gap(next_epoch)
        if previous == 0 or current == 0 or (previous < 0 < current) or (previous > 0 > current):
            lo, hi = cursor, next_epoch
            flo = previous
            for _ in range(60):
                if hi - lo <= 1e-7: break
                mid = (lo + hi) / 2
                fmid = sphere_gap(mid)
                if fmid == 0: lo = hi = mid; break
                if (flo < 0 < fmid) or (flo > 0 > fmid): hi = mid
                else: lo, flo = mid, fmid
            samples.append((lo + hi) / 2)
        cursor, previous = next_epoch, current
    spherical_intervals = [[samples[index], samples[index + 1]] for index in range(0, len(samples), 2)]
    payload = {
        "source": "CSPICE_N0067 gfoclt_c",
        "kernel": {"file": args.kernel.name, "sha256": hashlib.sha256(args.kernel.read_bytes()).hexdigest()},
        "pck": {"file": args.pck.name, "sha256": hashlib.sha256(args.pck.read_bytes()).hexdigest()},
        "occlusion": {"type": "ANY", "front": "Earth", "frontShape": "ELLIPSOID", "frontFrame": "IAU_EARTH", "back": "Sun", "backShape": "ELLIPSOID", "backFrame": "IAU_SUN", "abcorr": "NONE", "observer": "Moon"},
        "sphericalModel": {"sunRadiusKm": sun_radius_km, "earthRadiusKm": earth_radius_km, "stateSource": "CSPICE_N0067 spkez_c NONE", "intervalsTdbSeconds": spherical_intervals},
        "window": {"startTdbSeconds": start, "endTdbSeconds": end, "stepS": 300.0},
        "ellipsoidIntervalsTdbSeconds": [[intervals[index], intervals[index + 1]] for index in range(0, len(intervals), 2)],
    }
    args.output.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(json.dumps({"ellipsoidIntervalCount": len(intervals) // 2, "sphericalIntervals": spherical_intervals, "output": str(args.output)}))


if __name__ == "__main__":
    main()
