"""Regenerate F6 references with stdlib Decimal and native NAIF CSPICE. No downloads."""
import argparse
import ctypes as ct
from decimal import Decimal, localcontext
import hashlib
import json
import os
from pathlib import Path


def decimal_worldlines():
    rows = []
    with localcontext() as context:
        context.prec = 80
        c = Decimal(299792458)
        acceleration = Decimal.from_float(9.80665)
        for seconds in [0.0, 1e-6, 0.1, 1.0, 86400.0, 31557600.0, 45000000.0]:
            tau = Decimal.from_float(seconds)
            rapidity = acceleration * tau / c
            exponential = rapidity.exp()
            sinh = (exponential - 1 / exponential) / 2
            cosh = (exponential + 1 / exponential) / 2
            rows.append({
                "properTimeS": seconds,
                "properAccelerationMPerSec2": float(acceleration),
                "coordinateTimeS": float(c / acceleration * sinh),
                "positionM": float(c * c / acceleration * (cosh - 1)),
                "velocityMPerSec": float(c * sinh / cosh),
                "gamma": float(cosh),
            })
    return rows


def cspice_light_times(library_path, kernel_path):
    library = ct.CDLL(str(library_path))
    library.erract_c.argtypes = [ct.c_char_p, ct.c_int, ct.c_char_p]
    library.erract_c(b"SET", 0, b"RETURN")
    library.failed_c.restype = ct.c_int
    library.getmsg_c.argtypes = [ct.c_char_p, ct.c_int, ct.c_char_p]
    library.furnsh_c.argtypes = [ct.c_char_p]
    library.spkez_c.argtypes = [ct.c_int, ct.c_double, ct.c_char_p, ct.c_char_p,
                               ct.c_int, ct.POINTER(ct.c_double), ct.POINTER(ct.c_double)]
    library.tkvrsn_c.argtypes = [ct.c_char_p]
    library.tkvrsn_c.restype = ct.c_char_p

    def check():
        if library.failed_c():
            message = ct.create_string_buffer(2000)
            library.getmsg_c(b"LONG", len(message), message)
            raise RuntimeError(message.value.decode("ascii", errors="replace"))

    library.furnsh_c(str(kernel_path).encode("utf-8"))
    check()
    pairs = [("moon", 301, "earth", 399), ("sun", 10, "earth", 399),
             ("mars-barycenter", 4, "earth", 399), ("jupiter-barycenter", 5, "earth", 399),
             ("neptune-barycenter", 8, "earth", 399), ("earth", 399, "moon", 301)]
    rows = []
    for emitter, target, receiver, observer in pairs:
        for seconds in [0.0, 691200.0, 721879253.184, 3000000000.0]:
            state = (ct.c_double * 6)()
            light_time = ct.c_double()
            library.spkez_c(target, seconds, b"J2000", b"CN", observer, state, ct.byref(light_time))
            check()
            rows.append({"emitterId": emitter, "receiverId": receiver,
                         "targetNaifId": target, "observerNaifId": observer,
                         "receptionTdbS": seconds, "lightTimeSeconds": light_time.value,
                         "observerToEmitterKm": list(state)[:3]})
    library.kclear_c()
    return {"toolkit": library.tkvrsn_c(b"TOOLKIT").decode("ascii"),
            "aberration": "CN", "frame": "J2000", "rows": rows}


def main():
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--library", type=Path, default=Path(os.getenv(
        "CSPICE_REFERENCE_LIBRARY", r"D:\SolarSimData\reference\cspice\cspice.dll")))
    parser.add_argument("--kernel", type=Path, default=Path(os.getenv(
        "SOLAR_SIM_EPHEMERIS_DIR", r"D:\SolarSimData\ephemeris")) / "de440s.bsp")
    parser.add_argument("--output", type=Path, default=root / "scripts/fixtures/relativistic-flight-reference.json")
    args = parser.parse_args()
    result = {
        "decimalMethod": "Python stdlib Decimal, 80 significant digits, inputs from exact binary64 values",
        "kernelSha256": hashlib.sha256(args.kernel.read_bytes()).hexdigest(),
        "worldlines": decimal_worldlines(),
        "cspice": cspice_light_times(args.library, args.kernel),
        "sources": ["https://naif.jpl.nasa.gov/pub/naif/toolkit_docs/C/req/abcorr.html",
                    "https://tf.nist.gov/general/pdf/2444.pdf",
                    "https://iers-conventions.obspm.fr/content/chapter11/tn36_c11.pdf"],
    }
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(json.dumps({"worldlines": len(result["worldlines"]),
                      "lightTimeReferences": len(result["cspice"]["rows"]),
                      "toolkit": result["cspice"]["toolkit"], "output": str(args.output)}))


if __name__ == "__main__":
    main()
