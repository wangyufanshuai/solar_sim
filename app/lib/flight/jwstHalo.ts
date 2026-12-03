import type { Vec3 } from "../astro/contract";
import { DE440_GM } from "../astro/de440Constants";
import { correctSymmetricCr3bpOrbit, cr3bpIcrfAxes, createCr3bpDynamics, integrateCr3bp, type Cr3bpState } from "./cr3bp";
import { sampleJwstHaloModel, type JwstCartesianNode, type JwstHaloData, type JwstHaloModel } from "./jwstHaloData";
import { dot, subtract } from "./planetaryConics";

const distanceUnitKm = 149_597_870.7;
const sunGmKm3PerSec2 = DE440_GM[10]! / 1e9;
const embGmKm3PerSec2 = DE440_GM[3]! / 1e9;
const totalGm = sunGmKm3PerSec2 + embGmKm3PerSec2;
const massParameter = embGmKm3PerSec2 / totalGm;
const embX = 1 - massParameter;
const timeUnitS = Math.sqrt(distanceUnitKm ** 3 / totalGm);
const velocityUnitKmPerSec = distanceUnitKm / timeUnitS;
const dynamics = createCr3bpDynamics(massParameter);
const modelStep = 0.004;
const modelNodeCount = 2048;
const dayS = 86_400;

function rotatingStateKm([x, y, z, vx, vy, vz]: Cr3bpState): JwstCartesianNode {
  return [(x - embX) * distanceUnitKm, y * distanceUnitKm, z * distanceUnitKm,
    vx * velocityUnitKmPerSec, vy * velocityUnitKmPerSec, vz * velocityUnitKmPerSec];
}

/** Correct a northern L2 halo with the north crossing fixed at z = 360,000 km. */
export function buildJwstHaloModel(): JwstHaloModel {
  const l2 = dynamics.l2();
  const gamma = l2 - embX;
  // Near the first positive-z crossing in the reference, x is about 1.171 million km from
  // the EMB and y increases at 0.335 km/s. The next crossing is about 90.5 days later.
  const seed: Vec3 = [embX + 1_171_000 / distanceUnitKm, 0.335 / velocityUnitKmPerSec, 90.5 * dayS / timeUnitS];
  const fixedZ = 360_000 / distanceUnitKm;
  const orbit = correctSymmetricCr3bpOrbit(([x, vy]) => [x, 0, fixedZ, 0, vy, 0],
    seed, dynamics.derivative, modelStep);
  const periodS = orbit.periodNormalized * timeUnitS;
  const times = Array.from({ length: modelNodeCount + 1 }, (_, i) => orbit.periodNormalized * (i / modelNodeCount));
  const states = integrateCr3bp(orbit.initialState, times, modelStep, dynamics.derivative);
  const initialNode = rotatingStateKm(orbit.initialState);
  const closure = rotatingStateKm(states.at(-1)!).map((v, i) => v - initialNode[i]!);
  const jacobiConstant = dynamics.jacobiConstant(orbit.initialState);
  const nodes = states.slice(0, -1).map(rotatingStateKm);
  const maxJacobiDrift = Math.max(...states.map(state => Math.abs(dynamics.jacobiConstant(state) - jacobiConstant)));
  // Compare interior quarter points in every interval against propagation with a halved step ceiling.
  const checkCount = modelNodeCount * 4;
  const checkTimes = Array.from({ length: checkCount + 1 }, (_, i) => orbit.periodNormalized * (i / checkCount));
  const check = integrateCr3bp(orbit.initialState, checkTimes, modelStep / 2, dynamics.derivative);
  let maxInterpolationPositionKm = 0, maxInterpolationVelocityKmPerSec = 0;
  for (let i = 1; i < checkCount; i++) {
    if (i % 4 === 0) continue;
    const actual = sampleJwstHaloModel({ periodS, nodes }, checkTimes[i]! * timeUnitS);
    const expected = rotatingStateKm(check[i]!);
    const delta = actual.map((value, j) => value - expected[j]!);
    maxInterpolationPositionKm = Math.max(maxInterpolationPositionKm, Math.hypot(...delta.slice(0, 3)));
    maxInterpolationVelocityKmPerSec = Math.max(maxInterpolationVelocityKmPerSec, Math.hypot(...delta.slice(3)));
  }
  return { massParameter, sunGmKm3PerSec2, embGmKm3PerSec2, distanceUnitKm, timeUnitS,
    l2PositionKm: [gamma * distanceUnitKm, 0, 0], initialStateNormalized: orbit.initialState,
    periodS, jacobiConstant, nodes,
    diagnostics: {
      l2AccelerationResidualNormalized: Math.abs(dynamics.collinearAcceleration(l2)),
      halfPeriodResidualNormalized: orbit.halfPeriodResidual,
      closurePositionKm: Math.hypot(...closure.slice(0, 3)),
      closureVelocityKmPerSec: Math.hypot(...closure.slice(3)), maxJacobiDrift,
      maxInterpolationPositionKm, maxInterpolationVelocityKmPerSec,
    },
  };
}

