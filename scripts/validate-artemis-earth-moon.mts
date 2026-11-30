import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { ArtemisReplay } from "../app/lib/flight/artemisReplay";

const require = createRequire(import.meta.url);
const { prepareArtemisEarthMoonPlayback } = require("../app/lib/flight/artemisEarthMoon.ts") as typeof import("../app/lib/flight/artemisEarthMoon");
const { createArtemisPlayback } = require("../app/lib/flight/flightPlayback.ts") as typeof import("../app/lib/flight/flightPlayback");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { createDe440EphemerisService } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { DE440S_METADATA } = require("../app/lib/astro/de440Asset.ts") as typeof import("../app/lib/astro/de440Asset");
const { sha256Hex } = require("../app/lib/astro/sha256.ts") as typeof import("../app/lib/astro/sha256");

const raw = JSON.parse(readFileSync(join(process.env.SOLAR_SIM_ARTEMIS_DIR ?? "D:/SolarSimData/missions/artemis-i", "artemis-i-replay.json"), "utf8")) as ArtemisReplay;
const path = process.env.SOLAR_SIM_EPHEMERIS_FILE ?? join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp");
const bytes = Uint8Array.from(readFileSync(path));
assert.equal(await sha256Hex(bytes.buffer), DE440S_METADATA.sha256);
const archive = createArtemisPlayback(raw);
const service = createDe440EphemerisService(parseDe440Kernel(bytes), { revision: DE440S_METADATA.revision });
const replay = await prepareArtemisEarthMoonPlayback(archive, service);
const epochs = [
  ...new Set([
    archive.startS, archive.endS, ...archive.events.map(({ timeS }) => timeS),
    ...Array.from({ length: 512 }, (_, i) => archive.startS + (i + 0.5) * (archive.endS - archive.startS) / 512),
  ]),
];
const positions = epochs.map(timeS => archive.stateAt(timeS)?.posKm ?? null);

const crosscheck = spawnSync(process.env.SOLAR_SIM_PYTHON ?? "python", ["-c", `
import json
import sys
import numpy as np
import spiceypy as spice

def lunar_basis(moon):
    x = moon[:3] / np.linalg.norm(moon[:3])
    normal = np.cross(moon[:3], moon[3:])
    z = normal / np.linalg.norm(normal)
    return np.array([x, np.cross(z, x), z])

spice.furnsh(sys.argv[1])
epochs, positions = json.load(sys.stdin)
fixed = lunar_basis(spice.spkez(301, epochs[0], "J2000", "NONE", 399)[0])
results = []
for et, position in zip(epochs, positions):
    moon = spice.spkez(301, et, "J2000", "NONE", 399)[0]
    frames = (lunar_basis(moon), fixed)
    results.append([[(axes @ moon[:3]).tolist(), (axes @ position).tolist() if position is not None else None] for axes in frames])
json.dump(results, sys.stdout)
`, path], {
  input: JSON.stringify([epochs, positions]), encoding: "utf8", timeout: 60_000, maxBuffer: 2 * 1024 ** 2, windowsHide: true,
  env: { ...process.env, OPENBLAS_NUM_THREADS: "1", OMP_NUM_THREADS: "1" },
});
assert.ifError(crosscheck.error);
assert.equal(crosscheck.status, 0, crosscheck.stderr);
const expected = JSON.parse(crosscheck.stdout) as [number[], number[] | null][][];
assert.equal(expected.length, epochs.length);
const differenceM = (a: readonly number[], b: readonly number[]) => Math.hypot(...a.map((v, i) => v - b[i]!)) * 1000;
let maxMoonM = 0, maxCraftM = 0;
for (const [i, timeS] of epochs.entries()) {
  for (const [k, frame] of (["rotating", "inertial"] as const).entries()) {
    const actual = replay.stateAt(timeS, frame);
    assert.ok(actual);
    const [moon, craft] = expected[i]![k]!;
    maxMoonM = Math.max(maxMoonM, differenceM(actual.moonKm, moon));
    if (craft) {
      assert.ok(actual.craftKm);
      maxCraftM = Math.max(maxCraftM, differenceM(actual.craftKm, craft));
    } else assert.equal(actual.craftKm, null);
  }
}
assert.ok(maxMoonM < 1e-3 && maxCraftM < 1e-3);
assert.equal(archive.events.length, 15);
const covered = archive.events.filter(({ source }) => source.coverage === "covered").length;
assert.equal(covered, 10);
console.log(JSON.stringify({ epochs: epochs.length, frames: 2, maxMoonM, maxCraftM, timelineEvents: archive.events.length, covered }, null, 2));
