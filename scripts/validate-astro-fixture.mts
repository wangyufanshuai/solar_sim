import { readFileSync } from "node:fs";

type Vec3 = [number, number, number];
type Sample = {
  tdb: { scale: "TDB"; secondsSinceJ2000: number };
  pos: Vec3;
  vel: Vec3;
  massKg: number;
  thrustN: Vec3;
  attitude: [number, number, number, number];
};

const fixture = JSON.parse(
  readFileSync("app/lib/astro/fixtures/artemis-i-demo.json", "utf8"),
) as {
  craftId: string;
  frame: string;
  origin: { bodyId: string };
  samples: Sample[];
  events: { tdb: Sample["tdb"]; kind: string; bodyId?: string; label?: string }[];
  provenance: { source: string; errorVsRefKm?: number };
};

const allowedEvents = new Set([
  "burn-start",
  "burn-end",
  "soi",
  "periapsis",
  "eclipse-in",
  "eclipse-out",
  "staging",
]);

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function norm(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function hermiteMidpoint(a: Sample, b: Sample, dt: number): Vec3 {
  const h00 = 0.5;
  const h10 = 0.125;
  const h01 = 0.5;
  const h11 = -0.125;
  return [
    h00 * a.pos[0] + h10 * dt * a.vel[0] + h01 * b.pos[0] + h11 * dt * b.vel[0],
    h00 * a.pos[1] + h10 * dt * a.vel[1] + h01 * b.pos[1] + h11 * dt * b.vel[1],
    h00 * a.pos[2] + h10 * dt * a.vel[2] + h01 * b.pos[2] + h11 * dt * b.vel[2],
  ];
}

assert(fixture.frame === "ICRF", "fixture frame must be ICRF");
assert(fixture.origin.bodyId === "earth", "fixture origin must be Earth");
assert(fixture.provenance.source === "fixture", "fixture provenance must be fixture");
assert(fixture.provenance.errorVsRefKm === undefined, "fixture cannot claim reference error");
assert(fixture.samples.length >= 2, "fixture needs at least two samples");

let maxRadiusErrorKm = 0;
let maxSpeedErrorKmPerSec = 0;
let maxRadialVelocityKmPerSec = 0;
let maxHermiteMidpointErrorKm = 0;
const referenceRadius = norm(fixture.samples[0]!.pos);
const referenceSpeed = norm(fixture.samples[0]!.vel);

for (let i = 0; i < fixture.samples.length; i += 1) {
  const sample = fixture.samples[i]!;
  assert(Number.isFinite(sample.tdb.secondsSinceJ2000), `sample ${i} has invalid TDB`);
  assert(sample.tdb.scale === "TDB", `sample ${i} has invalid time scale`);
  assert(sample.pos.length === 3 && sample.vel.length === 3, `sample ${i} vector shape`);
  assert(sample.thrustN.length === 3 && sample.attitude.length === 4, `sample ${i} display shape`);
  assert([...sample.pos, ...sample.vel, ...sample.thrustN, ...sample.attitude].every(Number.isFinite), `sample ${i} finite components`);
  assert(Math.abs(Math.hypot(...sample.attitude) - 1) < 1e-12, `sample ${i} unit attitude`);
  assert(Number.isFinite(sample.massKg) && sample.massKg > 0, `sample ${i} mass`);
  if (i > 0) {
    const previous = fixture.samples[i - 1]!;
    const dt = sample.tdb.secondsSinceJ2000 - previous.tdb.secondsSinceJ2000;
    assert(dt > 0, `sample ${i} TDB must increase`);
  }
  const radius = norm(sample.pos);
  const speed = norm(sample.vel);
  maxRadiusErrorKm = Math.max(maxRadiusErrorKm, Math.abs(radius - referenceRadius));
  maxSpeedErrorKmPerSec = Math.max(maxSpeedErrorKmPerSec, Math.abs(speed - referenceSpeed));
  maxRadialVelocityKmPerSec = Math.max(
    maxRadialVelocityKmPerSec,
    Math.abs(dot(sample.pos, sample.vel) / radius),
  );
}

for (let i = 0; i < fixture.samples.length - 1; i += 1) {
  const a = fixture.samples[i]!;
  const b = fixture.samples[i + 1]!;
  const dt = b.tdb.secondsSinceJ2000 - a.tdb.secondsSinceJ2000;
  const mid = hermiteMidpoint(a, b, dt);
  const midpointDirection: Vec3 = [a.pos[0] + b.pos[0], a.pos[1] + b.pos[1], a.pos[2] + b.pos[2]];
  const midpointNorm = norm(midpointDirection);
  const expected: Vec3 = midpointDirection.map((component) => (component / midpointNorm) * referenceRadius) as Vec3;
  maxHermiteMidpointErrorKm = Math.max(maxHermiteMidpointErrorKm, norm([
    mid[0] - expected[0],
    mid[1] - expected[1],
    mid[2] - expected[2],
  ]));
}

for (const event of fixture.events) {
  assert(allowedEvents.has(event.kind), `unsupported event kind ${event.kind}`);
  assert(Number.isFinite(event.tdb.secondsSinceJ2000), `event ${event.kind} has invalid TDB`);
  assert(event.tdb.scale === "TDB", `event ${event.kind} has invalid scale`);
  assert(event.tdb.secondsSinceJ2000 >= fixture.samples[0]!.tdb.secondsSinceJ2000
    && event.tdb.secondsSinceJ2000 <= fixture.samples[fixture.samples.length - 1]!.tdb.secondsSinceJ2000,
  `event ${event.kind} is outside the trajectory`);
}

assert(maxRadiusErrorKm < 1e-6, `radius drift ${maxRadiusErrorKm} km`);
assert(maxSpeedErrorKmPerSec < 1e-12, `speed drift ${maxSpeedErrorKmPerSec} km/s`);
assert(maxRadialVelocityKmPerSec < 1e-12, `radial velocity ${maxRadialVelocityKmPerSec} km/s`);
assert(maxHermiteMidpointErrorKm < 1, `Hermite midpoint error ${maxHermiteMidpointErrorKm} km`);

console.log(JSON.stringify({
  status: "passed",
  craftId: fixture.craftId,
  samples: fixture.samples.length,
  events: fixture.events.length,
  maxRadiusErrorKm,
  maxSpeedErrorKmPerSec,
  maxRadialVelocityKmPerSec,
  maxHermiteMidpointErrorKm,
}));
