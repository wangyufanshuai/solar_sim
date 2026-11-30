/** Validate local snapshot serving, native TLE agreement, and the real browser worker. */
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
const {build} = (() => {
  for (const id of ["esbuild", join(process.cwd(), "node_modules/tsx/node_modules/esbuild")]) {
    try { return require(id); } catch { /* Try the tsx dependency. */ }
  }
  throw new Error("esbuild is unavailable");
})();
const {GET} = require("../app/api/ephemeris/gp-catalog/[file]/route.ts") as typeof import("../app/api/ephemeris/gp-catalog/[file]/route");
const {parseGpJsonSnapshotManifest, validateGpJsonSnapshot} = require("../app/lib/flight/gpCatalogAsset.ts") as typeof import("../app/lib/flight/gpCatalogAsset");
const {GpCatalogPropagator, GP_SAMPLE_STATUS} = require("../app/lib/flight/gpCatalogPropagation.ts") as typeof import("../app/lib/flight/gpCatalogPropagation");
const {importTle, parseTleCatalog} = require("../app/lib/flight/tleImport.ts") as typeof import("../app/lib/flight/tleImport");
const {timeScales} = require("../app/lib/astro/timeScales.ts") as typeof import("../app/lib/astro/timeScales");
const {importedStateToIcrf} = require("../app/lib/astro/missionFrames.ts") as typeof import("../app/lib/astro/missionFrames");

const args = process.argv.slice(2);
const directory = args.find(arg => !arg.startsWith("--")) ?? process.env.SOLAR_SIM_GP_CATALOG_DIR;
if (!directory) throw new Error("Pass the existing snapshot directory as the first argument");
const env = process.env as Record<string, string | undefined>;
env.NODE_ENV = "development";
env.SOLAR_SIM_GP_CATALOG_DIR = resolve(directory);
const manifest = parseGpJsonSnapshotManifest(JSON.parse(readFileSync(resolve(directory, "manifest.json"), "utf8")));
const raw = readFileSync(resolve(directory, manifest.fileName));
const bytes = Uint8Array.from(raw).buffer;
const collect = (globalThis as typeof globalThis & {gc?: () => void}).gc;
collect?.();
const before = process.memoryUsage();
const propagator = new GpCatalogPropagator(await validateGpJsonSnapshot(bytes, manifest));
collect?.();
const after = process.memoryUsage();
const retainedHeapDeltaMiB = collect ? (after.heapUsed - before.heapUsed) / (1024 ** 2) : null;
const tdb = timeScales(new Date(manifest.retrievedAt)).tdb;
const node = propagator.sample({tdb});
const replayHash = createHash("sha256");
for (const offsetSeconds of [0, 43_200, -21_600, 0]) {
  const frame = propagator.sample({tdb: {...tdb, secondsSinceJ2000: tdb.secondsSinceJ2000 + offsetSeconds}});
  for (const column of [frame.indices, frame.states, frame.status, frame.sgp4ErrorCodes]) {
    replayHash.update(new Uint8Array(column.buffer, column.byteOffset, column.byteLength));
  }
}
const replaySha256 = replayHash.digest("hex");
if (manifest.sourceFormat !== "TLE") throw new RangeError("This verification run pairs the archived TLE source with its packaged GP snapshot");
const tleSource = resolve(process.env.SOLAR_SIM_MISSION_DIR ?? "D:/SolarSimData/missions", "tle", "starlink.tle");
const tleById = new Map(parseTleCatalog(readFileSync(tleSource, "utf8")).map(record => [record.catalogId, record]));
let tlePositionErrorKm = 0, tleVelocityErrorKmPerSec = 0, compared = 0;
for (let i = 0; i < node.status.length; i++) {
  if (node.status[i] !== GP_SAMPLE_STATUS.ok) continue;
  const object = propagator.objects[node.indices[i]!]!;
  const tle = tleById.get(object.catalogId);
  if (!tle) throw new Error(`Missing reference TLE for ${object.catalogId}`);
  const reference = importedStateToIcrf(importTle(tle, [tdb], manifest.sourceUrl).segments[0]!.states[0]!, "TEME");
  const values = node.states.subarray(i * 6, (i + 1) * 6);
  tlePositionErrorKm = Math.max(tlePositionErrorKm, Math.hypot(...reference.posKm.map((value, axis) => value - values[axis]!)));
  tleVelocityErrorKmPerSec = Math.max(tleVelocityErrorKmPerSec, Math.hypot(...reference.velKmPerSec.map((value, axis) => value - values[axis + 3]!)));
  compared++;
}
if (compared < 10600 || tlePositionErrorKm >= 1e-5 || tleVelocityErrorKmPerSec >= 1e-8) {
  throw new Error(`TLE mismatch for ${compared} states: ${tlePositionErrorKm} km, ${tleVelocityErrorKmPerSec} km/s`);
}
const referenceJson = JSON.stringify({tdb, states: [...node.states], status: [...node.status], revision: manifest.revision});
const broken = Buffer.from(raw);
broken[0] = broken[0]! ^ 1;

