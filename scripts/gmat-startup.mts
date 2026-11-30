import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Write an isolated R2026a startup file and, optionally, keep its point-mass axes fixed to DE440 ICRF. */
export function writeGmatStartup(gmatBin: string, outputDir: string, fixedIcrf: boolean): string {
  const original = readFileSync(join(gmatBin, "gmat_startup_file.txt"), "utf8");
  const set = (input: string, name: string, value: string) => {
    const pattern = new RegExp(`^${name}\\s*=.*$`, "mu");
    if (!pattern.test(input)) throw new Error("GMAT startup is missing " + name);
    return input.replace(pattern, () => `${name} = ${value.replaceAll("\\", "/")}`);
  };
  let contents = set(original, "OUTPUT_PATH", outputDir + "/");
  if (fixedIcrf) {
    const source = readFileSync(join(gmatBin, "../data/icrf/ICRF_Table.txt"), "utf8");
    const epochs = source.trim().split(/\r?\n/u).map(line => line.split(",", 1)[0]!.trim());
    if (epochs.length < 10 || epochs.some((value, i) => !Number.isFinite(Number(value)) || (i > 0 && !(Number(value) > Number(epochs[i - 1]))))) {
      throw new RangeError("Unexpected GMAT ICRF table layout");
    }
    const table = join(outputDir, "icrf-fixed.txt");
    // R2026a normalizes the Euler vector. A tiny nonzero angle avoids 0/0 and is numerically identity.
    writeFileSync(table, epochs.map(epoch => `${epoch}, 1.0e-30, 0.0, 0.0`).join("\n") + "\n", { flag: "wx" });
    contents = set(contents, "ICRF_FILE", table);
  }
  const startup = join(outputDir, "startup.txt");
  writeFileSync(startup, contents, { flag: "wx" });
  return startup;
}
