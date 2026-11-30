/** Roadmap F / C3: print the provisional ephemeris error against JPL Horizons as a Markdown table. */
// app/ is compiled as CommonJS by tsx (package.json has no "type"), so take the namespace object
import * as reference from "../../app/components/flight/provisionalEphemerisReference";

const { HORIZONS_LIMIT_ARCSEC, horizonsErrors } = ((reference as unknown as { default?: typeof reference }).default ?? reference);

const rows = await horizonsErrors();
console.log("| 检查点 | 天体 | 日心方向误差 (″) | 限值 (″) | 位置误差 (km) | 日心距离误差 (km) |");
console.log("| --- | --- | ---: | ---: | ---: | ---: |");
for (const r of rows) {
  console.log(`| ${r.checkpoint} | ${r.body} | ${r.angleArcsec.toFixed(2)} | ${HORIZONS_LIMIT_ARCSEC[r.body]} | ${Math.round(r.positionKm).toLocaleString("en-US")} | ${Math.round(r.distanceKm).toLocaleString("en-US")} |`);
}