const entry = `
import { createGpCatalogWorkerService } from "./app/lib/flight/gpCatalogWorkerService";
const check = (ok, message) => { if (!ok) throw new Error(message); };
(async () => {
  const url = "/api/ephemeris/gp-catalog/manifest.json";
  const ref = await (await fetch("/reference")).json();
  const start = performance.now();
  const service = await createGpCatalogWorkerService(url);
  const objects = await service.loaded;
  const loadWithManifestAndWorkerMs = performance.now() - start;
  try {
    check(objects.length === ref.status.length && service.manifest.revision === ref.revision, "catalogue identity mismatch");
    const {tdb} = ref;
    const measurements = [];
    let first500ReadyMs = 0;
    let maxNodePositionDifferenceKm = 0, maxNodeVelocityDifferenceKmPerSec = 0;
    for (const size of [500, 2000, objects.length]) {
      const indexAt = i => Math.floor(i * objects.length / size);
      const catalogIds = size === objects.length ? undefined : Array.from({length:size}, (_, i) => objects[indexAt(i)].catalogId);
      const request = {tdb,catalogIds};
      const firstStart = performance.now();
      const {frame: warm, computeMs: firstComputeMs} = await service.sample(request);
      const firstRoundTripMs = performance.now() - firstStart;
      if (size === 500) first500ReadyMs = performance.now() - start;
      const before = [], compute = [];
      let valid = 0;
      for (let i = 0; i < 12; i++) {
        const t0 = performance.now();
        const {frame, computeMs} = await service.sample(request);
        before.push(performance.now()-t0);
        compute.push(computeMs);
        check(frame.indices.length === size && frame.states.length === 6*size, "invalid transfer shape");
        check(frame.frame === "ICRF" && frame.center.bodyId === "earth" && frame.tdb.secondsSinceJ2000 === tdb.secondsSinceJ2000, "frame or epoch mismatch");
        check(frame.indices.every((value,j) => value === indexAt(j) && frame.status[j] === ref.status[value]), "object order or status changed");
        check(frame.states.every((value,j) => Object.is(value, warm.states[j])), "snapshot did not replay identically");
        if (i === 0) {
          valid = frame.status.filter(value => value === 0).length;
          for (let row = 0; row < size; row++) {
            if (frame.status[row] !== 0) continue;
            const k = 6 * row, refOffset = 6 * frame.indices[row];
            const differences = frame.states.subarray(k,k+6).map((value,j) => value - ref.states[refOffset+j]);
            maxNodePositionDifferenceKm = Math.max(maxNodePositionDifferenceKm, Math.hypot(...differences.slice(0,3)));
            maxNodeVelocityDifferenceKmPerSec = Math.max(maxNodeVelocityDifferenceKmPerSec, Math.hypot(...differences.slice(3,6)));
          }
        }
      }
      const stats = list => {
        const sorted = [...list].sort((a,b) => a-b);
        return {median:(sorted[5]+sorted[6])/2, max:sorted.at(-1)};
      };
      const transferBytes = warm.states.byteLength + warm.indices.byteLength + warm.status.byteLength + warm.sgp4ErrorCodes.byteLength;
      measurements.push({objects:size, valid, transferBytes, firstComputeMs, firstRoundTripMs, samples:12, workerComputeMs:stats(compute), roundTripMs:stats(before)});
    }
    check(maxNodePositionDifferenceKm < 1e-5 && maxNodeVelocityDifferenceKmPerSec < 1e-8, "Node and browser states disagree");
    const ids = [objects[1].catalogId, objects[0].catalogId];
    const {frame: subset} = await service.sample({tdb,catalogIds:ids});
    check(subset.indices[0] === 1 && subset.indices[1] === 0, "selection order lost");
    const {frame: stale} = await service.sample({tdb:{...tdb,secondsSinceJ2000:tdb.secondsSinceJ2000+864000},catalogIds:ids});
    check(stale.status.every(status => status === 1) && stale.states.every(Number.isNaN), "stale data must be masked");
    let rejected = false;
    try { await createGpCatalogWorkerService("/bad/manifest.json"); }
    catch (error) { rejected = String(error).includes("SHA-256 mismatch"); }
    check(rejected,"worker accepted corrupt snapshot");
    return {passed:true, loadWithManifestAndWorkerMs, first500ReadyMs, measurements, maxNodePositionDifferenceKm, maxNodeVelocityDifferenceKmPerSec,
      replayExactInBrowser:true, reorderedSelection:true, staleMasked:true, corruptSnapshotRejected:true};
  } finally {service.dispose();}
})().then(value=>globalThis.report=value, error=>globalThis.report={passed:false,error:String(error),stack:error.stack});
`;

