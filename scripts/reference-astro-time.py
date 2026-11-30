"""Generate time-scale reference values using an unmodified IAU SOFA C library."""

import ctypes
import datetime
import json
import math
import os


library_path = os.environ["SOFA_REFERENCE_LIBRARY"]
sofa = ctypes.CDLL(library_path)
double = ctypes.c_double
integer = ctypes.c_int
double_pointer = ctypes.POINTER(double)

sofa.iauDtf2d.argtypes = [ctypes.c_char_p, integer, integer, integer, integer, integer, double, double_pointer, double_pointer]
sofa.iauDtf2d.restype = integer
sofa.iauDtdb.argtypes = [double] * 6
sofa.iauDtdb.restype = double
sofa.iauDat.argtypes = [integer, integer, integer, double, double_pointer]
sofa.iauDat.restype = integer
for name in ["iauUtctai", "iauTaitt", "iauTttai"]:
    function = getattr(sofa, name)
    function.argtypes = [double, double, double_pointer, double_pointer]
    function.restype = integer


def transform(name, date):
    first, second = double(), double()
    status = getattr(sofa, name)(*date, ctypes.byref(first), ctypes.byref(second))
    if status < 0:
        raise ValueError((name, status, date))
    return first.value, second.value


def seconds(date):
    return (date[0] - 2451545.0) * 86400.0 + date[1] * 86400.0


def reference(utc):
    first, second = double(), double()
    status = sofa.iauDtf2d(b"UTC", utc["year"], utc["month"], utc["day"],
                         utc["hour"], utc["minute"], utc["second"], ctypes.byref(first), ctypes.byref(second))
    if status < 0 or status & 2:
        raise ValueError(("iauDtf2d", status, utc))
    tai = transform("iauUtctai", (first.value, second.value))
    tt = transform("iauTaitt", tai)
    offset = sofa.iauDtdb(*tt, 0.0, 0.0, 0.0, 0.0)
    # Keep the small day fraction while constructing the rounded contract value.
    tdb_seconds = seconds((tt[0], tt[1] + offset / 86400.0))
    day_number = math.floor((tdb_seconds + 43200.0) / 86400.0)
    tdb_fraction = (tdb_seconds - (day_number * 86400.0 - 43200.0)) / 86400.0
    tt_from_tdb = (2451544.5 + day_number, tdb_fraction)
    for _ in range(3):
        inverse_offset = sofa.iauDtdb(*tt_from_tdb, 0.0, 0.0, 0.0, 0.0)
        tt_from_tdb = (2451544.5 + day_number, tdb_fraction - inverse_offset / 86400.0)
    tai_from_tdb = transform("iauTttai", tt_from_tdb)
    return dict(utc=utc, taiSeconds=seconds(tai), ttSeconds=seconds(tt), tdbSeconds=tdb_seconds,
                tdbMinusTtS=offset,
                inverseTaiSeconds=seconds(tai_from_tdb), inverseTtSeconds=seconds(tt_from_tdb))


inputs = [dict(year=year, month=month, day=day, hour=12, minute=34, second=56.123456789)
          for year in range(1960, 2101) for month, day in [(1, 1), (4, 15), (7, 1), (11, 16)]]
inputs.append(dict(year=2000, month=1, day=1, hour=12, minute=0, second=0.0))
for year in range(1961, 1973):
    for month in range(1, 13):
        date = datetime.date(year, month, 1)
        previous = date - datetime.timedelta(days=1)
        before, noon, after = double(), double(), double()
        sofa.iauDat(previous.year, previous.month, previous.day, 0.0, ctypes.byref(before))
        sofa.iauDat(previous.year, previous.month, previous.day, 0.5, ctypes.byref(noon))
        sofa.iauDat(year, month, 1, 0.0, ctypes.byref(after))
        adjustment = after.value - (before.value + 2 * (noon.value - before.value))
        if abs(adjustment) < 1e-8 or abs(adjustment) >= 1:
            continue
        for second in [59.0 + adjustment, 59.5 + adjustment, 59.999 + adjustment]:
            inputs.append(dict(year=previous.year, month=previous.month, day=previous.day,
                               hour=23, minute=59, second=second))
        inputs.append(dict(year=year, month=month, day=1, hour=0, minute=0, second=0.0))
for year in range(1972, 2018):
    for month in [1, 7]:
        date = datetime.date(year, month, 1)
        previous = date - datetime.timedelta(days=1)
        before, after = double(), double()
        sofa.iauDat(previous.year, previous.month, previous.day, 0.0, ctypes.byref(before))
        sofa.iauDat(year, month, 1, 0.0, ctypes.byref(after))
        if after.value - before.value != 1.0:
            continue
        for second in [59.0, 59.5, 60.0, 60.5, 60.999]:
            inputs.append(dict(year=previous.year, month=previous.month, day=previous.day,
                               hour=23, minute=59, second=second))
        inputs.append(dict(year=year, month=month, day=1, hour=0, minute=0, second=0.0))

print(json.dumps(dict(reference="IAU SOFA 2023-10-11 C", library=library_path,
                      samples=[reference(utc) for utc in inputs]), separators=(",", ":")))
