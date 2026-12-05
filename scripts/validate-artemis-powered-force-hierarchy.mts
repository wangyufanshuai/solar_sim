import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const { DE440_GM } = require("../app/lib/astro/de440Constants.ts") as typeof import("../app/lib/astro/de440Constants");
const { iauRotation } = require("../app/lib/astro/iauOrientation.ts") as typeof import("../app/lib/astro/iauOrientation");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { gravityForMission } = require("../app/lib/flight/missionEnvironment.ts") as typeof import("../app/lib/flight/missionEnvironment");
const { integrateSpacecraftTrajectory } = require("../app/lib/flight/spacecraftDynamics.ts") as typeof import("../app/lib/flight/spacecraftDynamics");
const { thirdBodyForceFromEphemeris } = require("../app/lib/flight/ephemerisForces.ts") as typeof import("../app/lib/flight/ephemerisForces");
const { sampleImportedSegment } = require("../app/lib/flight/importedEphemeris.ts") as typeof import("../app/lib/flight/importedEphemeris");

const root = resolve(import.meta.dirname, "..");
const missionDirectory = process.env.SOLAR_SIM_ARTEMIS_DIR ?? "D:/SolarSimData/missions/artemis-i";
const kernelPath = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ?? join(
  process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris",
  "de440s.bsp",
));
const engineeringPath = join(root, "docs/handoff/f7-artemis-engineering-report.json");
const replayPath = join(missionDirectory, "artemis-i-replay.json");
const reportPath = join(root, "docs/handoff/f7-artemis-powered-force-hierarchy-report.json");
const arcDurationS = 50 * 60;
const outputStepS = 10;
const sourceCadenceS = 120;
const earthRadiusM = 6_378_137;
const lunarMeanRadiusKm = 1_737.4;

type ReplaySample = {
  tdb: { secondsSinceJ2000: number };
  pos: number[];
  vel: number[];
};

type EngineeringReport = {
  source: { de440sSha256: string };
  poweredFlyby: {
    initial: { tdb: { secondsSinceJ2000: number }; posKm: number[]; velKmPerSec: number[] };
    burn: {
      durationS: number;
      thrustN: number;
      ispS: number;
      directionIcrf: number[];
      initialMassKg: number;
      modeledDryMassKg: number;
    };
    ignition: { tdbSeconds: number };
    cutoff: { tdbSeconds: number };
  };
};

type ComparisonSample = {
  seconds: number;
  positionErrorM: number;
  velocityErrorMPerSec: number;
  differenceFromPointMassM: number;
  velocityDifferenceFromPointMassMPerSec: number;
  moonAltitudeKm: number;
};

const replay = JSON.parse(readFileSync(replayPath, "utf8")) as {
  trajectory: { samples: ReplaySample[] };
};
const engineering = JSON.parse(readFileSync(engineeringPath, "utf8")) as EngineeringReport;
const kernelBytes = readFileSync(kernelPath);
const kernelSha256 = createHash("sha256").update(kernelBytes).digest("hex");
assert.equal(kernelSha256, engineering.source.de440sSha256, "DE440 kernel hash differs from the engineering benchmark");

const kernel = parseDe440Kernel(kernelBytes);
const initial = engineering.poweredFlyby.initial;
const burn = engineering.poweredFlyby.burn;
const start = initial.tdb.secondsSinceJ2000;
const end = start + arcDurationS;
const source = replay.trajectory.samples.filter((sample) => {
  const epoch = sample.tdb.secondsSinceJ2000;
  return epoch >= start && epoch <= end + 1e-3;
});
assert.ok(source.length >= 2, "Artemis replay does not cover the powered-flyby hierarchy arc");
assert.ok(Math.abs(source[0]!.tdb.secondsSinceJ2000 - start) < 1e-3, "The replay has no exact powered-flyby initial node");

const referenceSegment = {
  frame: "ICRF" as const,
  center: { bodyId: "earth" } as const,
  timeSystem: "TDB" as const,
  states: source.map((sample) => ({
    tdb: sample.tdb,
    posKm: sample.pos,
    velKmPerSec: sample.vel,
  })),
  usableStart: source[0]!.tdb,
  usableEnd: source.at(-1)!.tdb,
};

