import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Vec3 } from "../app/lib/skyFrame";
import type { SolarDeflectionRay, SolarDeflectionReference } from "../app/lib/astro/solarDeflectionReference";
import type { S6NearStarTable } from "../app/lib/flight/s6NearStars";

const require = createRequire(import.meta.url);
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { timeScales } = require("../app/lib/astro/timeScales.ts") as typeof import("../app/lib/astro/timeScales");
const { S6_NEAR_STAR_FILE, S6_NEAR_STAR_COLUMNS, S6_PARSEC_M, apparentVisualMagnitude } =
  require("../app/lib/flight/s6NearStars.ts") as typeof import("../app/lib/flight/s6NearStars");
// Use the same pure PPN model that renders the eclipse page. The browser fixture loader
// has no dependency on rendering components.
const { GM_SUN_M3_S2, RAD_TO_ARCSEC, SOLAR_RADIUS_M, angleBetween, deflectionRad, deflectStar } =
  require("../app/components/flight/lightDeflection.ts") as typeof import("../app/components/flight/lightDeflection");
const { SOLAR_GM_M3_PER_S2, SPEED_OF_LIGHT_M_PER_S } =
  require("../app/lib/flight/cassiniShapiro.ts") as typeof import("../app/lib/flight/cassiniShapiro");

