import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { A11_SOURCES, buildAllA11ReferenceTables, buildEarthMultipleScatteringTable } =
  require("../../app/lib/a11AtmosphereReference.ts") as typeof import("../../app/lib/a11AtmosphereReference");

const output = resolve(process.env.A11_ATMOSPHERE_OUTPUT ?? "app/data/a11AtmosphereReference.json");
const tables = buildAllA11ReferenceTables();
const convergence = tables.map(table => ({
  profile: table.profile.id, limbRows: table.convergenceRows.length,
  maxSingle: Math.max(...table.convergenceRows.map(row => row.maxRelativeChange),
    table.horizonRedness.sunset.maxRelativeChange, table.horizonRedness.daytime.maxRelativeChange),
}));
console.log(JSON.stringify({ convergence }, null, 2));

const earth = tables.find(table => table.profile.id === "earth")!;
const earthMultipleVsSingle = buildEarthMultipleScatteringTable(earth);
const earthCases = [...earthMultipleVsSingle.limb, ...earthMultipleVsSingle.horizon];
const maxEarthTotalChange = Math.max(...earthCases.map(row => row.maxRelativeChange));
const maxEarthSecondOrderChange = Math.max(...earthCases.map(row => row.maxSecondOrderRelativeChange));
const artifact = {
  schema: "a11-atmosphere-reference-v1",
  method: "Spherical scalar radiative transfer, clear-air single scattering. Earth also integrates two-scatter paths.",
  wavelengthsNm: { red: 680, green: 550, blue: 440 },
  radianceUnits: "spectral radiance per unit incident spectral irradiance",
  earthBoundary: "Black ground and no incoming radiation from space except a collimated Sun. Rayleigh and Mie, omitting ozone.",
  sources: A11_SOURCES,
  convergence, maxEarthTotalChange, maxEarthSecondOrderChange,
  earthMultipleVsSingle,
  profiles: tables,
};
writeFileSync(output, JSON.stringify(artifact, null, 2) + "\n", "utf8");
console.log(JSON.stringify({ output, earthCases: earthCases.length, maxEarthTotalChange, maxEarthSecondOrderChange }, null, 2));
if (convergence.some(row => row.maxSingle >= 0.01) || maxEarthTotalChange >= 0.01 || maxEarthSecondOrderChange >= 0.01) {
  process.exitCode = 1;
}