const evaluator = new De440Evaluator(
  kernel,
  {
    start: initial.tdb,
    end: { scale: "TDB", secondsSinceJ2000: end },
    bodyIds: ["earth", "moon", "sun"],
    frame: "ICRF",
    center: { bodyId: "earth" },
  },
  "de440s-2020-12-21",
);
const orientation = {
  revision: "PCK00011",
  axesAt: (body: "earth" | "moon", tdbSeconds: number) => {
    const matrix = iauRotation(body, tdbSeconds).matrix;
    return {
      x: [matrix[0], matrix[3], matrix[6]] as [number, number, number],
      y: [matrix[1], matrix[4], matrix[7]] as [number, number, number],
      z: [matrix[2], matrix[5], matrix[8]] as [number, number, number],
    };
  },
};
const thirdBodies = [
  thirdBodyForceFromEphemeris(evaluator, "moon", "earth", DE440_GM[301]!),
  thirdBodyForceFromEphemeris(evaluator, "sun", "earth", DE440_GM[10]!),
];
const fields = [
  {
    id: "point-mass",
    central: { muM3PerSec2: DE440_GM[399]!, radiusM: earthRadiusM },
  },
  {
    id: "earth-j2",
    central: {
      ...gravityForMission({ body: "earth", degree: 2, order: 0 }, { bodyId: "earth" }, "ICRF", orientation).field,
      radiusM: earthRadiusM,
    },
  },
  {
    id: "earth-8x8",
    central: {
      ...gravityForMission({ body: "earth", degree: 8, order: 8 }, { bodyId: "earth" }, "ICRF", orientation).field,
      radiusM: earthRadiusM,
    },
  },
] as const;

const sampleTimesS = Array.from({ length: arcDurationS / outputStepS + 1 }, (_, index) => index * outputStepS);
const initialState = {
  positionM: initial.posKm.map((value) => value * 1000) as [number, number, number],
  velocityMPerSec: initial.velKmPerSec.map((value) => value * 1000) as [number, number, number],
  massKg: burn.initialMassKg,
};
const modelFor = (field: (typeof fields)[number]) => ({
  central: field.central,
  thirdBodies,
  dryMassKg: burn.modeledDryMassKg,
  thrust: (time: number) => ({
    thrustN: time >= engineering.poweredFlyby.ignition.tdbSeconds && time < engineering.poweredFlyby.cutoff.tdbSeconds
      ? burn.directionIcrf.map((value) => value * burn.thrustN) as [number, number, number]
      : [0, 0, 0] as [number, number, number],
    ispS: burn.ispS,
  }),
});
const runs = fields.map((field) => {
  const result = integrateSpacecraftTrajectory({
    craftId: "artemis-opf-hierarchy",
    epochTdbSeconds: start,
    initialState,
    sampleTimesS,
    model: modelFor(field),
    frame: "ICRF",
    origin: { bodyId: "earth" },
    maneuverTimesS: [
      engineering.poweredFlyby.ignition.tdbSeconds - start,
      engineering.poweredFlyby.cutoff.tdbSeconds - start,
    ],
    integrator: {
      relativeTolerance: 1e-12,
      absoluteTolerance: [1e-3, 1e-3, 1e-3, 1e-9, 1e-9, 1e-9, 1e-8],
      maxStepS: 5,
    },
  });
  return { id: field.id, trajectory: result.trajectory, diagnostics: result.diagnostics };
});

const vectorDistance = (a: readonly number[], b: readonly number[]) =>
  Math.hypot(...a.map((value, index) => value - b[index]!));

function referenceAt(epoch: number) {
  const firstEpoch = referenceSegment.usableStart.secondsSinceJ2000;
  const lastEpoch = referenceSegment.usableEnd.secondsSinceJ2000;
  const snappedEpoch = Math.abs(epoch - firstEpoch) < 1e-3
    ? firstEpoch
    : Math.abs(epoch - lastEpoch) < 1e-3
      ? lastEpoch
      : epoch;
  return sampleImportedSegment(referenceSegment, { scale: "TDB", secondsSinceJ2000: snappedEpoch });
}

const initialReference = referenceAt(start);
assert.ok(
  vectorDistance(initialState.positionM, initialReference.posKm.map((value) => value * 1000)) < 1e-6,
  "Initial position is not aligned with the replay reference",
);
assert.ok(
  vectorDistance(initialState.velocityMPerSec, initialReference.velKmPerSec.map((value) => value * 1000)) < 1e-9,
  "Initial velocity is not aligned with the replay reference",
);

