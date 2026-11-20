# Solar Sim to MechSpace Link

This document records the Solar Sim side of the MechSpace integration described in `SOLAR_SIM_LINK_PLAN_2026-11-20.md`.

## L0 baseline

The Solar Sim checkout was a shallow clone at the start of this work. `git fetch --unshallow` completed successfully on 2026-11-20. The checkout is now a full clone.

The existing user changes remain in the working tree.

- `README.md` remains modified.
- `public/textures/planets/moon.jpg` remains deleted.
- `public/textures/planets/moon_2k.jpg` remains deleted.

Baseline commands were run after dependency installation.

| Command | Result |
| --- | --- |
| `npm ci` | Passed. 549 packages installed. npm reported existing deprecation and blocked install-script warnings. |
| `npm run test:mission` | Passed. 3 test files and 32 tests passed. |
| `npm run build` | Passed. Next.js compiled, type checking completed, and 7 static pages were generated. Existing React hook lint warnings remain. |

## L1 handoff contract

`app/lib/missionHandoff.ts` implements `mission-handoff` version 1.

- `createMissionHandoffV1` constructs and validates a frame.
- `parseMissionHandoff` and `parseMissionHandoffJson` reject missing fields, invalid UTC epochs, non-finite values, zero solar direction, invalid orbit values, and unsupported versions.
- `encodeMissionHandoff` and `decodeMissionHandoff` use UTF-8 base64url without padding.
- `missionHandoffToMechSpaceLink` generates a `?handoff=<base64url>` link.
- `downloadMissionHandoff` downloads the validated frame as JSON.

The frame records the Solar Sim source commit, solver, source model, mission identity, UTC epoch, mission time in seconds, target orbit in meters and radians, solar direction, eclipse model, and optional relative state in meters and meters per second.

The Mission Workbench exposes `Handoff JSON` and `Open MechSpace` beside the selected plan. The frame source commit defaults to the current Git `HEAD` at Next.js build time and can be overridden with `NEXT_PUBLIC_GIT_COMMIT`. The default local target is `http://localhost:4187/`. Set `NEXT_PUBLIC_MECHSPACE_URL` when a different MechSpace base URL is needed.

The existing interplanetary Mission Workbench does not yet produce a planetocentric rendezvous state. Its handoff export therefore marks the frame as `ephemeris`, uses the plan parking-orbit altitude as a prescribed circular target orbit, derives the solar direction from the first leg departure vector, and omits `relative` unless a caller supplies one through `missionPlanToHandoff`. These defaults are explicit in the exported frame and leave the L2 and L3 handoff state for later integration.

## Verification

The L1 tests in `app/lib/__tests__/missionHandoff.test.ts` cover JSON and base64url round trips, SI-valued fields, invalid field rejection, unsupported versions, and MechSpace link generation.
