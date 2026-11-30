/** Publish analytic UI-only samples using the selected outer semimajor axis. */
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { FictionBody, FictionBodyState, FictionOrbitSample, FictionReplay, FictionVector3 } from "../app/lib/fiction/sim/fictionReplayContract";

const require = createRequire(import.meta.url);
const {FICTION_SI} = require("../app/lib/fiction/sim/fictionReplayContract.ts") as typeof import("../app/lib/fiction/sim/fictionReplayContract");
const {incidentStarlight} = require("../app/lib/fiction/sim/fictionReplay.ts") as typeof import("../app/lib/fiction/sim/fictionReplay");

const {HOURGLASS_G, HOURGLASS_ORBITS} = require("../app/lib/fiction/sim/hourglassSystem.ts") as typeof import("../app/lib/fiction/sim/hourglassSystem");

const source = "X1 interface fixture with analytic circular paths and placeholder zonal temperatures";
const counterfactual = true as const;
const metadata = {counterfactual, parameterSource: source};
const bodies: readonly FictionBody[] = [
  {...metadata, id:"fiction:star/heng", kind:"star", name:"衡", massSolar:0.95, radiusM:0.96*6.957e8, luminosityW:0.81*3.828e26, effectiveTemperatureK:5600},
  {...metadata, id:"fiction:star/banhuo", kind:"star", name:"伴火", massSolar:0.70, radiusM:0.75*6.957e8, luminosityW:0.24*3.828e26, effectiveTemperatureK:4660},
  {...metadata, id:"fiction:star/youtong", kind:"star", name:"游瞳", massSolar:0.35, radiusM:0.34*6.957e8, luminosityW:0.021*3.828e26, effectiveTemperatureK:3750},
  {...metadata, id:"fiction:planet/hanhai", kind:"planet", name:"旱海", massSolar:2.4e-6, radiusM:5.925e6},
];

const latitudeDeg = [-90, -60, -30, 0, 30, 60, 90];
const outerOrbit = HOURGLASS_ORBITS.outerStar;
const innerMass = bodies[0]!.massSolar + bodies[1]!.massSolar;
const stellarMass = innerMass + bodies[2]!.massSolar;
const outerPeriodYears = 2 * Math.PI * Math.sqrt(outerOrbit.semimajorAxisAu ** 3 / (HOURGLASS_G * stellarMass));
const outerInclinationRad = outerOrbit.inclinationDeg * Math.PI / 180;

function circular(radiusAu: number, periodYears: number, inclination: number, elapsedYears: number, phase: number) {
  const rate = 2 * Math.PI / periodYears;
  const angle = phase + rate * elapsedYears;
  const sin = Math.sin(angle), cos = Math.cos(angle);
  return {
    posAu: [radiusAu * cos, radiusAu * sin * Math.cos(inclination), radiusAu * sin * Math.sin(inclination)] as FictionVector3,
    velAuPerJulianYear: [-rate * radiusAu * sin, rate * radiusAu * cos * Math.cos(inclination), rate * radiusAu * cos * Math.sin(inclination)] as FictionVector3,
  };
}

function frame(elapsedJulianYears: number): FictionOrbitSample {
  const raw = [
    circular(3, 24, 0, elapsedJulianYears, Math.PI),
    circular(6, 24, 0, elapsedJulianYears, 0),
    circular(outerOrbit.semimajorAxisAu, outerPeriodYears, outerInclinationRad, elapsedJulianYears, Math.PI/6),
    circular(0.8, 0.734, Math.PI/60, elapsedJulianYears, 0),
  ];
  const withHost = (key: "posAu" | "velAuPerJulianYear", axis: number, index: number) => {
    const coordinate = raw[index]![key][axis]!;
    if (index === 2) {
      const innerCenter = (bodies[0]!.massSolar * raw[0]![key][axis]! + bodies[1]!.massSolar * raw[1]![key][axis]!) / innerMass;
      return coordinate + innerCenter;
    }
    return index === 3 ? coordinate + raw[0]![key][axis]! : coordinate;
  };
  const totalMass = bodies.reduce((sum, body) => sum + body.massSolar, 0);
  const relative = (key: "posAu" | "velAuPerJulianYear", index: number) => [0,1,2].map(axis =>
    withHost(key, axis, index) - bodies.reduce((sum, body, k) => sum + body.massSolar * withHost(key, axis, k), 0) / totalMass,
  ) as unknown as FictionVector3;
  const states: FictionBodyState[] = bodies.map((body,i) => ({
    id: body.id, posAu: relative("posAu", i), velAuPerJulianYear: relative("velAuPerJulianYear", i),
  }));
  const planetId = bodies[3]!.id;
  return {elapsedJulianYears, states, planetEnvironment:{
    planetId,
    spinAxis:[Math.sin(Math.PI/10), 0, Math.cos(Math.PI/10)],
    spinAngleRad:2 * Math.PI * elapsedJulianYears * FICTION_SI.secondsPerJulianYear / (31 * 3600),
    lights:incidentStarlight(bodies, states, planetId),
    temperatureK:latitudeDeg.map(deg => {
      const phi = deg * Math.PI / 180;
      return 258 + 42 * Math.cos(phi) ** 2 + 5 * Math.sin(phi) * Math.cos(2 * Math.PI * elapsedJulianYears / 0.734);
    }),
  }};
}

const replay: FictionReplay = {
  counterfactual, scenarioId:"fiction:system/hourglass", frame:"FICTION_HOURGLASS", epoch:"hourglass-era-zero",
  timeUnit:"Julian-year", positionUnit:"AU", velocityUnit:"AU/Julian-year", si:FICTION_SI,
  provenance:{kind:"fixture", source}, bodies, latitudeDeg,
  samples:Array.from({length:25}, (_, index) => frame(index / 32)),
};
const output = new URL("../app/lib/fiction/fixtures/hourglass-demo.json", import.meta.url);
writeFileSync(output, JSON.stringify(replay) + "\n");
console.log(JSON.stringify({samples:replay.samples.length, spanJulianYears:replay.samples.at(-1)!.elapsedJulianYears}));
