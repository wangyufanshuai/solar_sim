"""Trim the installed GMAT Type 2 rotation kernels and check them against CSPICE."""

import argparse
from dataclasses import dataclass
from datetime import datetime
from hashlib import file_digest, sha256
import json
import math
from pathlib import Path
import re
import struct

import numpy as np
import spiceypy as spice


ROOT = Path(__file__).resolve().parent.parent
DEFAULT_KERNEL_DIR = Path(r"D:\SolarSimData\reference\gmat\R2026a\data\planetary_coeff")
URI = "/data/flight/mission-orientation.bin"
ASSET = ROOT / "public" / URI.lstrip("/")
MANIFEST = ROOT / "app/lib/astro/missionOrientationManifest.json"
J2000 = datetime(2000, 1, 1, 12)
WINDOWS = (
    (-86400.0, 864000.0),
    tuple((day - J2000).total_seconds() for day in (datetime(2019, 1, 1), datetime(2031, 1, 1))),
)
LUNAR_FK = "SPICELunaFrameKernel.tf"
LSK = "SPICELeapSecondKernel.tls"
MAGIC = b"F10ORIEN"
FORMAT = 1
MAX_ROTATION_ERROR_RAD = 2e-12


@dataclass(frozen=True)
class Kernel:
    id: str
    file: str
    body: str
    frame: str
    pck_class_id: int
    base_frame: str
    base_id: int


# Lower priority files are furnished and packed first. Later segments win at a
# shared endpoint, including the first and final epoch of the high-precision PCK.
KERNELS = (
    Kernel("earth-long-term", "SPICEEarthPredictedKernel.bpc", "earth", "ITRF93", 3000, "ECLIPJ2000", 17),
    Kernel("earth-historical", "SPICEEarthCurrentKernel.bpc", "earth", "ITRF93", 3000, "ECLIPJ2000", 17),
    Kernel("earth-high-precision", "earth_latest_high_prec.bpc", "earth", "ITRF93", 3000, "ECLIPJ2000", 17),
    Kernel("moon-de421", "SPICELunaCurrentKernel.bpc", "moon", "MOON_PA_DE421", 31006, "J2000", 1),
)


@dataclass(frozen=True)
class Segment:
    kernel_index: int
    start: float
    stop: float
    initial: float
    interval: float
    first_index: int
    rows: np.ndarray

    def record_at(self, tdb: float) -> np.ndarray:
        index = math.floor((tdb - self.initial) / self.interval) - self.first_index
        return self.rows[min(max(index, 0), len(self.rows) - 1)]


def file_receipt(path: Path) -> dict:
    with path.open("rb") as source:
        digest = file_digest(source, "sha256").hexdigest()
    return {"fileName": path.name, "byteLength": path.stat().st_size, "sha256": digest}


def coverage(path: Path, kernel: Kernel) -> tuple[float, float]:
    window = spice.pckcov(str(path), kernel.pck_class_id)
    if spice.wncard(window) != 1:
        raise ValueError(f"{path.name} must provide one connected {kernel.frame} coverage interval")
    return spice.wnfetd(window, 0)


def require_pck_header(path: Path) -> None:
    with path.open("rb") as source:
        header = source.read(96)
    byte_order = {b"LTL-IEEE": "<", b"BIG-IEEE": ">"}.get(header[88:96])
    if header[:8] != b"DAF/PCK " or byte_order is None or struct.unpack_from(byte_order + "ii", header, 8) != (2, 5):
        raise ValueError(f"{path.name} is outside the DAF/PCK ND=2, NI=5 format")


def last_observed_utc(handle: int) -> str:
    done = False
    while not done:
        count, lines, done = spice.dafec(handle, 128, 512)
        for line in lines[:count]:
            match = re.search(r"UTC Epoch of last datum:\s*(.+? UTC)\s*$", line)
            if match:
                return match.group(1)
    raise ValueError("Missing last observed UTC epoch in Earth PCK comments")


