import type { FictionBodyId, FictionVector3 } from "./fictionReplayContract";

export type FictionCivilizationId = `fiction:civ/${string}`;
export type FictionSignalId = `fiction:signal/${string}`;

export interface FictionSignalSite {
  readonly id: FictionCivilizationId;
  readonly positionLy: FictionVector3;
}

export interface FictionSignalEmission {
  readonly id: FictionSignalId;
  readonly senderId: FictionCivilizationId;
  readonly emittedAtJulianYears: number;
  readonly positionLy: FictionVector3;
  readonly receiverIds: readonly FictionCivilizationId[];
}

export interface FictionSignalDelivery {
  readonly id: string;
  readonly signalId: FictionSignalId;
  readonly receiverId: FictionCivilizationId;
  readonly receiverPositionLy: FictionVector3;
  readonly arrivesAtJulianYears: number;
}

/** Read-only X2-a draft. Epoch offsets are in Julian years in a static fictional frame. */
export interface FictionSignalReplay {
  readonly counterfactual: true;
  readonly scenarioId: FictionBodyId;
  readonly frame: "FICTION_INTERSTELLAR";
  readonly epoch: "hourglass-era-zero";
  readonly provenance: "fixture";
  readonly window: { readonly startJulianYears: number; readonly endJulianYears: number };
  readonly sites: readonly FictionSignalSite[];
  readonly emissions: readonly FictionSignalEmission[];
  /** The complete propagation plan includes deliveries after the playback window. */
  readonly deliveries: readonly FictionSignalDelivery[];
}

export interface FictionSignalDeliveryIndex {
  deliveriesAt(receiverId: FictionCivilizationId, elapsedJulianYears: number): readonly FictionSignalDelivery[];
}

const deliveryIndexCache = new WeakMap<object, FictionSignalDeliveryIndex>();

function upperBoundDeliveries(deliveries: readonly FictionSignalDelivery[], time: number): number {
  let lo = 0;
  let hi = deliveries.length;
  while (lo < hi) {
    const middle = Math.floor((lo + hi) / 2);
    if (deliveries[middle]!.arrivesAtJulianYears <= time) lo = middle + 1;
    else hi = middle;
  }
  return lo;
}

/** Build a read-only per-recipient delivery index while preserving the global replay order. */
export function indexFictionSignalDeliveries(replay: Pick<FictionSignalReplay, "deliveries">): FictionSignalDeliveryIndex {
  const byReceiver = new Map<FictionCivilizationId, FictionSignalDelivery[]>();
  for (const delivery of replay.deliveries) {
    const list = byReceiver.get(delivery.receiverId);
    if (list) list.push(delivery);
    else byReceiver.set(delivery.receiverId, [delivery]);
  }
  const indexed = new Map<FictionCivilizationId, readonly FictionSignalDelivery[]>(
    [...byReceiver].map(([receiverId, deliveries]) => [receiverId, deliveries]),
  );
  return {
    deliveriesAt(receiverId, elapsedJulianYears) {
      const deliveries = indexed.get(receiverId);
      if (!deliveries) return [];
      return deliveries.slice(0, upperBoundDeliveries(deliveries, elapsedJulianYears));
    },
  };
}

/** In this static frame one light-year of Euclidean distance takes one Julian year. */
export function scheduleFictionSignals(
  emissions: readonly FictionSignalEmission[],
  sites: readonly FictionSignalSite[],
): FictionSignalDelivery[] {
  const positionsById = new Map(sites.map(site => [site.id, site.positionLy]));
  const finitePosition = (position: FictionVector3) =>
    position.length === 3 && position.every(Number.isFinite);
  if (positionsById.size !== sites.length || sites.some(site => !finitePosition(site.positionLy))) {
    throw new RangeError("Signal sites require unique IDs and finite positions");
  }
  const uniqueSignalIds = new Set<FictionSignalId>();
  const deliveries = emissions.flatMap(emission => {
    if (uniqueSignalIds.has(emission.id) || !positionsById.has(emission.senderId) ||
        !Number.isFinite(emission.emittedAtJulianYears) || !finitePosition(emission.positionLy) ||
        new Set(emission.receiverIds).size !== emission.receiverIds.length) {
      throw new RangeError("Invalid signal emission");
    }
    uniqueSignalIds.add(emission.id);
    const [x, y, z] = emission.positionLy;
    return emission.receiverIds.map(receiverId => {
      const receiverPositionLy = positionsById.get(receiverId);
      if (!receiverPositionLy) throw new RangeError(`Unknown signal receiver ${receiverId}`);
      const [toX, toY, toZ] = receiverPositionLy;
      const arrivesAtJulianYears = emission.emittedAtJulianYears + Math.hypot(toX - x, toY - y, toZ - z);
      if (!Number.isFinite(arrivesAtJulianYears)) throw new RangeError("Signal arrival is outside the numeric range");
      return {
        id: `${encodeURIComponent(emission.id)}@${encodeURIComponent(receiverId)}`,
        signalId: emission.id,
        receiverId,
        receiverPositionLy,
        arrivesAtJulianYears,
      };
    });
  });
  return deliveries.sort((a, b) => {
    const timeOrder = a.arrivesAtJulianYears - b.arrivesAtJulianYears;
    if (timeOrder !== 0) return timeOrder;
    return a.id < b.id ? -1 : Number(a.id > b.id);
  });
}

/** An observer sees its own delivered events up to and including the query time. */
export function deliveredSignalsAt(
  replay: FictionSignalReplay,
  receiverId: FictionCivilizationId,
  elapsedJulianYears: number,
): readonly FictionSignalDelivery[] {
  if (!Number.isFinite(elapsedJulianYears) || elapsedJulianYears < replay.window.startJulianYears ||
      elapsedJulianYears > replay.window.endJulianYears) {
    throw new RangeError("Fiction signal query time lies outside the playback window");
  }
  let index = deliveryIndexCache.get(replay);
  if (!index) {
    index = indexFictionSignalDeliveries(replay);
    deliveryIndexCache.set(replay, index);
  }
  return index.deliveriesAt(receiverId, elapsedJulianYears);
}

export async function loadFictionSignalDemo(): Promise<FictionSignalReplay> {
  const { default: data } = await import("../fixtures/fiction-signal-demo.json");
  return data as unknown as FictionSignalReplay;
}
