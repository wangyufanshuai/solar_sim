import { createRequire } from "node:module";
import type { FictionSignalDelivery } from "../app/lib/fiction/sim/fictionSignalReplay";

const require = createRequire(import.meta.url);
const { indexFictionSignalDeliveries } = require("../app/lib/fiction/sim/fictionSignalReplay.ts") as typeof import("../app/lib/fiction/sim/fictionSignalReplay");

const receiverCount = 8;
const deliveryCount = 100_000;
const queryCount = 50_000;
const receivers = Array.from({ length: receiverCount }, (_, index) => `fiction:civ/bench-${index}` as const);
const deliveries: FictionSignalDelivery[] = Array.from({ length: deliveryCount }, (_, index) => {
  const receiverId = receivers[index % receiverCount]!;
  const arrivesAtJulianYears = index / 100;
  return {
    id: `delivery-${index}`,
    signalId: `fiction:signal/${index}`,
    receiverId,
    receiverPositionLy: [0, 0, 0] as const,
    arrivesAtJulianYears,
  };
});
const queries = Array.from({ length: queryCount }, (_, index) => ({
  receiverId: receivers[index % receiverCount]!,
  time: (index * 37) % 10_000,
}));
const expectedCount = queries.reduce((total, query) => {
  const receiverIndex = receivers.indexOf(query.receiverId);
  const lastIndex = Math.floor((query.time * 100 - receiverIndex) / receiverCount);
  return total + Math.max(0, Math.min(Math.floor((deliveryCount - 1 - receiverIndex) / receiverCount) + 1, lastIndex + 1));
}, 0);
const index = indexFictionSignalDeliveries({ deliveries });

function measure(query: (receiverId: typeof receivers[number], time: number) => number): { elapsedMs: number; resultCount: number } {
  const start = performance.now();
  let resultCount = 0;
  for (const queryInput of queries) resultCount += query(queryInput.receiverId, queryInput.time);
  return { elapsedMs: performance.now() - start, resultCount };
}

const filter = measure((receiverId, time) => deliveries.filter(delivery =>
  delivery.receiverId === receiverId && delivery.arrivesAtJulianYears <= time,
).length);
const indexed = measure((receiverId, time) => index.deliveriesAt(receiverId, time).length);
if (filter.resultCount !== expectedCount || indexed.resultCount !== expectedCount) throw new Error("Benchmark result mismatch");
console.log(JSON.stringify({ deliveryCount, queryCount, expectedCount, filter, indexed,
  speedup: filter.elapsedMs / indexed.elapsedMs }, null, 2));