function referencePosition(jwst: JwstCartesianNode, emb: JwstCartesianNode): Vec3 {
  const embPosition: Vec3 = [emb[0], emb[1], emb[2]];
  const [x, y, z] = cr3bpIcrfAxes(embPosition, [emb[3], emb[4], emb[5]]);
  const relativePosition = subtract([jwst[0], jwst[1], jwst[2]], embPosition);
  return [dot(x, relativePosition), dot(y, relativePosition), dot(z, relativePosition)];
}

/** Fit the phase to the first 366 daily nodes, then evaluate the frozen comparison at every epoch. */
export function compareJwstHalo(model: JwstHaloModel, reference: JwstHaloData["reference"]): JwstHaloData["comparison"] {
  const track = reference.jwstNodes.map((node, i) => referencePosition(node, reference.embNodes[i]!));
  const phaseFitNodeCount = 366;
  const predicted = (i: number, phase: number): Vec3 => {
    const [x, y, z] = sampleJwstHaloModel(model, i * reference.stepS - phase);
    return [x, y, z];
  };
  const cost = (phase: number): number => {
    let sum = 0;
    for (let i = 0; i < phaseFitNodeCount; i++) {
      const [x, y, z] = subtract(predicted(i, phase), track[i]!);
      sum += x * x + y * y + z * z;
    }
    return sum;
  };
  // Scan the whole phase range at one day per candidate, then refine around the best candidate.
  let best = 0, bestCost = cost(0);
  for (let phase = dayS; phase < model.periodS; phase += dayS) {
    const candidate = cost(phase);
    if (candidate < bestCost) {
      best = phase;
      bestCost = candidate;
    }
  }
  let lo = best - dayS, hi = best + dayS;
  const ratio = (Math.sqrt(5) - 1) / 2;
  for (let i = 0; i < 36; i++) {
    const left = hi - (hi - lo) * ratio, right = lo + (hi - lo) * ratio;
    if (cost(left) < cost(right)) hi = right;
    else lo = left;
  }
  const phaseOffsetS = ((lo + hi) / 2 + model.periodS) % model.periodS;
  const nodes: JwstHaloData["comparison"]["nodes"] = track.map((pos, i) => {
    const sample = predicted(i, phaseOffsetS);
    return [...sample, ...pos, Math.hypot(...subtract(sample, pos))];
  });
  let fitSquares = 0, holdoutSquares = 0, maxErrorIndex = 0;
  for (let i = 0; i < nodes.length; i++) {
    const error = nodes[i]![6];
    if (i < phaseFitNodeCount) fitSquares += error ** 2;
    else holdoutSquares += error ** 2;
    if (error > nodes[maxErrorIndex]![6]) maxErrorIndex = i;
  }
  return { phaseOffsetS, phaseFitNodeCount, maxErrorIndex, maxErrorKm: nodes[maxErrorIndex]![6],
    phaseFitRmsKm: Math.sqrt(fitSquares / phaseFitNodeCount),
    holdoutRmsKm: Math.sqrt(holdoutSquares / (nodes.length - phaseFitNodeCount)),
    rmsKm: Math.sqrt((fitSquares + holdoutSquares) / nodes.length), nodes,
  };
}
