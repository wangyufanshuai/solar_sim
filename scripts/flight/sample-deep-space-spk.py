"""Sample geometric NAIF states in inertial axes, in km and km/s at TDB/ET seconds."""

import argparse
import ctypes as ct
import json
import math
import os


class Spice:
    def __init__(self, library, kernels):
        self.dll = ct.CDLL(library)
        self.dll.erract_c.argtypes = [ct.c_char_p, ct.c_int, ct.c_char_p]
        self.dll.failed_c.restype = ct.c_int
        self.dll.getmsg_c.argtypes = [ct.c_char_p, ct.c_int, ct.c_char_p]
        self.dll.furnsh_c.argtypes = [ct.c_char_p]
        self.dll.spkgeo_c.argtypes = [
            ct.c_int, ct.c_double, ct.c_char_p, ct.c_int,
            ct.POINTER(ct.c_double), ct.POINTER(ct.c_double),
        ]
        self.dll.erract_c(b"SET", 0, b"RETURN")
        for kernel in kernels:
            self.dll.furnsh_c(os.fsencode(kernel))
            self.check()

    def check(self):
        if self.dll.failed_c():
            message = ct.create_string_buffer(4096)
            self.dll.getmsg_c(b"LONG", len(message), message)
            self.dll.reset_c()
            raise RuntimeError(message.value.decode("ascii", errors="replace"))

    def state(self, target, center, seconds, frame="J2000"):
        state = (ct.c_double * 6)()
        light_time = ct.c_double()
        self.dll.spkgeo_c(target, seconds, frame.encode("ascii"), center, state, ct.byref(light_time))
        self.check()
        return list(state)


def nearest(state_at, start, end):
    def radial(seconds):
        x, y, z, vx, vy, vz = state_at(seconds)
        return x * vx + y * vy + z * vz

    if not radial(start) < 0 < radial(end):
        raise ValueError("The SPK periapsis is outside the requested bracket")
    while end - start > 1e-6:
        middle = (start + end) / 2
        if radial(middle) < 0:
            start = middle
        else:
            end = middle
    epoch = (start + end) / 2
    state = state_at(epoch)
    return {"tdbS": epoch, "distanceKm": math.hypot(*state[:3]), "state": state}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--library", default=os.getenv("SOLAR_SIM_CSPICE_LIBRARY", "D:/SolarSimData/reference/cspice/cspice.dll"))
    parser.add_argument("--kernel", action="append", required=True)
    parser.add_argument("--target", type=int, required=True)
    parser.add_argument("--center", type=int, required=True)
    parser.add_argument("--start", type=float, required=True)
    parser.add_argument("--step", type=float, required=True)
    parser.add_argument("--count", type=int, required=True)
    parser.add_argument("--frame", default="J2000", choices=["J2000", "ECLIPJ2000"])
    parser.add_argument("--closest", action="store_true")
    args = parser.parse_args()
    if args.count < (2 if args.closest else 1) or not args.step > 0:
        parser.error("provide at least one increasing epoch, or two for --closest")
    spice = Spice(args.library, args.kernel)

    def state_at(seconds):
        return spice.state(args.target, args.center, seconds, args.frame)

    if args.closest:
        out = nearest(state_at, args.start, args.start + (args.count - 1) * args.step)
    else:
        out = [state_at(args.start + i * args.step) for i in range(args.count)]
    print(json.dumps(out, allow_nan=False, separators=(",", ":")))


if __name__ == "__main__":
    main()
