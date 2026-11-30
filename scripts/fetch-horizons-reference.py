"""Fetch geometric ICRF state references from the JPL Horizons public API."""
import argparse
import csv
import datetime
import json
from pathlib import Path
import urllib.parse
import urllib.request
import urllib.error
import time


def fetch_vectors(target, center, epochs, cache_directory):
    if len(epochs) > 50:
        parts = [fetch_vectors(target, center, epochs[i:i+50], cache_directory / f"part-{i}")
                 for i in range(0, len(epochs), 50)]
        return dict(targetNaifId=target, centerNaifId=center, frame="ICRF", correction="NONE",
                    rows=[row for part in parts for row in part["rows"]])
    parameters = dict(format="json", COMMAND=f"'{target}'", CENTER=f"'500@{center}'",
                      OBJ_DATA="'NO'", MAKE_EPHEM="'YES'", EPHEM_TYPE="'VECTORS'",
                      TLIST="'" + "\n".join(format(epoch, '.12f') for epoch in epochs) + "'",
                      OUT_UNITS="'KM-S'", REF_PLANE="'FRAME'", REF_SYSTEM="'ICRF'",
                      VEC_CORR="'NONE'", VEC_TABLE="'2'", CSV_FORMAT="'YES'")
    url = "https://ssd.jpl.nasa.gov/api/horizons.api?" + urllib.parse.urlencode(parameters)
    cache = cache_directory / f"{target}-{center}.json"
    if cache.exists():
        cached = json.loads(cache.read_text())
        if cached.get("url") == url:
            payload = cached["payload"]
        else:
            payload = fetch_payload(url)
    else:
        payload = fetch_payload(url)
    text = payload.get("result", "")
    if "$$SOE" not in text or "$$EOE" not in text:
        raise ValueError(f"Horizons target {target}: {payload.get('error', text[:300])}")
    cache_directory.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(dict(url=url, payload=payload)), encoding="utf-8")
    rows = []
    for fields in csv.reader(text.split("$$SOE", 1)[1].split("$$EOE", 1)[0].strip().splitlines()):
        rows.append(dict(jdTdb=float(fields[0]), posKm=[float(value) for value in fields[2:5]],
                         velKmPerSec=[float(value) for value in fields[5:8]]))
    if len(rows) != len(epochs):
        raise ValueError(f"Unexpected row count for {target}: {len(rows)}")
    return dict(targetNaifId=target, centerNaifId=center, frame="ICRF", correction="NONE", rows=rows)


def fetch_payload(url):
    for attempt in range(3):
        try:
            with urllib.request.urlopen(url, timeout=55) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            if attempt == 2 or error.code not in [429, 502, 503, 504]:
                raise
            time.sleep(attempt + 1)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--targets", default="1,2,3,4,5,6,7,8,9,10,199,299,301,399")
    parser.add_argument("--center", type=int, default=0)
    parser.add_argument("--epochs", default="2433282.5,2451545,2451575,2451910,2455197.5,2459900.0839,2461360.5,2488069.5")
    parser.add_argument("--output", default="scripts/fixtures/de440-horizons.json")
    parser.add_argument("--flight", action="store_true", help="Fetch Juno/New Horizons 30-day and ISS 2-hour references")
    arguments = parser.parse_args()
    if arguments.flight:
        cases = []
        for name, target, center, times in [
            ("Juno-cruise", -61, 10, range(0, 31*86400, 86400)),
            ("New-Horizons-cruise", -98, 10, range(0, 31*86400, 86400)),
            ("ISS-short-arc", -125544, 399, range(0, 7201, 60)),
        ]:
            result = fetch_vectors(target, center, [2456000.5+t/86400 for t in times],
                                   Path("output/horizons-reference/flight"))
            result["name"] = name
            cases.append(result)
            print(name, len(result["rows"]), flush=True)
        output = "scripts/fixtures/flight-horizons.json" if arguments.output == parser.get_default("output") else arguments.output
        Path(output).write_text(json.dumps(dict(source="JPL Horizons API",
            retrievedAt=datetime.datetime.now(datetime.timezone.utc).isoformat(), cases=cases), indent=2)+"\n", encoding="utf-8")
        raise SystemExit(0)
    epochs = [float(value) for value in arguments.epochs.split(",")]
    states = []
    for target in map(int, arguments.targets.split(",")):
        states.append(fetch_vectors(target, arguments.center, epochs, Path("output/horizons-reference")))
        print(f"Horizons target {target}: {len(states[-1]['rows'])} states", flush=True)
    output = Path(arguments.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(dict(source="JPL Horizons API", retrievedAt=datetime.datetime.now(datetime.timezone.utc).isoformat(),
                                      endpoint="https://ssd.jpl.nasa.gov/api/horizons.api", states=states), indent=2) + "\n", encoding="utf-8")
