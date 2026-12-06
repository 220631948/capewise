<!--
FILE: docs/plans/2026-12-06-cw-nf-tier3-street-address-points-residual.md
PURPOSE: PRAR-X plan draft for the Tier-3 street-address-points RESIDUAL (HEL-27 / CW-NF-003 candidate), reconciled against trunk ec7f2449. Plan authorizes NO code.
LAST-VERIFIED: 2026-12-06
CHANGE NOTES:
  - 2026-12-06: Created by orchestrator after the Tier-3 feature was found IMPLEMENTED on trunk (2026-11-29). Residual = rights flip + gap audit only.
-->

# Plan draft — Tier 3 street-address points: residual scope (HEL-27 / CW-NF-003)

## 1. Status & authorization

| Field | Value |
|---|---|
| Status | `PLAN_DRAFT` — no code authorized. HEL-36 gate: per-issue implementation approval required before any repo write. |
| Base | `origin/master` @ `ec7f2449` |
| Finding | The candidate feature is **already implemented**: `docs/plans/2026-11-28-cct-odp-street-address-points-tier3.md` is marked `IMPLEMENTED` (2026-11-29), T1–T5 landed, T6 deliberately skipped (Land Parcels already carries ADR_NO/STR_NAME/OFC_SBRB_NAME). |

## 2. Goal / obstacle

- **Goal:** close the residual gap so address points are first-class: rights-cleared in the fail-closed registry, search-wired, and regression-tested — without re-doing shipped work.
- **Obstacle:** `address_points` registry entry (`src/registry/mapLayerRegistry.ts:678-699`) has **no `rights` field**, so `layerDataRights()` (`mapLayerRegistry.ts:1669`) returns `'unverified'` → symbology editor and any production ingestion stay gated even though the dataset itself is cleared.

## 3. Verified evidence (trunk @ ec7f2449)

- Registry layer: `src/registry/mapLayerRegistry.ts:678-699` — `address_points`, Point/vector, ODP_SPLIT_6/1, 866,457 pts, clustering 60px/zoom14, URL `esapqa.capetown.gov.za/.../ODP_SPLIT_6/FeatureServer/1`.
- Client: `src/source_connectors/cctOpenDataClient.ts:562+` — `CctAddressRecord`, `queryCctStreetAddressNumbers` (12 address fields, EPSG:4326 out, Null-Island rejection, LRU cache); `:659+` suburb wards ODP_SPLIT_5/6.
- Tests: `scripts/cct-odp-address-points.test.ts` — AC-1 shape, AC-2 Null-Island/out-of-bounds rejection, AC-2/3 live provenance mapping, AC-5 graceful fallback; registered in `test:quality`.
- Search: `server.ts:1533` `GET /api/search` with tenant-aware `enforceSearchAccess`; client `src/components/search/OmniSearchPalette.tsx:435` fetches `/api/search` with auth headers; address filter mode at `:129/:1022`.
- Licence: `docs/planning/08-licence-registry.json` `DATA-023` — Street Address Numbers, `city-owned`, `permitted-with-attribution`, `reviewRequired: false`, verified live 2026-11-28 (`docs/research/2026-11-28-cct-odp-dataset-verification.md`).
- Gate: `scripts/quality/licence-gate.mjs` fails the build on unapproved registry status; `layerDataRights()` fail-closed default at `mapLayerRegistry.ts:1669`.

## 4. Three moves

- **A (best):** minimal residual patch — set `rights: 'approved'` (with DATA-023 citation) on the `address_points` registry entry; add a unit test asserting `layerDataRights('address_points') === 'approved'`; verify `/api/search` address path returns ODP records in the emulator flow. Touches 2 files.
- **B:** full consumer wiring (T6 revisited) — wire address points into `OmniSearchPalette` results as a distinct provider. Larger blast radius; rejected for now (plan itself documents T6 as deliberately skipped).
- **C:** no-change — leave unverified; address search keeps working via parcels. Rejected: fails the "first-class address points" goal and leaves a cleared dataset gated.

## 5. Best move detail (A) — files, TDD sequence

1. `src/registry/mapLayerRegistry.ts:678` — add `rights: 'approved'` + comment citing DATA-023. **Test first:** extend the registry unit tests with a failing assertion `layerDataRights('address_points') === 'approved'`, then flip the field, then green.
2. Search-path regression test in `scripts/cct-odp-address-points.test.ts` (or adjacent suite): address query returns provenance `cct-odp-street-address-numbers`, rejects `[0,0]`.
3. Run `npm run test:quality` (env-blocked via npm here — invoke the test file directly: `node --import tsx --test scripts/cct-odp-address-points.test.ts`), `npx tsc --noEmit`, licence-gate.

## 6. Task 0 owner gates (all must be satisfied before ANY code)

1. HEL-36 per-issue implementation approval on the Linear issue (HEL-27/CW-NF-003) — **not granted**.
2. Licence gate green with the rights flip (`node scripts/quality/licence-gate.mjs`).
3. Per-layer rights audit sign-off recorded against DATA-023 (already `reviewRequired: false` — confirm no policy change since 2026-11-30).

## 7. Acceptance criteria

- `layerDataRights('address_points') === 'approved'`; licence-gate passes; quality suite green; tsc clean; no other registry entries touched; diff ≤ ~10 lines.

## 8. Risks & rollback

- Risk: rights flip without UI change could imply symbology editability the product hasn't reviewed — mitigate by shipping registry+test only, no SymbologyPanel change.
- Rollback: revert the one-line registry change; no data migration involved.