def trim_kernel(
    path: Path, kernel_index: int, windows: tuple[tuple[float, float], ...], full_coverage: tuple[float, float],
) -> tuple[list[Segment], dict]:
    kernel = KERNELS[kernel_index]
    asset_windows = tuple(
        (max(lo, full_coverage[0]), min(hi, full_coverage[1]))
        for lo, hi in windows if lo <= full_coverage[1] and full_coverage[0] <= hi
    )
    require_pck_header(path)
    handle = spice.dafopr(str(path))
    segments = []
    try:
        observed_utc = last_observed_utc(handle) if kernel.body == "earth" else None
        spice.dafbfs(handle)
        while spice.daffna():
            times, integers = spice.dafus(spice.dafgs(), 2, 5)
            class_id, base_id, pck_type, first_address, last_address = map(int, integers)
            if (class_id, base_id, pck_type) != (kernel.pck_class_id, kernel.base_id, 2):
                raise ValueError(f"Unexpected frame or non-Type-2 segment in {path.name}")
            for lo, hi in asset_windows:
                lo, hi = max(lo, float(times[0])), min(hi, float(times[1]))
                if lo > hi:
                    continue
                initial, interval, raw_size, raw_count = map(float, spice.dafgda(handle, last_address - 3, last_address))
                size, count = int(raw_size), int(raw_count)
                if (
                    interval <= 0 or size != raw_size or count != raw_count or count < 1
                    or size < 5 or (size - 2) % 3 or size * count + 4 != last_address - first_address + 1
                ):
                    raise ValueError(f"Invalid Type 2 directory in {path.name}")
                first = min(max(math.floor((lo - initial) / interval), 0), count - 1)
                last = min(max(math.floor((hi - initial) / interval), 0), count - 1)
                rows = spice.dafgda(handle, first_address + first * size, first_address + (last + 1) * size - 1)
                rows = rows.reshape(-1, size).astype("<f8", copy=False)
                if not np.isfinite(rows).all() or not (rows[:, 1] > 0).all():
                    raise ValueError(f"Invalid Type 2 record in {path.name}")
                segments.append(Segment(kernel_index, lo, hi, initial, interval, first, rows))
    finally:
        spice.dafcls(handle)
    return segments, {
        "id": kernel.id,
        "body": kernel.body,
        "frame": kernel.frame,
        "frameId": spice.namfrm(kernel.frame),
        "pckClassId": kernel.pck_class_id,
        "baseFrame": kernel.base_frame,
        "baseFrameId": kernel.base_id,
        **file_receipt(path),
        "coverageTdbSeconds": full_coverage,
        "lastObservedUtc": observed_utc,
        "lastObservedTdbSeconds": spice.str2et(observed_utc) if observed_utc else None,
        "assetWindowsTdbSeconds": asset_windows,
        "recordCount": sum(len(segment.rows) for segment in segments),
    }


def pack_asset(segments: list[Segment]) -> bytes:
    header = struct.pack("<8sII", MAGIC, FORMAT, len(segments))
    directory = bytearray()
    for segment in segments:
        count, size = segment.rows.shape
        directory.extend(struct.pack(
            "<IIIIdddd", segment.kernel_index, (size - 2) // 3, count, segment.first_index,
            segment.start, segment.stop, segment.initial, segment.interval,
        ))
    return b"".join((header, directory, *(segment.rows.tobytes() for segment in segments)))


def rz(angle: float) -> np.ndarray:
    c, s = math.cos(angle), math.sin(angle)
    return np.array(((c, -s, 0.0), (s, c, 0.0), (0.0, 0.0, 1.0)))


def rx(angle: float) -> np.ndarray:
    c, s = math.cos(angle), math.sin(angle)
    return np.array(((1.0, 0.0, 0.0), (0.0, c, -s), (0.0, s, c)))


def rotation_difference(left: np.ndarray, right: np.ndarray) -> float:
    relative = left @ right.T
    sine = math.hypot(
        relative[2, 1] - relative[1, 2],
        relative[0, 2] - relative[2, 0],
        relative[1, 0] - relative[0, 1],
    ) / 2
    return math.atan2(sine, (np.trace(relative) - 1) / 2)


