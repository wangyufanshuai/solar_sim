"""Regenerate F2 references using a real CSPICE library, not the TypeScript model."""
import argparse
import ctypes as c
import hashlib
import json
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument('--library', default='D:/SolarSimData/reference/cspice/cspice.dll')
parser.add_argument('--kernel', default='D:/SolarSimData/ephemeris/de440s.bsp')
parser.add_argument('--pck', default='D:/SolarSimData/reference/cspice/pck00011.tpc')
parser.add_argument('--output', default='scripts/fixtures/de440-cspice.json')
args = parser.parse_args()
lib = c.CDLL(args.library)
lib.erract_c.argtypes = [c.c_char_p, c.c_int, c.c_char_p]
lib.erract_c(b'SET', 0, b'RETURN')
lib.furnsh_c.argtypes = [c.c_char_p]
lib.spkez_c.argtypes = [c.c_int, c.c_double, c.c_char_p, c.c_char_p, c.c_int, c.POINTER(c.c_double), c.POINTER(c.c_double)]
lib.sxform_c.argtypes = [c.c_char_p, c.c_char_p, c.c_double, c.POINTER(c.c_double)]
lib.getmsg_c.argtypes = [c.c_char_p, c.c_int, c.c_char_p]


def check():
    if lib.failed_c():
        error = c.create_string_buffer(2048)
        lib.getmsg_c(b'LONG', len(error), error)
        raise RuntimeError(error.value.decode())


for path in [args.kernel, args.pck]:
    lib.furnsh_c(str(Path(path).resolve()).encode())
    check()
states, rotations = [], []
for target in [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 199, 299, 301, 399]:
    for seconds in [-4734072000, 0, 691200, 721879253.184, 4735368000]:
        state, light_time = (c.c_double * 6)(), c.c_double()
        lib.spkez_c(target, seconds, b'J2000', b'NONE', 0, state, c.byref(light_time))
        check()
        states.append(dict(targetNaifId=target, seconds=seconds, state=list(state)))
for body in ['sun', 'mercury', 'venus', 'earth', 'moon', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto']:
    for seconds in [0, 721879253.184, 3155760000]:
        transform = (c.c_double * 36)()
        lib.sxform_c(('IAU_' + body.upper()).encode(), b'J2000', seconds, transform)
        check()
        rotations.append(dict(body=body, seconds=seconds,
                              matrix=[transform[row * 6 + col] for row in range(3) for col in range(3)],
                              derivative=[transform[(row + 3) * 6 + col] for row in range(3) for col in range(3)]))
hashes = {Path(path).name: hashlib.sha256(Path(path).read_bytes()).hexdigest() for path in [args.kernel, args.pck]}
Path(args.output).write_text(json.dumps(dict(source='NAIF CSPICE, DE440s and PCK00011', sha256=hashes,
                                           states=states, rotations=rotations), indent=2) + '\n', encoding='utf-8')
print(json.dumps(dict(states=len(states), rotations=len(rotations), sha256=hashes)))
