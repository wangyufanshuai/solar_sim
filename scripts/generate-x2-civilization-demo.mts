import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { loadFictionSignalDemo } = require("../app/lib/fiction/sim/fictionSignalReplay.ts") as typeof import("../app/lib/fiction/sim/fictionSignalReplay");
const {
  defaultFictionCivilizationAgents, runFictionCivilizationReplay,
} = require("../app/lib/fiction/sim/fictionCivilizationReplay.ts") as typeof import("../app/lib/fiction/sim/fictionCivilizationReplay");

const signalReplay = await loadFictionSignalDemo();
const replay = runFictionCivilizationReplay({
  signalReplay,
  agents: defaultFictionCivilizationAgents(signalReplay),
  seed: 20261119,
  stepJulianYears: 0.1,
});
writeFileSync(new URL("../app/lib/fiction/fixtures/fiction-civilization-demo.json", import.meta.url),
  JSON.stringify(replay) + "\n");
console.log(JSON.stringify({
  seed: replay.seed, snapshots: replay.snapshots.length, events: replay.events.length,
  finalHash: replay.snapshots.at(-1)?.stateHashAfter,
}));
