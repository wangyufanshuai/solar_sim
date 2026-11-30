import type { Vec3 } from "../astro/contract";
import type { EarthMoonCr3bpReplay } from "./cr3bp";
import packed from "./fixtures/earth-moon-nrho-dense.json";
import { integrateNrhoDenseTable, NRHO_NODE_WIDTH, nrhoTableGrid, quinticHermiteState, type NrhoDenseTable } from "./nrhoDenseTable";

export type NrhoState = { pos: Vec3; vel: Vec3 };
const denseTables = new WeakMap<EarthMoonCr3bpReplay, NrhoDenseTable>();
let publishedTable: NrhoDenseTable | undefined;

function unpackPublishedTable(): NrhoDenseTable {
  const contents = atob(packed.float64LittleEndianBase64);
  const bytes = new Uint8Array(contents.length);
  for (let i = 0; i < contents.length; i++) bytes[i] = contents.charCodeAt(i);
  const data = new Float64Array(NRHO_NODE_WIDTH * packed.nodes);
  if (data.byteLength !== bytes.length) throw new RangeError("Invalid packed NRHO table length");
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < data.length; i++) data[i] = view.getFloat64(i * Float64Array.BYTES_PER_ELEMENT, true);
  return { step: packed.step, nodes: packed.nodes, data };
}

function denseTable(replay: EarthMoonCr3bpReplay): NrhoDenseTable {
  const cached = denseTables.get(replay);
  if (cached) return cached;
  const grid = nrhoTableGrid(replay);
  const matchesPublished = grid.nodes === packed.nodes && grid.step === packed.step &&
    grid.massParameter === packed.massParameter &&
    grid.initialState.every((value, index) => Object.is(value, packed.initialState[index]));
  const table = matchesPublished ? (publishedTable ??= unpackPublishedTable()) : integrateNrhoDenseTable(replay);
  denseTables.set(replay, table);
  return table;
}

/** Periodic rotating-frame state (DU, DU/TU) using quintic Hermite position, velocity and acceleration. */
export function nrhoRotatingState(replay: EarthMoonCr3bpReplay, t: number): NrhoState {
  const { step, nodes, data } = denseTable(replay);
  const period = replay.nrho.periodNormalized;
  const tau = ((t % period) + period) % period;
  const i = Math.min(nodes - 2, Math.floor(tau / step));
  const u = (tau - i * step) / step;
  return quinticHermiteState(data, NRHO_NODE_WIDTH * i, NRHO_NODE_WIDTH * (i + 1), step, u);
}
