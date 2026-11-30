/** Exercise the production client and a real module Worker in an installed browser. */
import { createRequire } from "node:module";
import { once } from "node:events";
import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
const { build } = (() => {
  for (const id of ["esbuild", join(process.cwd(), "node_modules/tsx/node_modules/esbuild")]) {
    try { return require(id); } catch { /* try the tsx dependency */ }
  }
  throw new Error("esbuild not available");
})();
const reference = JSON.parse(readFileSync("scripts/fixtures/de440-cspice.json", "utf8")).states.find(
  (s: {targetNaifId:number; seconds:number}) => s.targetNaifId === 399 && s.seconds === 0).state;
const source = `
import { createDe440WorkerService } from './app/lib/astro/de440WorkerService';
const check = (value, message) => { if (!value) throw Error(message); };
globalThis.result = (async () => {
  const NativeWorker = globalThis.Worker;
  let messages = 0;
  globalThis.Worker = class extends NativeWorker {
    postMessage(...args) { messages++; return super.postMessage(...args); }
  };
  const bytes = await (await fetch('/kernel')).arrayBuffer();
  const start = performance.now();
  const service = createDe440WorkerService(bytes, 'browser-validation');
  check(bytes.byteLength === 0, 'kernel must be transferred');
  const epoch = seconds => ({scale:'TDB', secondsSinceJ2000:seconds});
  const request = {start:epoch(-86400), end:epoch(86400), bodyIds:['sun','earth','moon'], frame:'ICRF', center:'SSB'};
  try {
    const [first, second] = await Promise.all([service.prepareWindow(request), service.prepareWindow({...request, start:epoch(0)})]);
    const firstWindowsMs = performance.now() - start;
    const tdb = epoch(0);
    const state = first.bodyState('earth', tdb, 'ICRF', 'SSB');
    check(JSON.stringify(state) === JSON.stringify(second.bodyState('earth',tdb,'ICRF','SSB')), 'concurrent windows disagree');
    const reference = __REFERENCE__;
    const positionErrorKm = Math.hypot(...state.posKm.map((v,i)=>v-reference[i]));
    check(positionErrorKm < 1e-5, 'CSPICE state mismatch');
    const beforeQueries = messages;
    for(let i=0;i<1000;i++) first.bodyState('moon',epoch(i),'IAU_EARTH',{bodyId:'earth'});
    const queryMessages = messages - beforeQueries;
    check(queryMessages === 0, 'state queries must be local');
    let outside = false;
    try { first.bodyState('earth',epoch(86401),'ICRF','SSB'); } catch(e) {outside=e instanceof RangeError;}
    check(outside,'out-of-window error lost');
    let uncovered = false;
    try {await service.prepareWindow({...request,bodyIds:['jupiter']});} catch(e) {uncovered=e instanceof RangeError;}
    check(uncovered,'physical centre must not alias barycentre');
    await service.prepareWindow(request);
    const pending = service.prepareWindow(request).then(()=>false,()=>true);
    service.dispose();
    check(await pending,'dispose must reject pending requests');
    const afterDispose = first.bodyState('earth',tdb,'ICRF','SSB');
    check(JSON.stringify(afterDispose) === JSON.stringify(state),'local coefficients must survive dispose');
    const failed = createDe440WorkerService(new ArrayBuffer(32));
    let corrupt = false;
    try {await failed.prepareWindow(request);} catch(e) {corrupt=e instanceof RangeError;} finally {failed.dispose();}
    check(corrupt,'load failure must propagate');
    return {passed:true, positionErrorKm, firstWindowsMs, localQueries:1000, queryMessages, concurrentWindows:2, localEvaluatorSurvivesDispose:true, uncoveredTargetRejected:true};
  } finally {service.dispose();}
})().then(value=>globalThis.report=value,error=>globalThis.report={passed:false,error:String(error),stack:error.stack});
`.replace("__REFERENCE__", JSON.stringify(reference));
const options = { bundle: true, write: false, format: "esm", platform: "browser", target: "es2022" };
const client = await build({ ...options, stdin: {contents: source, resolveDir: process.cwd(), loader: "ts"} });
const worker = await build({ ...options, entryPoints: ["app/workers/de440Ephemeris.worker.ts"] });
const kernel = readFileSync(resolve(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp"));
const server = createServer((request, response) => {
  if (request.url === "/kernel") { response.end(kernel); return; }
  if (request.url?.endsWith("de440Ephemeris.worker.ts")) { response.setHeader("Content-Type", "text/javascript"); response.end(worker.outputFiles[0].text); return; }
  if (request.url === "/client.js") { response.setHeader("Content-Type", "text/javascript"); response.end(client.outputFiles[0].text); return; }
  if (request.url === "/") {response.setHeader("Content-Type", "text/html"); response.end('<script type="module" src="/client.js"></script>'); return;}
  response.writeHead(404).end();
});
async function listen() {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + (server.address() as {port: number}).port + "/";
}

function closeServer() {
  return new Promise<void>((done, reject) => server.close(error => error ? reject(error) : done()));
}

let browser;
try {
  const origin = await listen();
  browser = await chromium.launch({channel: process.env.PW_CHANNEL ?? "msedge"});
  let page = await browser.newPage();
  try {
    await page.goto(origin);
  } catch (error) {
    // Some OS ephemeral port ranges include ports reserved by Chromium.
    if (!(error instanceof Error) || !error.message.includes("net::ERR_UNSAFE_PORT")) throw error;
    await page.close();
    await closeServer();
    page = await browser.newPage();
    await page.goto(await listen());
  }
  await page.waitForFunction(() => Boolean((globalThis as unknown as {report: unknown}).report), null, {timeout: 30000});
  const report = await page.evaluate(() => (globalThis as unknown as {report: {passed: boolean}}).report);
  const result = {generatedAt:new Date().toISOString(), browser:await browser.version(), ...report};
  if (!process.argv.includes("--check")) {
    writeFileSync("docs/handoff/f2-worker-validation.json", JSON.stringify(result,null,2)+"\n");
  }
  console.log(JSON.stringify(result));
  if(!report.passed) process.exitCode=1;
} finally {
  await browser?.close();
  if (server.listening) await closeServer();
}
