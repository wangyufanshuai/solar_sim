/**
 * Canonical scene IDs and physical-centre NAIF IDs.
 * A system barycentre has its own ID, including Earth-Moon (3) and Earth (399).
 * A DE440 SPK reader must check which physical centres its loaded segments cover.
 * https://naif.jpl.nasa.gov/pub/naif/toolkit_docs/C/req/naif_ids.html
 */
export const BODY_NAIF_IDS = {
  ssb: 0,
  sun: 10,
  mercury: 199,
  venus: 299,
  earth: 399,
  moon: 301,
  mars: 499,
  jupiter: 599,
  saturn: 699,
  uranus: 799,
  neptune: 899,
  pluto: 999,
  "mercury-barycenter": 1,
  "venus-barycenter": 2,
  "earth-moon-barycenter": 3,
  "mars-barycenter": 4,
  "jupiter-barycenter": 5,
  "saturn-barycenter": 6,
  "uranus-barycenter": 7,
  "neptune-barycenter": 8,
  "pluto-barycenter": 9,
} as const;

export type CanonicalBodyId = keyof typeof BODY_NAIF_IDS;

export function naifIdForBody(bodyId: string): number {
  const canonical = bodyId.toLowerCase();
  const known = BODY_NAIF_IDS[canonical as CanonicalBodyId];
  if (known !== undefined) return known;

  const match = /^naif:(-?\d+)$/.exec(canonical);
  if (match && Number.isSafeInteger(Number(match[1]))) return Number(match[1]);

  throw new RangeError(`Unknown canonical body ID: ${bodyId}`);
}

export function bodyIdForNaif(naifId: number): string | undefined {
  return (Object.entries(BODY_NAIF_IDS).find(([, id]) => id === naifId)?.[0]);
}
