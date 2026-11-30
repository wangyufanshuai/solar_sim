import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { MissionScript } from "../app/lib/flight/missionScript";
import { writeGmatStartup } from "./gmat-startup.mts";

const require = createRequire(import.meta.url);
const { exportMissionGmatScript } = require("../app/lib/flight/missionOem.ts") as typeof import("../app/lib/flight/missionOem");

try {
  const { values } = parseArgs({
    options: {
      input: { type: "string" },
      output: { type: "string" },
      report: { type: "string" },
      spk: { type: "string" },
      "tdb-profile": { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    process.stdout.write("node --import tsx scripts/export-mission-gmat.mts --input MISSION.json|- [--output MISSION.script] [--report SAMPLES.csv] [--spk LOCAL.bsp] [--tdb-profile NEW_DIR]\n");
  } else {
    if (!values.input) throw new RangeError("Expected --input MISSION.json");
    const mission = JSON.parse(readFileSync(values.input === "-" ? 0 : values.input, "utf8").replace(/^\uFEFF/u, "")) as MissionScript;
    const script = exportMissionGmatScript(mission, {
      outputFileName: values.report, ephemerisSpkPath: values.spk === undefined ? undefined : resolve(values.spk),
      clock: values["tdb-profile"] ? "tdb" : "native",
    });
    if (values["tdb-profile"]) {
      const outputDir = resolve(values["tdb-profile"]);
      const gmatBin = dirname(resolve(process.env.GMAT_CONSOLE_PATH ?? "D:/SolarSimData/reference/gmat/R2026a/bin/GmatConsole.exe"));
      mkdirSync(outputDir);
      const startup = writeGmatStartup(gmatBin, outputDir, true);
      process.stderr.write(`GMAT startup profile: ${startup}\n`);
    }
    if (values.output) writeFileSync(values.output, script, { encoding: "utf8", flag: "wx" });
    else process.stdout.write(script);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