function comparisonSamples(run: (typeof runs)[number], baseline: (typeof runs)[number]): ComparisonSample[] {
  return run.trajectory.samples.map((sample, sampleIndex) => {
    const seconds = sampleTimesS[sampleIndex]!;
    const epoch = start + seconds;
    const reference = referenceAt(epoch);
    const moon = evaluator.bodyState("moon", { scale: "TDB", secondsSinceJ2000: epoch }, "ICRF", { bodyId: "earth" });
    return {
      seconds,
      positionErrorM: vectorDistance(sample.pos.map((value) => value * 1000), reference.posKm.map((value) => value * 1000)),
      velocityErrorMPerSec: vectorDistance(sample.vel.map((value) => value * 1000), reference.velKmPerSec.map((value) => value * 1000)),
      differenceFromPointMassM: vectorDistance(sample.pos, baseline.trajectory.samples[sampleIndex]!.pos) * 1000,
      velocityDifferenceFromPointMassMPerSec: vectorDistance(sample.vel, baseline.trajectory.samples[sampleIndex]!.vel) * 1000,
      moonAltitudeKm: vectorDistance(sample.pos, moon.posKm) - lunarMeanRadiusKm,
    };
  });
}

function maximumBy(samples: readonly ComparisonSample[], key: keyof ComparisonSample) {
  return samples.reduce((best, sample) => sample[key] > best[key] ? sample : best, samples[0]!);
}

const baseline = runs[0]!;
const rows = runs.map((run) => {
  const samples = comparisonSamples(run, baseline);
  const maximumPosition = maximumBy(samples, "positionErrorM");
  const maximumVelocity = maximumBy(samples, "velocityErrorMPerSec");
  const maximumHierarchyPosition = maximumBy(samples, "differenceFromPointMassM");
  const maximumHierarchyVelocity = maximumBy(samples, "velocityDifferenceFromPointMassMPerSec");
  return {
    id: run.id,
    diagnostics: run.diagnostics,
    maxPositionErrorM: maximumPosition.positionErrorM,
    maxPositionErrorAtS: maximumPosition.seconds,
    maxVelocityErrorMPerSec: maximumVelocity.velocityErrorMPerSec,
    maxVelocityErrorAtS: maximumVelocity.seconds,
    maxDifferenceFromPointMassM: maximumHierarchyPosition.differenceFromPointMassM,
    maxDifferenceFromPointMassAtS: maximumHierarchyPosition.seconds,
    maxVelocityDifferenceFromPointMassMPerSec: maximumHierarchyVelocity.velocityDifferenceFromPointMassMPerSec,
    maxVelocityDifferenceFromPointMassAtS: maximumHierarchyVelocity.seconds,
    minimumMoonAltitudeKm: Math.min(...samples.map((sample) => sample.moonAltitudeKm)),
    samples: samples.filter((_, sampleIndex) => sampleIndex % 30 === 0 || sampleIndex === samples.length - 1),
  };
});

assert.equal(rows[0]!.maxDifferenceFromPointMassM, 0);
assert.equal(rows[0]!.maxVelocityDifferenceFromPointMassMPerSec, 0);
assert.ok(rows.every((row) => row.diagnostics.rejectedSteps === 0));

const output = JSON.stringify({
  schema: "f7-artemis-powered-force-hierarchy-v2",
  source: {
    kernelPath,
    kernelBytes: kernelBytes.length,
    kernelSha256,
    sourceReport: engineeringPath,
    archive: replayPath,
    frame: "Earth-centred ICRF",
    timeScale: "TDB",
    referenceCoverageS: [
      referenceSegment.usableStart.secondsSinceJ2000 - start,
      referenceSegment.usableEnd.secondsSinceJ2000 - start,
    ],
    sourceCadenceS,
    referenceInterpolation: "cubic Hermite in the 120 s replay source frame",
    comparisonGridStepS: outputStepS,
  },
  model: {
    arcDurationS,
    commonInitialState: true,
    finiteBurn: { thrustN: burn.thrustN, ispS: burn.ispS, durationS: burn.durationS },
    thirdBodies: ["moon", "sun"],
    fields: ["point-mass DE440 GM", "Earth degree 2/order 0 C20", "Earth fully-normalized 8x8"],
    omissions: ["Moon harmonics", "SRP", "atmosphere", "RCS pulses", "guidance and navigation corrections"],
    interpretation: "Force-model sensitivity diagnostic, not a complete reconstruction of the flown guidance solution",
  },
  rows,
}, null, 2) + "\n";

if (process.argv.includes("--write")) {
  writeFileSync(reportPath, output);
} else {
  assert.equal(readFileSync(reportPath, "utf8").replaceAll("\r\n", "\n"), output);
}
console.log(output);
