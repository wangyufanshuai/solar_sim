"""Compute ANY/FULL occultation intervals on the published replay Hermite arcs."""
import argparse
import ctypes as ct
import hashlib
import json
import os
import sys
import tempfile
from pathlib import Path

from spiceypy.utils.support_types import SpiceCell


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--kernel", type=Path, required=True)
    parser.add_argument("--library", type=Path, default=Path(os.getenv(
        "CSPICE_REFERENCE_LIBRARY", r"D:\SolarSimData\reference\cspice\cspice.dll")))
    parser.add_argument("--pck", type=Path, default=Path(os.getenv(
        "CSPICE_PCK_PATH", r"D:\SolarSimData\reference\cspice\pck00011.tpc")))
    args = parser.parse_args()
    payload = json.load(sys.stdin)
    lib = ct.CDLL(str(args.library))
    char, integer, double = ct.c_char_p, ct.c_int, ct.c_double
    doubles, cell = ct.POINTER(double), ct.POINTER(SpiceCell)
    lib.erract_c.argtypes = [char, integer, char]
    lib.erract_c(b"SET", 0, b"RETURN")
    lib.failed_c.restype = integer
    lib.getmsg_c.argtypes = [char, integer, char]
    lib.tkvrsn_c.argtypes = [char]
    lib.tkvrsn_c.restype = char
    lib.furnsh_c.argtypes = [char]
    lib.pdpool_c.argtypes = [char, integer, doubles]
    lib.spkopn_c.argtypes = [char, char, integer, ct.POINTER(integer)]
    lib.spkw13_c.argtypes = [integer, integer, integer, char, double, double,
                            char, integer, integer, doubles, doubles]
    lib.spkcls_c.argtypes = [integer]
    lib.wninsd_c.argtypes = [double, double, cell]
    lib.gfoclt_c.argtypes = [char] * 9 + [double, cell, cell]

    def check(where: str) -> None:
        if lib.failed_c():
            message = ct.create_string_buffer(2000)
            lib.getmsg_c(b"LONG", len(message), message)
            raise RuntimeError(f"{where}: {message.value.decode('ascii', errors='replace')}")

    def furnish(path: Path) -> None:
        lib.furnsh_c(os.fsencode(path))
        check(f"furnish {path.name}")

    def sphere(body: bytes, radius: float) -> None:
        lib.pdpool_c(body, 3, (double * 3)(radius, radius, radius))
        check("set spherical radii")

    def intervals(kind: str, observer: int, start: float, end: float) -> list[list[float]]:
        confinement, result = SpiceCell.double(2), SpiceCell.double(256)
        lib.wninsd_c(start, end, ct.byref(confinement))
        check("confinement window")
        lib.gfoclt_c(kind.encode("ascii"), b"EARTH", b"ELLIPSOID", b"IAU_EARTH",
                     b"SUN", b"ELLIPSOID", b"IAU_SUN", b"NONE", str(observer).encode("ascii"),
                     1.0, ct.byref(confinement), ct.byref(result))
        check(f"gfoclt {kind} for {observer}")
        endpoints = list(result)
        return [endpoints[i:i + 2] for i in range(0, len(endpoints), 2)]

    def all_intervals() -> dict:
        return {
            key: {kind: intervals(kind, observer, start, end) for kind in ("ANY", "FULL")}
            for key, (observer, start, end) in observers.items()
        }

    furnish(args.kernel)
    furnish(args.pck)
    sphere(b"BODY10_RADII", payload["sunRadiusKm"])
    observers = {}
    with tempfile.TemporaryDirectory(prefix="solar-eclipse-reference-") as folder:
        file = Path(folder) / "replays.bsp"
        handle = integer()
        lib.spkopn_c(os.fsencode(file), b"F4 replay reference", 0, ct.byref(handle))
        check("open temporary replay SPK")
        for index, (key, samples) in enumerate(payload["replays"].items()):
            observer = -990_000 - index
            states = (double * (6 * len(samples)))(*(value for row in samples for value in row[1:]))
            epochs = (double * len(samples))(*(row[0] for row in samples))
            lib.spkw13_c(handle, observer, 399, b"J2000", epochs[0], epochs[-1],
                         key.encode("ascii"), 3, len(samples), states, epochs)
            check(f"write {key} replay")
            observers[key] = (observer, epochs[0], epochs[-1])
        lib.spkcls_c(handle)
        check("close replay SPK")
        furnish(file)
        try:
            earth_ellipsoid = all_intervals()
            sphere(b"BODY399_RADII", payload["earthRadiusKm"])
            spherical = all_intervals()
        finally:
            lib.kclear_c()

    print(json.dumps({
        "toolkit": lib.tkvrsn_c(b"TOOLKIT").decode("ascii"),
        "stepS": 1.0,
        "pck": {"file": args.pck.name, "sha256": hashlib.sha256(args.pck.read_bytes()).hexdigest()},
        "spherical": spherical, "earthEllipsoid": earth_ellipsoid,
    }))


if __name__ == "__main__":
    main()
