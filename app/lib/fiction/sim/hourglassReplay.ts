import { FICTION_SI, type FictionOrbitSample, type FictionReplay } from "./fictionReplayContract";
import { incidentStarlight } from "./fictionReplay";
import { withReplayKnotDiagnostics } from "./fictionReplayEnergy";
import {
  HOURGLASS_BODIES, HOURGLASS_G, HOURGLASS_ID, HANHAI_ID, HANHAI_SPIN_AXIS, HANHAI_SPIN_PERIOD_S,
  hourglassInitialBodies, hourglassReplayStates,
} from "./hourglassSystem";
import { ZonalClimate } from "./latitudeClimate";
import { RegularizedChain, type NewtonianSnapshot } from "./regularizedChain";

export const HOURGLASS_CLIMATE_CELLS = 32;
export const HOURGLASS_KNOTS_PER_YEAR = 512;
export const HOURGLASS_REPLAY_YEARS = 2;

export function createHourglassReplay({
  durationYears = HOURGLASS_REPLAY_YEARS,
  knotsPerYear = HOURGLASS_KNOTS_PER_YEAR,
  climateCells = HOURGLASS_CLIMATE_CELLS,
}: {readonly durationYears?: number; readonly knotsPerYear?: number; readonly climateCells?: number} = {}): FictionReplay {
  const intervals = knotsPerYear * durationYears;
  if (!Number.isSafeInteger(knotsPerYear) || knotsPerYear < 1 || !Number.isSafeInteger(intervals) || intervals < 1 || intervals > 40_000) {
    throw new RangeError("Invalid Hourglass replay duration or knot spacing");
  }
  const chain = new RegularizedChain(hourglassInitialBodies(), {
    gravitationalConstant:HOURGLASS_G, relativeTolerance:2e-13, minimumOrder:10,
  });
  const climate = new ZonalClimate(climateCells);
  const read = (snapshot: NewtonianSnapshot) => {
    const states = hourglassReplayStates(snapshot);
    const lights = incidentStarlight(HOURGLASS_BODIES,states,HANHAI_ID);
    return {states,lights};
  };
  const initial = read(chain.snapshot());
  let temperatureK = climate.equilibrium(climate.absorbedFlux(initial.lights,HANHAI_SPIN_AXIS));
  const nodes: FictionOrbitSample[] = [];
  const append = (elapsedJulianYears: number, {states,lights}: ReturnType<typeof read>) => {
    nodes.push({elapsedJulianYears,states,planetEnvironment:{
      planetId:HANHAI_ID,spinAxis:HANHAI_SPIN_AXIS,
      spinAngleRad:2*Math.PI*elapsedJulianYears*FICTION_SI.secondsPerJulianYear/HANHAI_SPIN_PERIOD_S,
      lights,temperatureK,
    }});
  };
  append(0,initial);
  for(let i=1;i<=intervals;i++) {
    const middle = read(chain.advanceTo((i-0.5)/knotsPerYear));
    temperatureK = climate.step(temperatureK,climate.absorbedFlux(middle.lights,HANHAI_SPIN_AXIS),FICTION_SI.secondsPerJulianYear/knotsPerYear);
    const time = i/knotsPerYear;
    append(time,read(chain.advanceTo(time)));
  }
  return withReplayKnotDiagnostics({
    counterfactual:true, scenarioId:HOURGLASS_ID, frame:"FICTION_HOURGLASS", epoch:"hourglass-era-zero",
    timeUnit:"Julian-year", positionUnit:"AU", velocityUnit:"AU/Julian-year", si:FICTION_SI,
    provenance:{kind:"integrated",source:"X1 Newtonian five-body LogH orbit and zonal diffusive energy balance"},
    bodies:HOURGLASS_BODIES, latitudeDeg:climate.latitudeDeg, samples:nodes,
  });
}
