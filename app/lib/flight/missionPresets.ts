import type { MissionScript } from "./missionScript";

export const missionPresetIds = ["apollo-free-return", "artemis-opf", "earth-mars-2028", "mars2020-tcm3"] as const;
export type MissionPresetId = (typeof missionPresetIds)[number];

const presets = {
  "apollo-free-return": () => import("./fixtures/f10-apollo-free-return.json"),
  "artemis-opf": () => import("./fixtures/f10-artemis-opf.json"),
  "earth-mars-2028": () => import("./fixtures/f10-earth-mars-2028.json"),
  "mars2020-tcm3": () => import("./fixtures/f10-mars2020-tcm3.json"),
};

/** Fresh editable copy. The original replay and benchmark reports keep their own formats. */
export async function loadMissionPreset(id: MissionPresetId): Promise<MissionScript> {
  return structuredClone((await presets[id]()).default) as unknown as MissionScript;
}