const root = join(import.meta.dirname, "..");
const fixtureFile = "app/lib/astro/fixtures/solar-deflection-reference.json";
const reportFile = "docs/handoff/s8-solar-deflection-report.json";
const kernel = readFileSync(process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp"));
const stellarArchive = readFileSync(join(process.env.SOLAR_SIM_S6_DATA_DIR ?? "D:/SolarSimData/catalogs/s6", S6_NEAR_STAR_FILE));
const catalog = JSON.parse(stellarArchive.toString("utf8")) as S6NearStarTable;
assert.equal(catalog.version, "s6-near-stars");
assert.deepEqual(catalog.columns, S6_NEAR_STAR_COLUMNS);
assert.ok(catalog.radiusPc >= 20 && catalog.stars[0]![5] === "Sol");
assert.equal(GM_SUN_M3_S2, SOLAR_GM_M3_PER_S2);

const epochUtc = "2017-08-21T18:26:00Z";
const epochTdb = timeScales(new Date(epochUtc)).tdb;
const sun = parseDe440Kernel(kernel).evaluateBodyRelative("sun", "earth", epochTdb.secondsSinceJ2000).posKm;
const observerSunDistanceM = 1000 * Math.hypot(...sun);
const displayMagnification = 1000;
const solarAngularRadiusRad = Math.asin(SOLAR_RADIUS_M / observerSunDistanceM);
const maxElongationRad = 8 * Math.PI / 180;
const normalized = (v: Readonly<Vec3>): Vec3 => {
  const length = Math.hypot(...v);
  if (!(length > 0) || !Number.isFinite(length)) throw new RangeError("Invalid ICRF direction");
  return [v[0] / length, v[1] / length, v[2] / length];
};
const cross = (a: Vec3, b: Vec3): Vec3 =>
  [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sunDirectionIcrf = normalized(sun);
const tangent = normalized(cross([0, 0, 1], sunDirectionIcrf));

function ray(direction: Vec3, gamma: 0 | 1): SolarDeflectionRay {
  const physical = deflectStar(direction, sunDirectionIcrf, observerSunDistanceM, 1, gamma);
  const magnified = deflectStar(direction, sunDirectionIcrf, observerSunDistanceM, displayMagnification, gamma);
  return {
    gamma, trueDirectionIcrf: direction,
    physicalDirectionIcrf: physical.shownDir, magnifiedDirectionIcrf: magnified.shownDir,
    trueElongationRad: physical.trueElongation,
    apparentElongationRad: physical.apparentElongation,
    deflectionArcsec: deflectionRad(physical.apparentElongation, observerSunDistanceM, gamma) * RAD_TO_ARCSEC,
    impactSolarRadii: observerSunDistanceM * Math.sin(physical.apparentElongation) / SOLAR_RADIUS_M,
  };
}

function limb(gamma: 0 | 1) {
  const theta = solarAngularRadiusRad - deflectionRad(solarAngularRadiusRad, observerSunDistanceM, gamma);
  return ray([
    Math.cos(theta) * sunDirectionIcrf[0] + Math.sin(theta) * tangent[0],
    Math.cos(theta) * sunDirectionIcrf[1] + Math.sin(theta) * tangent[1],
    Math.cos(theta) * sunDirectionIcrf[2] + Math.sin(theta) * tangent[2],
  ], gamma);
}

const stars: SolarDeflectionReference["stars"] = catalog.stars.flatMap(([x, y, z, absMagV, , name], index) => {
  if (index === 0) return [];
  // S6 heliocentric J2000 positions are held fixed. Apply geocentric parallax using the
  // DE440 geometric Sun vector at this epoch, keeping the same equatorial axes.
  const offset: Vec3 = [x + sun[0] * 1000 / S6_PARSEC_M, y + sun[1] * 1000 / S6_PARSEC_M, z + sun[2] * 1000 / S6_PARSEC_M];
  const direction = normalized(offset);
  const elongation = angleBetween(direction, sunDirectionIcrf);
  if (elongation < solarAngularRadiusRad || elongation > maxElongationRad) return [];
  return [{
    catalogRow: index, name, visualMagnitude: apparentVisualMagnitude(absMagV, Math.hypot(...offset)),
    gr: ray(direction, 1), newtonian: ray(direction, 0),
  }];
});
assert.ok(stars.length > 0, "The chosen sky field is empty in the S6 archive");
const sha256 = (value: Uint8Array) => createHash("sha256").update(value).digest("hex");

const data: SolarDeflectionReference = {
  schema: "solar-deflection-reference", model: "static monopole first-order PPN",
  epochUtc, epochTdb, observer: "geocentre", frame: "ICRF", sunDirectionIcrf, observerSunDistanceM,
  solarRadiusM: SOLAR_RADIUS_M, solarAngularRadiusRad, displayMagnification,
  limb: { gr: limb(1), newtonian: limb(0) }, stars,
  source: { ephemerisSha256: sha256(kernel), starCatalogSha256: sha256(stellarArchive), starCatalog: catalog.version },
};

/** Integrate the transverse 1PN acceleration along a straight ray, with z = b tan(u).
 * The incoming endpoint is at infinity, and the outgoing endpoint is the geocentre.
 */
function integrateStraightRay(theta: number, gamma: number): number {
  const b = observerSunDistanceM * Math.sin(theta);
  const start = -Math.PI / 2;
  const end = -start - theta;
  const steps = 2048;
  const step = (end - start) / steps;
  let sum = Math.cos(start) + Math.cos(end);
  for (let i = 1; i < steps; i++) sum += (i % 2 ? 4 : 2) * Math.cos(start + i * step);
  return (1 + gamma) * SOLAR_GM_M3_PER_S2 / (SPEED_OF_LIGHT_M_PER_S ** 2 * b) * (sum * step / 3);
}

const rays = [data.limb.gr, data.limb.newtonian, ...stars.flatMap(star => [star.gr, star.newtonian])];
const comparisons = rays.map(value => ({
  quadratureRelativeError: Math.abs(value.deflectionArcsec / (RAD_TO_ARCSEC * integrateStraightRay(value.apparentElongationRad, value.gamma)) - 1),
  directionResidualArcsec: Math.abs(RAD_TO_ARCSEC * angleBetween([...value.trueDirectionIcrf], [...value.magnifiedDirectionIcrf])
    - displayMagnification * value.deflectionArcsec),
}));
const maxQuadratureRelativeError = Math.max(...comparisons.map(item => item.quadratureRelativeError));
const maxMagnifiedDirectionResidualArcsec = Math.max(...comparisons.map(item => item.directionResidualArcsec));
const infiniteDistanceLimbArcsec = 4 * SOLAR_GM_M3_PER_S2 / (SPEED_OF_LIGHT_M_PER_S ** 2 * SOLAR_RADIUS_M) * RAD_TO_ARCSEC;
assert.ok(Math.abs(data.limb.gr.deflectionArcsec - 1.7512) < 5e-5);
assert.ok(Math.abs(data.limb.newtonian.deflectionArcsec / data.limb.gr.deflectionArcsec - 0.5) < 1e-14);
assert.ok(maxQuadratureRelativeError < 1e-11);
assert.ok(maxMagnifiedDirectionResidualArcsec < 1e-7);

const report = {
  fixture: fixtureFile,
  epochUtc, epochTdb, observerSunDistanceM, stars: stars.length, checkedRays: rays.length,
  grLimbArcsec: data.limb.gr.deflectionArcsec, newtonianLimbArcsec: data.limb.newtonian.deflectionArcsec,
  infiniteDistanceLimbArcsec, maxQuadratureRelativeError, maxMagnifiedDirectionResidualArcsec,
  source: data.source,
};
for (const [file, object] of [[fixtureFile, data], [reportFile, report]] as const) {
  const content = JSON.stringify(object, null, 2) + "\n";
  if (process.argv.includes("--write")) writeFileSync(join(root, file), content);
  else assert.equal(readFileSync(join(root, file), "utf8").replaceAll("\r\n", "\n"), content, file);
}
console.log(JSON.stringify(report, null, 2));
