/**
 * Roadmap F / C4: shared Playwright setup for /flight evidence scripts (screenshots, jitter).
 *
 * The camera and instant are set through the page's own controls, so the same options reproduce
 * the same view on code before and after a change:
 *   --focus earth|moon|craft      视点 button
 *   --distance-km <km>            camera distance from the focus. Uses window.__flightDebug.setView when
 *                                 the page has it; otherwise wheels in until OrbitControls clamps at its
 *                                 minDistance (20 km on the pre-C4 page), and reports the distance reached.
 *   --fraction <f>                set the time slider to fraction f of the replay (before --event)
 *   --event <text>                click the first event-list entry whose text contains <text> (a kind name
 *                                 such as 分级, or the event's own label); sets the clock to that event
 *   --check <aria-label>          tick a checkbox by its aria-label (repeatable)
 *   --uncheck <aria-label>        untick a checkbox by its aria-label (repeatable)
 *   --orbit <dx>,<dy>             after the above, drag the orbit camera by (dx, dy) px from the canvas centre
 */
import { chromium, type Browser, type Locator, type Page } from "playwright";

export type FlightOptions = {
  focus?: string;
  distanceKm?: number;
  fraction?: number;
  event?: string;
  check: string[];
  uncheck: string[];
  orbit?: [number, number];
};

export function parseFlightOptions(args: string[]): { positional: string[]; options: FlightOptions } {
  const positional: string[] = [];
  const options: FlightOptions = { check: [], uncheck: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    const next = () => {
      const v = args[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === "--focus") options.focus = next();
    else if (a === "--distance-km") options.distanceKm = Number(next());
    else if (a === "--event") options.event = next();
    else if (a === "--fraction") options.fraction = Number(next());
    else if (a === "--check") options.check.push(next());
    else if (a === "--uncheck") options.uncheck.push(next());
    else if (a === "--orbit") {
      const [dx, dy] = next().split(",").map(Number);
      options.orbit = [dx!, dy!];
    }
    else positional.push(a);
  }
  return { positional, options };
}

const FOCUS_BUTTON: Record<string, string> = { earth: "地球", moon: "月球", craft: "航天器" };

export async function openFlight(url: string): Promise<{ browser: Browser; page: Page }> {
  const browser = await chromium.launch({
    channel: process.env.PW_CHANNEL || undefined,
    args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11"],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForFunction(() => (window as unknown as { __flightDebug?: unknown }).__flightDebug !== undefined, undefined, { timeout: 60_000 });
  await page.waitForTimeout(4000); // textures
  return { browser, page };
}

/** camera distance from the orbit target (the render origin), in km */
export async function cameraDistanceKm(page: Page): Promise<number> {
  return page.evaluate(() => {
    const d = (window as unknown as { __flightDebug: { camera: () => { position: number[] }; state: () => { kmPerUnit: number } } }).__flightDebug;
    const p = d.camera().position;
    return Math.hypot(p[0]!, p[1]!, p[2]!) * d.state().kmPerUnit;
  });
}

/** DOM click: the Next.js dev overlay badge covers the bottom-left corner and swallows pointer clicks */
export const domClick = (l: Locator) => l.evaluate((el) => (el as HTMLElement).click());

export async function applyFlightOptions(page: Page, o: FlightOptions): Promise<void> {
  for (const label of o.check) await page.getByLabel(label, { exact: true }).check();
  for (const label of o.uncheck) await page.getByLabel(label, { exact: true }).uncheck();
  if (o.fraction !== undefined) {
    await page.getByLabel("时间", { exact: true }).evaluate((el, v) => {
      const input = el as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, v);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }, String(o.fraction));
    await page.waitForTimeout(500);
  }
  if (o.event) {
    // pages before the C4 event pass have no list test id: fall back to any button starting with the text
    const list = page.getByTestId("flight-event-list");
    const scope = (await list.count()) > 0 ? list.getByRole("button", { name: o.event }) : page.getByRole("button", { name: new RegExp(`^${o.event}`) });
    await domClick(scope.first());
  }
  if (o.focus) {
    const name = FOCUS_BUTTON[o.focus];
    if (!name) throw new Error(`unknown focus ${o.focus}`);
    await domClick(page.getByRole("button", { name, exact: true }));
    await page.waitForTimeout(800);
  }
  if (o.distanceKm !== undefined) {
    const hasSetter = await page.evaluate(() => typeof (window as unknown as { __flightDebug: { setView?: unknown } }).__flightDebug.setView === "function");
    if (hasSetter) {
      await page.evaluate((km) => (window as unknown as { __flightDebug: { setView: (v: { distanceKm: number }) => void } }).__flightDebug.setView({ distanceKm: km }), o.distanceKm);
    } else {
      // pre-C4 page: wheel in until OrbitControls clamps at minDistance
      let last = Infinity;
      for (let i = 0; i < 400; i++) {
        await page.mouse.move(720, 450);
        await page.mouse.wheel(0, -400);
        await page.waitForTimeout(40);
        if (i % 20 === 19) {
          await page.waitForTimeout(800);
          const d = await cameraDistanceKm(page);
          if (d > last * 0.999) break;
          last = d;
        }
      }
    }
  }
  if (o.orbit) {
    const [dx, dy] = o.orbit, steps = 20;
    await page.mouse.move(720, 450);
    await page.mouse.down();
    for (let i = 1; i <= steps; i++) await page.mouse.move(720 + (dx * i) / steps, 450 + (dy * i) / steps);
    await page.mouse.up();
  }
  await page.waitForTimeout(1500); // orbit-control damping settles
}
