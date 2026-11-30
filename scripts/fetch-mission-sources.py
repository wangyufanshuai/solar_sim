"""Download public NASA OEM and CelesTrak snapshots outside Git, with byte hashes."""
import argparse
import datetime
import hashlib
import json
from pathlib import Path
import urllib.request


def fetch(url, path, refresh=False):
    if path.exists() and not refresh:
        print(f"Kept existing snapshot {path}")
        return
    with urllib.request.urlopen(url, timeout=25) as response:
        data = response.read(8 * 1024 * 1024 + 1)
    if len(data) > 8 * 1024 * 1024:
        raise ValueError("Mission source exceeds the 8 MiB limit")
    path.parent.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256(data).hexdigest()
    if path.exists():
        previous = path.with_name(path.name + ".previous")
        previous.write_bytes(path.read_bytes())
    path.write_bytes(data)
    metadata = dict(url=url, retrievedAt=datetime.datetime.now(datetime.timezone.utc).isoformat(),
                    bytes=len(data), sha256=digest)
    path.with_suffix(path.suffix + ".source.json").write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
    print(f"Saved {path.name}: {len(data)} bytes, sha256 {digest}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, default=Path("D:/SolarSimData/missions"))
    parser.add_argument("--refresh", action="store_true", help="Replace a snapshot, retaining one previous file")
    args = parser.parse_args()
    for ext in ["txt", "xml"]:
        name = f"ISS.OEM_J2K_EPH.{ext}"
        fetch(f"https://nasa-public-data.s3.amazonaws.com/iss-coords/current/ISS_OEM/{name}", args.directory / "iss" / name, args.refresh)
    for name, query in [("iss", "CATNR=25544"), ("starlink", "GROUP=starlink")]:
        fetch(f"https://celestrak.org/NORAD/elements/gp.php?{query}&FORMAT=TLE", args.directory / "tle" / f"{name}.tle", args.refresh)
