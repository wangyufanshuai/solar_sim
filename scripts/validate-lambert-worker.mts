/** Compare selected-cell refinement in a real Edge module worker with direct Node calls. */
import { readFileSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import type { LaunchWindowCell } from "../app/lib/flight/launchWindows";

const require = createRequire(import.meta.url);
const {build} = (() => {
  for (const id of ["esbuild", join(process.cwd(), "node_modules/tsx/node_modules/esbuild")]) {
    try { return require(id); } catch { /* Try the tsx dependency. */ }
  }
  throw new Error("esbuild is unavailable");
})();
const {De440Evaluator} = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const {parseDe440Kernel} = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const {earthMarsRefinementJob, refineLambertTransfer} = require("../app/lib/flight/lambertRefinement.ts") as typeof import("../app/lib/flight/lambertRefinement");

const {best, kernelRevision, grid} = JSON.parse(readFileSync("docs/handoff/f5-earth-mars-grid.json", "utf8")) as {
  best: LaunchWindowCell; kernelRevision: string; grid: {cells: LaunchWindowCell[]};
};
const raw = readFileSync(resolve(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp"));
const kernel = parseDe440Kernel(raw);
const cases = [best.timeOfFlightDays, best.timeOfFlightDays - 10, best.timeOfFlightDays + 10].map(days => {
  const cellIndex = grid.cells.findIndex(cell => cell.departureUtc === best.departureUtc && cell.timeOfFlightDays === days);
  const cell = grid.cells[cellIndex];
  if (!cell || cell.status !== "ok") throw new Error("A selected verification cell has no Lambert baseline");
  const job = earthMarsRefinementJob(cellIndex, cell);
  const evaluator = new De440Evaluator(kernel, {
    start: cell.departureTdb, end: cell.arrivalTdb, bodyIds: ["sun", "earth", "mars-barycenter"], frame: "ICRF", center: {bodyId: "sun"},
  }, kernelRevision);
  const node = refineLambertTransfer({...job.refinement, evaluator, ephemerisRevision: kernelRevision});
  return {
    job, departureUtc: cell.departureUtc, timeOfFlightDays: days, initialC3: cell.c3Km2PerSec2,
    samples: node.trajectory.samples.map(sample => [sample.tdb.secondsSinceJ2000, ...sample.pos, ...sample.vel]),
  };
});

const entry = `
import { de440Manifest, loadDe440Asset } from "./app/lib/astro/de440Asset";
import { createLambertRefinementWorkerService } from "./app/lib/flight/lambertRefinementWorkerService";
const check = (ok, message) => { if (!ok) throw new Error(message); };
const rejectedAsCancelled = promise => promise.then(() => false, error => error.name === "LambertRefinementCancelledError");
(async () => {
  const NativeWorker = Worker;
  let started = 0, terminated = 0, loads = 0;
  globalThis.Worker = class extends NativeWorker {
    postMessage(request, transfer) {
      if (request.type === "refine") started++;
      if (request.type === "load") loads++;
      return super.postMessage(request, transfer);
    }
    terminate() { terminated++; return super.terminate(); }
  };
  const {kernelRevision, cases} = await (await fetch("/cases")).json();
  const bytes = await loadDe440Asset(de440Manifest("/kernel"));
  const service = createLambertRefinementWorkerService(bytes, kernelRevision);
  try {
    const rows = [];
    let previousRequestId = 0;
    async function verify(test, pending = service.refine(test.job)) {
      const t0 = performance.now();
      const reply = await pending;
      const {cellIndex, refinement} = test.job;
      const r = reply.result;
      check(reply.status === "converged" && r, "expected converged for " + cellIndex + ": " + reply.message);
      check(reply.cellIndex === cellIndex && reply.timeOfFlightS === refinement.tofS &&
        reply.departureTdb.secondsSinceJ2000 === refinement.departureTdb.secondsSinceJ2000 &&
        reply.requestId > previousRequestId && reply.kernelRevision === kernelRevision, "selection identity changed");
      previousRequestId = reply.requestId;
      check(r.arrivalPositionErrorKm < 0.01, "arrival residual exceeded 0.01 km");
      const lambertC3Error = Math.abs(r.lambertDepartureC3Km2PerSec2 - test.initialC3);
      check(lambertC3Error < 1e-9, "Lambert seed did not match the grid C3");
      check(r.trajectory.samples.length === test.samples.length, "expected identical sample grids");
      let maxPositionDifferenceKm = 0, maxVelocityDifferenceKmPerSec = 0;
      for (const [i,sample] of r.trajectory.samples.entries()) {
        const reference = test.samples[i];
        check(sample.tdb.secondsSinceJ2000 === reference[0], "sample epoch mismatch");
        maxPositionDifferenceKm = Math.max(maxPositionDifferenceKm, Math.hypot(...sample.pos.map((x,j) => x-reference[j+1])));
        maxVelocityDifferenceKmPerSec = Math.max(maxVelocityDifferenceKmPerSec, Math.hypot(...sample.vel.map((x,j) => x-reference[j+4])));
      }
      check(maxPositionDifferenceKm < 0.001 && maxVelocityDifferenceKmPerSec < 1e-9, "browser/Node mismatch for " + cellIndex + " position km=" + maxPositionDifferenceKm + " velocity km/s=" + maxVelocityDifferenceKmPerSec);
      rows.push({cellIndex, departureUtc:test.departureUtc, timeOfFlightDays:test.timeOfFlightDays,
        arrivalPositionResidualKm:r.arrivalPositionErrorKm, maxPositionDifferenceKm, maxVelocityDifferenceKmPerSec,
        lambertC3:r.lambertDepartureC3Km2PerSec2, refinedC3:r.refinedDepartureC3Km2PerSec2, lambertC3Error,
        sampleCount:test.samples.length, roundTripMs:performance.now()-t0});
    }

    const [best, second, third] = cases;
    await verify(best);
    const beforeCache = started;
    const hit = await service.refine(best.job);
    check(hit.cacheHit && hit.cellIndex === best.job.cellIndex && started === beforeCache, "expected local cache hit");

    const noSolution = await service.refine({...best.job, refinement:{...best.job.refinement, tofS:1}});
    check(noSolution.status === "no-lambert-solution" && !noSolution.cacheHit, "unsupported branch status lost");
    const notConverged = await service.refine({...best.job, refinement:{...best.job.refinement, maxCorrectionIterations:0}});
    check(notConverged.status === "not-converged" && !notConverged.cacheHit &&
      notConverged.result.arrivalPositionErrorKm > 0.01, "iteration limit must remain visible");

    const beforeAbort = started;
    const controller = new AbortController();
    const request = service.refine({...best.job, refinement:{...best.job.refinement, maxCorrectionIterations:6}}, {signal:controller.signal});
    const aborted = rejectedAsCancelled(request);
    check(started === beforeAbort + 1, "abort must be exercised after posting refinement");
    await new Promise(done => setTimeout(done, 10));
    controller.abort();
    check(await aborted && terminated === 1, "AbortSignal must terminate and reject");
    await verify(second);
    check(loads === 2, "next solve must load on a fresh worker");

    const abandoned = rejectedAsCancelled(service.refine({...best.job, refinement:{...best.job.refinement,sampleStepS:1800}}));
    const selected = service.refine(third.job);
    check(await abandoned && terminated === 2, "new selection must cancel the previous solve");
    await verify(third, selected);
    const repeated = await service.refine(best.job);
    check(repeated.cacheHit, "completed results should survive worker restarts");
    return {passed:true, rows, cacheHit:true, noSolution:noSolution.message,
      unconvergedResidualKm:notConverged.result.arrivalPositionErrorKm, usedAbortSignal:true,
      supersededRequestRejected:true, hardTerminations:terminated, workerLoads:loads};
  } finally { service.dispose(); }
})().then(value => globalThis.report = value, error => globalThis.report = {passed:false,error:String(error),stack:error.stack});
`;
const options = {bundle: true, write: false, format: "esm", platform: "browser", target: "es2022"};
const [client, worker] = await Promise.all([
  build({...options, stdin: { contents: entry, resolveDir: process.cwd(), loader: "ts" }}),
  build({...options, entryPoints: ["app/workers/lambertRefinement.worker.ts"]}),
]);
const server = createServer((request, response) => {
  const url = request.url;
  if (url === "/kernel") { response.end(raw); return; }
  if (url === "/cases") { response.setHeader("Content-Type", "application/json"); response.end(JSON.stringify({kernelRevision, cases})); return; }
  if (url === "/client.js" || url?.endsWith("lambertRefinement.worker.ts")) {
    response.setHeader("Content-Type", "text/javascript");
    response.end((url === "/client.js" ? client : worker).outputFiles[0].text);
    return;
  }
  if (url === "/") {
    response.setHeader("Content-Type", "text/html");
    response.end('<script type="module" src="/client.js"></script>');
    return;
  }
  response.writeHead(404).end();
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
let browser;
try {
  browser = await chromium.launch({channel: process.env.PW_CHANNEL ?? "msedge"});
  const page = await browser.newPage();
  await page.goto("http://127.0.0.1:" + (server.address() as {port: number}).port);
  await page.waitForFunction(() => Boolean((globalThis as unknown as {report: unknown}).report), null, {timeout: 120_000});
  const validation = await page.evaluate(() => (globalThis as unknown as {report: {passed: boolean}}).report);
  const report = {
    browser: browser.version(),
    thresholds: {arrivalResidualKm: 0.01, nodePositionDifferenceKm: 0.001, nodeVelocityDifferenceKmPerSec: 1e-9},
    ...validation,
  };
  if (report.passed) writeFileSync("docs/handoff/f5-refinement-worker-validation.json", JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report));
  if (!report.passed) process.exitCode = 1;
} finally {
  await browser?.close();
  await new Promise<void>((done, reject) => server.close(error => error ? reject(error) : done()));
}
