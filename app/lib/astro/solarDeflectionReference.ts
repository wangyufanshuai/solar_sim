import type { TdbTime, Vec3 } from "./contract";

export interface SolarDeflectionRay {
  readonly gamma: 0 | 1;
  readonly trueDirectionIcrf: Vec3;
  readonly physicalDirectionIcrf: Vec3;
  readonly magnifiedDirectionIcrf: Vec3;
  readonly trueElongationRad: number;
  readonly apparentElongationRad: number;
  readonly deflectionArcsec: number;
  readonly impactSolarRadii: number;
}

export interface SolarDeflectionReference {
  readonly schema: "solar-deflection-reference";
  readonly model: "static monopole first-order PPN";
  readonly epochUtc: string;
  readonly epochTdb: TdbTime;
  readonly observer: "geocentre";
  readonly frame: "ICRF";
  readonly sunDirectionIcrf: Vec3;
  readonly observerSunDistanceM: number;
  readonly solarRadiusM: number;
  readonly solarAngularRadiusRad: number;
  readonly displayMagnification: number;
  readonly limb: { readonly gr: SolarDeflectionRay; readonly newtonian: SolarDeflectionRay };
  readonly stars: readonly {
    readonly catalogRow: number;
    readonly name: string;
    readonly visualMagnitude: number;
    readonly gr: SolarDeflectionRay;
    readonly newtonian: SolarDeflectionRay;
  }[];
  readonly source: { readonly ephemerisSha256: string; readonly starCatalogSha256: string; readonly starCatalog: string };
}

/** Load the reference fixture without reading the on-disk astronomy catalogs in the browser. */
export async function loadSolarDeflectionReference(): Promise<SolarDeflectionReference> {
  const { default: fixture } = await import("./fixtures/solar-deflection-reference.json");
  return fixture as unknown as SolarDeflectionReference;
}
