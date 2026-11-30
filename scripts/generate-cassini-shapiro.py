"""Sample the 2002 Cassini solar-conjunction geometry from local CSPICE kernels.

The archive holds geometric ICRF states (km, km/s) and independent CSPICE CN
light times (s) at Earth reception nodes. The TypeScript model computes the
Shapiro delay and its derivative from the sampled states.
"""

from __future__ import annotations

import argparse
import ctypes as c
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile

from spiceypy.utils.support_types import SpiceCell

J2000 = datetime(2000, 1, 1, 12)
NODES_STEP_S = 600
PAD_S = 6 * 3600
BODY_IDS = {"sun": 10, "earth": 399, "cassini": -82}


def epoch_tdb(text: str) -> int:
    """Convert a calendar label already in TDB to TDB seconds since J2000."""
    return int((datetime.fromisoformat(text) - J2000).total_seconds())


def file_identity(path: Path) -> dict:
    with path.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    return {"name": path.name, "bytes": path.stat().st_size, "sha256": digest}


def load_cspice(path: Path):
    lib = c.CDLL(str(path.resolve()))
    double_ptr = c.POINTER(c.c_double)
    lib.erract_c.argtypes = [c.c_char_p, c.c_int, c.c_char_p]
    lib.erract_c(b"SET", 0, b"RETURN")
    lib.errprt_c.argtypes = [c.c_char_p, c.c_int, c.c_char_p]
    lib.errprt_c(b"SET", 0, b"NONE")
    lib.furnsh_c.argtypes = [c.c_char_p]
    lib.spkcov_c.argtypes = [c.c_char_p, c.c_int, c.POINTER(SpiceCell)]
    lib.spkez_c.argtypes = [c.c_int, c.c_double, c.c_char_p, c.c_char_p, c.c_int, double_ptr, double_ptr]
    lib.failed_c.restype = c.c_int
    lib.reset_c.argtypes = []
    lib.getmsg_c.argtypes = [c.c_char_p, c.c_int, c.c_char_p]
    lib.tkvrsn_c.argtypes = [c.c_char_p]
    lib.tkvrsn_c.restype = c.c_char_p
    return lib


def check_spice(lib) -> None:
    if not lib.failed_c():
        return
    message = c.create_string_buffer(2048)
    lib.getmsg_c(b"LONG", len(message), message)
    lib.reset_c()
    raise RuntimeError(message.value.decode("ascii", errors="replace"))


def spkez(lib, target: int, observer: int, epoch: float, correction: bytes):
    state = (c.c_double * 6)()
    light_time = c.c_double()
    lib.spkez_c(target, epoch, b"J2000", correction, observer, state, c.byref(light_time))
    check_spice(lib)
    return list(state), light_time.value


def kernel_coverage(lib, path: Path, target: int) -> list[tuple[float, float]]:
    window = SpiceCell.double(4096)
    lib.spkcov_c(os.fsencode(path.resolve()), target, c.byref(window))
    check_spice(lib)
    bounds = list(window)
    return list(zip(bounds[::2], bounds[1::2]))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    mission = Path(os.environ.get("SOLAR_SIM_CASSINI_DIR", "D:/SolarSimData/missions/cassini"))
    ephemeris = Path(os.environ.get("SOLAR_SIM_EPHEMERIS_DIR", "D:/SolarSimData/ephemeris"))
    parser.add_argument("--library", default=os.environ.get("CSPICE_LIBRARY", "D:/SolarSimData/reference/cspice/cspice.dll"), type=Path)
    parser.add_argument("--de440", default=os.environ.get("SOLAR_SIM_EPHEMERIS_FILE", ephemeris / "de440s.bsp"), type=Path)
    parser.add_argument("--cassini", default=os.environ.get("CASSINI_SPK_FILE", mission / "041014R_SCPSE_01066_04199.bsp"), type=Path)
    parser.add_argument("--output", default=mission / "cassini-cspice-2002.json", type=Path)
    parser.add_argument("--state-step", default=600, type=int, help="Regular state interval in seconds, a divisor of 600.")
    args = parser.parse_args()
    if not (args.state_step > 0 and NODES_STEP_S % args.state_step == 0):
        parser.error("--state-step must be a positive divisor of 600")
    for path in (args.library, args.de440, args.cassini):
        if not path.is_file():
            raise FileNotFoundError(f"Missing local CSPICE input: {path}")

    # The paper's experiment window is June 6–July 7. The wider curve provides context on both sides.
    start = epoch_tdb("2002-05-22")
    end = epoch_tdb("2002-07-22")
    state_start = start - PAD_S
    state_end = end + PAD_S
    lib = load_cspice(args.library)
    coverage = kernel_coverage(lib, args.cassini, BODY_IDS["cassini"])
    if not any(lo <= state_start and hi >= state_end for lo, hi in coverage):
        raise ValueError(f"Cassini SPK must cover padded TDB interval {state_start}–{state_end}; found {coverage}")
    # Load DE440s last so its Earth and Sun segments take priority over mission-era planets.
    for path in (args.cassini, args.de440):
        lib.furnsh_c(os.fsencode(path.resolve()))
        check_spice(lib)

    states = {
        name: [spkez(lib, target, 0, t, b"NONE")[0] for t in range(state_start, state_end + 1, args.state_step)]
        for name, target in BODY_IDS.items()
    }
    reference = []
    for receive in range(start, end + 1, NODES_STEP_S):
        _, down = spkez(lib, -82, 399, receive, b"CN")
        _, up = spkez(lib, 399, -82, receive - down, b"CN")
        reference.append([receive, up, down])

    data = {
        "schema": "cassini-cspice-geometry-v1",
        "timeScale": "TDB",
        "frame": "ICRF",
        "center": "SSB",
        "source": {
            "toolkit": lib.tkvrsn_c(b"TOOLKIT").decode("ascii"),
            "cassiniNaifId": BODY_IDS["cassini"],
            "cassini": file_identity(args.cassini),
            "cassiniCoverageTdbSeconds": coverage,
            "de440": file_identity(args.de440),
            "lightTimeCorrection": "CN",
        },
        "stateStartTdbSeconds": state_start,
        "stateStepS": args.state_step,
        "statesKmAndKmPerSec": states,
        "receptionStepS": NODES_STEP_S,
        "experimentWindowTdbSeconds": [epoch_tdb("2002-06-06"), epoch_tdb("2002-07-08")],
        "reference": reference,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    output = None
    try:
        with NamedTemporaryFile(dir=args.output.parent, suffix=".part", delete=False, mode="w", encoding="utf8", newline="\n") as stream:
            output = Path(stream.name)
            json.dump(data, stream, separators=(",", ":"), allow_nan=False)
            stream.write("\n")
        output.replace(args.output)
    finally:
        if output is not None:
            output.unlink(missing_ok=True)
    print(json.dumps({"output": str(args.output), "stateCountPerBody": len(states["cassini"]), "referenceCount": len(reference)}))


if __name__ == "__main__":
    main()