const bundleOptions = {bundle: true, write: false, format: "esm", platform: "browser", target: "es2022"};
// Mirror next.config.mjs: this worker uses satellite.js's JavaScript SGP4 only.
const removeUnusedWasm = {
  name: "satellite-js-browser",
  setup(plugin: {
    onResolve: (filter: {filter: RegExp}, callback: (args: {importer: string}) => {path: string; namespace: string} | undefined) => void;
    onLoad: (filter: {filter: RegExp; namespace: string}, callback: () => {contents: string}) => void;
  }) {
    plugin.onResolve({filter: /^\.\/wasm\/index\.js$/}, ({importer}) =>
      importer.replaceAll("\\", "/").endsWith("/satellite.js/dist/index.js")
        ? {path: "unused-wasm", namespace: "satellite-js-browser"} : undefined);
    plugin.onLoad({filter: /.*/, namespace: "satellite-js-browser"}, () => ({contents: "export {};"}));
  },
};
const [client, worker] = await Promise.all([
  build({...bundleOptions, stdin: {contents: entry, resolveDir: process.cwd(), loader: "ts"}}),
  build({...bundleOptions, entryPoints: ["app/workers/gpCatalog.worker.ts"], plugins: [removeUnusedWasm]}),
]);
const prefix = "/api/ephemeris/gp-catalog/";
const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  if (url.pathname.startsWith(prefix)) {
    const gate = await GET(new Request(url), {params: Promise.resolve({file: url.pathname.slice(prefix.length)})});
    response.writeHead(gate.status, Object.fromEntries(gate.headers.entries())).end(Buffer.from(await gate.arrayBuffer()));
    return;
  }
  if (url.pathname === "/bad/manifest.json") {response.setHeader("Content-Type", "application/json"); response.end(JSON.stringify(manifest)); return;}
  if (url.pathname === "/bad/" + manifest.fileName) {response.end(broken); return;}
  if (url.pathname === "/reference") {response.setHeader("Content-Type", "application/json"); response.end(referenceJson); return;}
  if (url.pathname === "/client.js" || url.pathname.endsWith("gpCatalog.worker.ts")) {
    response.setHeader("Content-Type", "text/javascript");
    response.end((url.pathname === "/client.js" ? client : worker).outputFiles[0].text);
    return;
  }
  if (url.pathname === "/") {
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
  const origin = "http://127.0.0.1:" + (server.address() as {port: number}).port;
  if ((await fetch(origin + prefix + "unrelated.json")).status !== 404) throw new Error("Route serves a file other than the manifest asset");
  browser = await chromium.launch({channel: process.env.PW_CHANNEL ?? "msedge"});
  const page = await browser.newPage();
  await page.goto(origin);
  await page.waitForFunction(() => Boolean((globalThis as unknown as {report: unknown}).report), null, {timeout: 60_000});
  const result = await page.evaluate(() => (globalThis as unknown as {report: {passed: boolean}}).report);
  const report = {browser: browser.version(), manifest, tdb, retainedHeapDeltaMiB, replaySha256,
    directTle: {compared, maxPositionErrorKm: tlePositionErrorKm, maxVelocityErrorKmPerSec: tleVelocityErrorKmPerSec}, ...result};
  if (report.passed && !args.includes("--check")) {
    writeFileSync("docs/handoff/f4-gp-catalog-validation.json", JSON.stringify(report, null, 2) + "\n");
  }
  console.log(JSON.stringify(report));
  if (!report.passed) process.exitCode = 1;
} finally {
  await browser?.close();
  await new Promise<void>((done, reject) => server.close(error => error ? reject(error) : done()));
}