def verify_body(body: str, segments: list[Segment]) -> dict:
    segments = [segment for segment in segments if KERNELS[segment.kernel_index].body == body]
    by_start = sorted(segments, key=lambda segment: segment.start)
    for lo, hi in WINDOWS:
        end = lo
        for segment in by_start:
            if segment.stop < lo or segment.start > hi:
                continue
            if segment.start > end:
                raise ValueError(f"Gap in {body} asset coverage at {end}")
            end = max(end, segment.stop)
        if end < hi:
            raise ValueError(f"Missing {body} asset coverage after {end}")

    centers = set()
    seams = set()
    for segment in segments:
        centers.update(float(t) for t in segment.rows[:, 0] if segment.start <= t <= segment.stop)
        seams.update((segment.start, segment.stop))
        for i in range(segment.first_index + 1, segment.first_index + len(segment.rows)):
            epoch = segment.initial + i * segment.interval
            if segment.start <= epoch <= segment.stop:
                seams.add(epoch)
    probes = set()
    for epoch in seams:
        for t in (epoch - 0.001, math.nextafter(epoch, -math.inf), epoch, math.nextafter(epoch, math.inf), epoch + 0.001):
            if any(lo <= t <= hi for lo, hi in WINDOWS):
                probes.add(t)

    base_to_j2000 = spice.pxform("ECLIPJ2000", "J2000", 0.0) if body == "earth" else np.eye(3)
    stats = {}
    for label, epochs in (("centers", centers), ("seamProbes", probes)):
        max_angle = 0.0
        max_element = 0.0
        for t in sorted(epochs):
            segment = next(segment for segment in reversed(segments) if segment.start <= t <= segment.stop)
            row = segment.record_at(t)
            midpoint, halfspan = row[:2]
            normalized = (t - midpoint) / halfspan
            a1, a2, a3 = np.polynomial.chebyshev.chebval(normalized, row[2:].reshape(3, -1).T)
            actual = base_to_j2000 @ rz(a1) @ rx(a2) @ rz(a3)
            reference = spice.pxform(KERNELS[segment.kernel_index].frame, "J2000", t)
            max_angle = max(max_angle, rotation_difference(actual, reference))
            max_element = max(max_element, float(np.max(np.abs(actual - reference))))
        if max_angle > MAX_ROTATION_ERROR_RAD:
            raise ValueError(f"{body} {label} exceeded the CSPICE rotation tolerance: {max_angle:.6g} rad")
        stats[label] = {"count": len(epochs), "maxRotationRad": max_angle, "maxMatrixElement": max_element}
    return stats


def earth_source_jump(tdb: float, before: Path, after: Path) -> float:
    matrices = []
    for path in (before, after):
        spice.furnsh(str(path))
        try:
            matrices.append(spice.pxform("ITRF93", "J2000", tdb))
        finally:
            spice.unload(str(path))
    return rotation_difference(matrices[0], matrices[1])


def generate(kernel_dir: Path) -> tuple[bytes, bytes, dict]:
    paths = [kernel_dir / kernel.file for kernel in KERNELS]
    fk, lsk = kernel_dir / LUNAR_FK, kernel_dir.parent / "time" / LSK
    source_coverage = [coverage(path, kernel) for path, kernel in zip(paths, KERNELS)]
    start, stop = source_coverage[2]
    # Keep only the historical prefix and the long-term tail needed to fill
    # the requested windows. Keep the common endpoints for priority checks.
    requested = (
        tuple((max(lo, stop), hi) for lo, hi in WINDOWS if stop <= hi),
        tuple((lo, min(hi, start)) for lo, hi in WINDOWS if start >= lo),
        WINDOWS,
        WINDOWS,
    )
    segments, receipts = [], []
    spice.furnsh([str(lsk), str(fk), *(str(path) for path in paths)])
    for i, (path, windows, source_bounds) in enumerate(zip(paths, requested, source_coverage)):
        trimmed, receipt = trim_kernel(path, i, windows, source_bounds)
        segments.extend(trimmed)
        receipts.append(receipt)

    stats = {body: verify_body(body, segments) for body in ("earth", "moon")}
    spice.kclear()
    stats["earthSourceSeams"] = {
        "historicalToHighPrecisionRad": earth_source_jump(start, paths[1], paths[2]),
        "highPrecisionToLongTermRad": earth_source_jump(stop, paths[2], paths[0]),
    }
    asset = pack_asset(segments)
    manifest = {
        "url": URI,
        "format": FORMAT,
        "byteLength": len(asset),
        "sha256": sha256(asset).hexdigest(),
        "windowsTdbSeconds": WINDOWS,
        "kernels": receipts,
        "supportKernels": [file_receipt(fk), file_receipt(lsk)],
    }
    return asset, (json.dumps(manifest, indent=2) + "\n").encode("utf-8"), stats


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--kernel-dir", type=Path, default=DEFAULT_KERNEL_DIR)
    parser.add_argument("--check", action="store_true", help="verify existing derived files byte for byte")
    args = parser.parse_args()
    try:
        asset, manifest, stats = generate(args.kernel_dir)
    finally:
        spice.kclear()
    for path, content in ((ASSET, asset), (MANIFEST, manifest)):
        if path.is_file() and path.read_bytes() == content:
            continue
        if args.check:
            raise SystemExit(f"Missing or stale derived file: {path}")
        path.write_bytes(content)
    print(json.dumps({
        "assetBytes": len(asset),
        "assetSha256": sha256(asset).hexdigest(),
        "spiceToolkit": spice.tkvrsn("TOOLKIT"),
        **stats,
    }, indent=2))


if __name__ == "__main__":
    main()
