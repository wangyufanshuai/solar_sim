/** X1 fixture geometry and real ephemeris isolation audit. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import type { TdbTime } from "../app/lib/astro/contract";
import type { FictionVector3 } from "../app/lib/fiction/sim/fictionReplayContract";

const require = createRequire(import.meta.url);
const {De440Kernel} = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const {De440Evaluator} = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const kernel = new De440Kernel(readFileSync(resolve(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp")));
const bodyIds = ["sun", "earth", "moon", "venus", "mercury"];
const epoch = (secondsSinceJ2000: number): TdbTime => ({scale: "TDB", secondsSinceJ2000});
const evaluator = new De440Evaluator(kernel, {
  start: epoch(-31557600), end: epoch(31557600), bodyIds, frame: "ICRF", center: "SSB",
}, "x1-isolation-check");
const comparisonEpochs = [-31557600, -86400, 0, 86400, 31557600];

function realStateBytes() {
  const numbers = comparisonEpochs.flatMap(seconds =>
    bodyIds.flatMap(id => {
      const state = evaluator.bodyState(id, epoch(seconds), "ICRF", "SSB");
      return [...state.posKm, ...state.velKmPerSec, ...evaluator.bodyOrientation(id, epoch(seconds))];
    }),
  );
  return Buffer.from(Float64Array.from(numbers).buffer);
}

const before = realStateBytes();
const {loadHourglassDemo, sampleFictionReplay} = require("../app/lib/fiction/sim/fictionReplay.ts") as typeof import("../app/lib/fiction/sim/fictionReplay");
const {HOURGLASS_G, HOURGLASS_ORBITS} = require("../app/lib/fiction/sim/hourglassSystem.ts") as typeof import("../app/lib/fiction/sim/hourglassSystem");
const replay = await loadHourglassDemo();

assert(replay.counterfactual);
assert.equal(replay.provenance.kind, "fixture");
assert.equal(replay.frame, "FICTION_HOURGLASS");
assert.equal(replay.epoch, "hourglass-era-zero");
assert.equal(replay.bodies.filter(body => body.kind === "star").length, 3);
assert(replay.bodies.every(body => body.counterfactual && body.id.startsWith("fiction:") && body.parameterSource));
assert.equal(replay.samples[0]!.elapsedJulianYears, 0);
assert.equal(replay.samples.at(-1)!.elapsedJulianYears, 0.75);

const dot = (a: FictionVector3, b: FictionVector3) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
let maxLightAngleErrorDeg = 0;
let maxFluxRelativeError = 0;
let maxFiniteDifferenceVelocityError = 0;
let sampledTimes = 0;
const [innerA, innerB, exterior] = replay.bodies;
assert(innerA?.id === "fiction:star/heng" && innerB?.id === "fiction:star/banhuo" && exterior?.id === "fiction:star/youtong");
const innerMass = innerA.massSolar + innerB.massSolar;
const outerSemimajorAxisAu = HOURGLASS_ORBITS.outerStar.semimajorAxisAu;
let maxDemoSemimajorAxisDifferenceAu = 0;
for (const sample of replay.samples) {
  const [a, b, c] = sample.states;
  const relative = (key: "posAu" | "velAuPerJulianYear") => c![key].map((value, index) =>
    value - (innerA.massSolar * a![key][index]! + innerB.massSolar * b![key][index]!) / innerMass,
  );
  const radius = Math.hypot(...relative("posAu"));
  const speed = Math.hypot(...relative("velAuPerJulianYear"));
  const axis = 1 / (2 / radius - speed ** 2 / (HOURGLASS_G * (innerMass + exterior.massSolar)));
  maxDemoSemimajorAxisDifferenceAu = Math.max(maxDemoSemimajorAxisDifferenceAu, Math.abs(axis - outerSemimajorAxisAu));
}
assert(maxDemoSemimajorAxisDifferenceAu < 1e-11);

const sampleTimes = replay.samples.flatMap((sample, i) => {
  const after = replay.samples[i + 1];
  return after ? [sample.elapsedJulianYears, (sample.elapsedJulianYears + after.elapsedJulianYears) / 2] : [sample.elapsedJulianYears];
});

for (const t of sampleTimes) {
  const sample = sampleFictionReplay(replay, t);
  const environment = sample.planetEnvironment;
  assert(environment && environment.lights.length === 3);
  assert.equal(environment.temperatureK.length, replay.latitudeDeg.length);
  assert(environment.temperatureK.every(value => Number.isFinite(value) && value > 0));
  const planet = sample.states.find(state => state.id === environment.planetId);
  assert(planet);
  for (const light of environment.lights) {
    const star = sample.states.find(state => state.id === light.starId);
    const body = replay.bodies.find(entry => entry.id === light.starId);
    assert(star && body?.kind === "star");
    const offset: FictionVector3 = [
      star.posAu[0] - planet.posAu[0], star.posAu[1] - planet.posAu[1], star.posAu[2] - planet.posAu[2],
    ];
    const [a,b,c] = light.directionFromPlanet, [x,y,z] = offset;
    assert(Math.abs(Math.hypot(a,b,c) - 1) < 1e-12);
    const angle = Math.atan2(Math.hypot(b*z-c*y, c*x-a*z, a*y-b*x), dot(light.directionFromPlanet, offset)) * 180 / Math.PI;
    maxLightAngleErrorDeg = Math.max(maxLightAngleErrorDeg, angle);
    const distanceSquaredM2 = dot(offset, offset) * replay.si.metresPerAu ** 2;
    const referenceFlux = body.luminosityW / (4 * Math.PI * distanceSquaredM2);
    maxFluxRelativeError = Math.max(maxFluxRelativeError, Math.abs(light.irradianceWm2 / referenceFlux - 1));
  }
  if (!replay.samples.some(sample => sample.elapsedJulianYears === t)) {
    const h = 1e-5;
    const lo = sampleFictionReplay(replay, t - h), hi = sampleFictionReplay(replay, t + h);
    for (const [i, state] of sample.states.entries()) {
      const differences = state.velAuPerJulianYear.map((value, j) =>
        value - (hi.states[i]!.posAu[j]! - lo.states[i]!.posAu[j]!) / (2*h),
      );
      maxFiniteDifferenceVelocityError = Math.max(maxFiniteDifferenceVelocityError, Math.hypot(...differences));
    }
  }
  sampledTimes++;
}

const after = realStateBytes();
assert(before.equals(after), "Loading and sampling X1 must preserve the real DE440 state bytes");
assert(maxLightAngleErrorDeg < 0.1);
assert(maxFluxRelativeError < 1e-12);
assert(maxFiniteDifferenceVelocityError < 1e-6);
const report = {
  passed: true, sampledTimes, orbitalKnots: replay.samples.length, maxLightAngleErrorDeg, maxFluxRelativeError,
  outerSemimajorAxisAu, maxDemoSemimajorAxisDifferenceAu,
  maxFiniteDifferenceVelocityErrorAuPerJulianYear: maxFiniteDifferenceVelocityError,
  ephemerisCheck: {states: comparisonEpochs.length * bodyIds.length, componentsPerState: 10, byteLength: before.length, sha256: createHash("sha256").update(before).digest("hex"), identical: true},
};
writeFileSync(new URL("../docs/handoff/x1-fixture-validation.json", import.meta.url), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report));
