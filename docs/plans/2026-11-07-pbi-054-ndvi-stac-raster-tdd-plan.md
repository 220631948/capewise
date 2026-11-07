<!--
FILE: docs/plans/2026-11-07-pbi-054-ndvi-stac-raster-tdd-plan.md
PURPOSE: PRAR-X Level A TDD implementation plan for PBI-054 (Sentinel-2 STAC Raster &
         Dynamic NDVI Engine, FEAT-EO-001). Governs the residual work needed to satisfy
         AC-1..AC-3: a provisioned raster backend, tile caching, provenance display,
         cloud-cover fallback, canonical ownership, and closure of the unvalidated
         asset-URL proxy surface.
LAST-VERIFIED: 2026-11-07
AUTHORITY: High (Implementation Plan) once the owner decisions in §4 are recorded. This
         plan authorizes no code until then; it records verified baseline facts and open
         gates only.
CHANGE NOTES:
  - 2026-11-07: Plan authored, closing the plan-coverage gap flagged by the 2026-11-06
    eligibility audit. Records the unvalidated `assetUrl` proxy surface and the
    estimated-NDVI evidence defect found during authoring. No product code, route,
    migration, test, or queue row changed.
  - 2026-11-07 (implementation, SPEC-UPDATE-087): Phase 1 (assetUrl allowlist),
    Phase 2 (estimated index removed, `indexComputed: false`), and Phase 3
    (`Cache-Control` contract + `TITILER_URL` env documentation) landed. Phase 4
    (client tile layer/fallback) did not: no TiTiler host is provisioned and AC-1
    remains unprovable. §4.2 and §4.4 stay open.
-->

# PBI-054 — Sentinel-2 STAC Raster & Dynamic NDVI Engine: PRAR-X TDD Implementation Plan

> **Status:** `PARTIALLY IMPLEMENTED` (Phases 1–3) — raster hosting and the client surface remain open
> **Planning authority:** feature spec [`FEAT-EO-001`](features/earth-observation-integration.md); [ADR-0028](../decisions/ADR-0028-cloud-native-geoint-and-raster-architecture.md) D3 (Accepted 2026-11-04) settles the TiTiler/STAC architecture, not its host; no PBI-054-specific QDR exists
> **Backlog:** `PBI-054`, `P1`, registered in [`05-PRODUCT-BACKLOG.md`](../planning/05-PRODUCT-BACKLOG.md) and [`15-NEXT-WORK-QUEUE.md`](../planning/15-NEXT-WORK-QUEUE.md) §1.B `NEXT` #12
> **Queue status:** `NEXT` — not dispatchable. A NEXT row is not implementation authorization ([root `AGENTS.md`](../../AGENTS.md) §21.1).

---

## 1. Executive Summary & Problem Statement

The product needs on-demand vegetation-health imagery for any Cape Town parcel without storing terabytes of Sentinel-2 scenes. The bounded core that landed on master does the honest half: it validates STAC queries, bounds the upstream call, normalises Tier-1 provenance, and returns a structured `503 TITILER_UNAVAILABLE` instead of fabricating PNG bytes.

What it does not do is render a tile. `TITILER_URL` is read from the environment at `ndviRoutes.ts:31` and is not present in `.env.example`, so a default deployment cannot satisfy AC-1. Three further defects surfaced during authoring and are recorded here because they change the shape of the work:

1. **An estimated number is presented as a measured index.** `stacSentinelNdvi.ts:162-170` derives `estimatedMeanNdvi` from sun elevation and cloud cover, then emits it as `Mean 10m NDVI` in a Tier-1 evidence assertion (`:193`) and in the user-facing summary (`:216`). It is not computed from B04/B08 pixels. That is a Zero-Mock Policy violation in effect, whatever the intent.
2. **The tile proxy accepts an arbitrary upstream URL.** `ndviRoutes.ts:52` forwards `request.query.assetUrl` to TiTiler as the raster source, and `validateNdviTileQuery` (`ndviService.ts:94-108`) validates expression, cloud cover, and date only. The Express server does not fetch that URL itself — TiTiler does — so the SSRF surface sits on the raster worker's network position, which is exactly where a private COG bucket or internal endpoint would live.
3. **The caching contract in the spec is unimplemented.** Feature spec §3 requires `Cache-Control: public, max-age=604800` on tile responses. No `Cache-Control` header is set anywhere in `ndviRoutes.ts`.

## 2. Verified Baseline (FACT, 2026-11-07, read from `origin/master` `9a1e9bd5`)

| Element | Path / evidence |
|---|---|
| STAC service | `src/services/earthObservation/ndviService.ts` (183 lines) — query validation, scene normalisation, bounded search |
| Canonical expression | `ndviService.ts:24` — `CANONICAL_NDVI = '(B08-B04)/(B08+B04)'` |
| Search bound | `ndviService.ts:25` `DEFAULT_TIMEOUT_MS = 8_000`; `:27` `MAX_RESULTS = 20`; `:149` clamps to 1–10 s |
| Default provider | `ndviService.ts:148` — `stacSentinelProvider.fetchStacScenes(bbox, 90)` |
| Provenance | `ndviService.ts:117-127` — `evidenceTier: 1`, provider `Element84 Earth Search`, collection `sentinel-2-l2a`, attribution, `retrievedAt`, `sceneId`, `acquisitionDate` |
| Scene route | `src/server/routes/ndviRoutes.ts:71` — `GET /api/raster/stac/ndvi` |
| Tile route | `ndviRoutes.ts:84` — `GET /api/raster/stac/tiles/:z/:x/:y.png` |
| TiTiler configuration | `ndviRoutes.ts:31` — `options.titilerUrl ?? process.env.TITILER_URL`; no `.env.example` entry (`grep TITILER .env.example` returns nothing) |
| Unavailable contract | `ndviRoutes.ts:38-46` — `503` with `code: 'TITILER_UNAVAILABLE'`, `available: false` |
| Asset pass-through | `ndviRoutes.ts:52` — `if (request.query.assetUrl) target.searchParams.set('url', request.query.assetUrl)` |
| Tile validation scope | `ndviService.ts:94-108` — expression allowlist, cloud-cover range, optional date; **no `assetUrl` validation** |
| Caching | Absent — no `Cache-Control` in `ndviRoutes.ts` |
| Mount | `server.ts:6659` — `app.use(planningLimiter, requireAuth(), createNdviRouter())`; import `server.ts:352` |
| Test suite | `scripts/pbi054.ndvi.test.ts` — 5 top-level `test()` blocks plus one nested `test()` inside the first (validation, normalisation, filtering, timeout, unavailable tile) |
| Gate wiring | `package.json:15` — suite is inside `test:quality` |
| Competing implementation | `src/agent-core/tools/stacSentinelNdvi.ts` (224 lines) — registered as `stac_sentinel_ndvi` at `src/agent-core/tools/registry.ts:71,99`; estimated index at `:162-170`; presented as measured at `:193` and `:216` |
| Queue pointer debt | `15-NEXT-WORK-QUEUE.md` §1.B #12 cites `TITILER_URL` at `ndviRoutes.ts:94`; the actual read is `:31` |

## 3. What is NOT built (verified absence)

1. **A raster backend (AC-1).** No TiTiler host, container, deployment manifest, or configured URL. ADR-0028 D3 accepts the architecture; it does not provision it.
2. **Tile caching (AC-1).** No `Cache-Control` header and no cache layer, so the `<250ms` cached-tile criterion has nothing to measure.
3. **Client display (AC-2).** No MapLibre layer and no UI surface renders the scene date, constellation, or `Tier 1 Open Data` tag. The payload carries the data; nothing consumes it.
4. **Cloud-cover fallback (AC-3).** No client-side basemap fallback and no UI state for "scene too cloudy".
5. **Pixel-derived NDVI.** `ndviService` returns scene metadata and asset URLs only; it computes no index. The only code that emits a number is the agent tool's approximation.
6. **Canonical ownership.** Two NDVI paths exist with different truth models — one returns asset URLs, the other returns a derived number labelled as an observation.

## 4. Owner Decisions Required Before Any Code (this plan invents none)

1. **Canonical owner, and disposition of the estimated index.** Options: (a) `NdviStacService` is canonical; `stacSentinelNdvi` is re-pointed at it and returns asset URLs plus an explicit `indexComputed: false`, deleting `estimatedMeanNdvi`; (b) the agent tool keeps an index but labels it `provenance: 'modelled-estimate'` and never emits a Tier-1 evidence assertion for it; (c) a real pixel-sampling implementation replaces the estimate (requires the raster backend). Recommend (a) for this wave and (c) only when §4.2 exists: an unmeasured number in a Tier-1 evidence item is the exact failure the Zero-Mock Policy exists to prevent.
2. **TiTiler hosting.** Options: (a) a self-hosted container alongside the Express host — needs an owner provisioning decision and a deployment record; (b) a managed raster service; (c) no raster backend this wave, with AC-1 explicitly deferred and the route kept in its `503` state. Name the environment, the operator, and the rollback before implementation.
3. **`assetUrl` trust boundary.** Options: (a) delete the free-form parameter and always resolve the asset from a validated STAC scene server-side; (b) keep it but allowlist hosts to the STAC asset domains and reject everything else; (c) require a signed server-issued reference. Recommend (a): it removes the parameter that creates the SSRF surface rather than filtering it. Whichever is chosen must be recorded before the tile route is touched.
4. **Acceptance method for latency (AC-1).** Is `<250ms` cached / `<800ms` cold satisfied by a recorded benchmark against the provisioned host, or by a one-off probe? Name where the measurement artifact is stored. Without this, AC-1 is untestable and the plan stalls at Phase 3.
5. **Cloud-cover fallback semantics (AC-3).** "Exceeds acceptable thresholds" is undefined. Decide the threshold, whether the fallback is a basemap substitution or an explicit empty state with a reason, and whether the client or the server decides. Recommend an explicit state with a reason, consistent with the repo's no-fake-data rule.

## 5. Residual TDD Phases

**Phase 0 — Gates and baseline (no product code).** Record §4.1–§4.5 as QDR entries; register the raster host in `06` and any new data/licence implication in `08`. Done criterion: every §4 item answered or explicitly deferred with a ledger row.

**Phase 1 — Close the proxy surface (do this first, independent of hosting).** Red:
- `validateNdviTileQuery` rejects a caller-supplied `assetUrl` that is not a validated STAC asset for the resolved scene;
- the tile handler never forwards an unvalidated host;
- a request with no resolvable scene returns a structured `4xx`, not a proxied fetch.
Green: remove or allowlist the parameter per §4.3. This is security work and must not wait for §4.2.

**Phase 2 — Canonical NDVI truth model (after §4.1).** Red: the agent tool either returns `indexComputed: false` with asset URLs, or returns a value tagged `modelled-estimate` with no Tier-1 evidence item. Assert that no code path emits a `meanNdvi` that was not computed from pixels. Green: delete the sun-elevation/cloud-cover derivation at `stacSentinelNdvi.ts:162-170` and re-point the tool at the canonical service where it fits. Update `registry.ts` only if the tool's name or contract changes.

**Phase 3 — Backend configuration and caching (AC-1, after §4.2 and §4.4).** Red: tests for the configured/unconfigured transition, `Cache-Control: public, max-age=604800` on success, no-store on failure, and the structured `503` remaining intact when unconfigured. Green: env contract plus header emission; add `TITILER_URL=` (empty, no secret) to `.env.example`. No fabricated placeholder host.

**Phase 4 — Client surface and fallback (AC-2, AC-3, after §4.5).** Red: component tests over the 10 UI states from root `AGENTS.md` §9 §M — date, constellation, `Tier 1 Open Data` tag, loading, empty, cloudy-fallback, error, unavailable. Green: the MapLibre layer and rail/card, using `surface-50..900` tokens only (§7).

**Phase 5 — Verification gates.** `npx tsc --noEmit`; `npx eslint "src/" --quiet`; `npm run test:quality`; `npm run docs:links`; `npm run governance:gate -- --dir .`; `npm run security:gate -- --staged`. If the client renders a user-facing tile state, also run the UI token gate (`npm run ui:tokens`).

## 6. File Inventory (everything the residual scope touches)

| File | Change | Why |
|---|---|---|
| `scripts/pbi054.ndvi.test.ts` | extend, red first; flatten the nested `test()` | TDD entry point; already wired into `test:quality` |
| `src/server/routes/ndviRoutes.ts` | validate/remove `assetUrl`, add `Cache-Control` | §4.3, AC-1 |
| `src/services/earthObservation/ndviService.ts` | asset validation helper if §4.3(b) | §4.3 |
| `src/agent-core/tools/stacSentinelNdvi.ts` | remove derived index or label it | §4.1 |
| `src/agent-core/tools/registry.ts` | only if the tool contract changes | §4.1 |
| `.env.example` | add empty `TITILER_URL` | Phase 3 |
| `src/components/**` | new tile layer/card | AC-2, AC-3 |
| `src/types/earthObservation.ts` | fallback/state fields | §4.5 |
| `docs/planning/06-TECHNICAL-ENABLER-BACKLOG.md` | hosting row | §4.2 |

## 7. Acceptance Criteria → Verification Mapping

| AC (feature spec) | Evidence required | Current state |
|---|---|---|
| AC-1 — NDVI tiles render in MapLibre, < 250 ms cached / < 800 ms cold | Provisioned host + recorded benchmark + `Cache-Control` assertions | **NOT MET** — no host, no caching, no client layer |
| AC-2 — client shows date, constellation, `Tier 1 Open Data` | Component tests over the payload and the rendered tag | **NOT MET** — no consumer exists |
| AC-3 — graceful fallback when cloud cover exceeds threshold | Component test for the agreed fallback state | **NOT MET** — threshold undefined; no fallback |

## 8. Risks

- **Evidence integrity (highest).** An estimated NDVI presented as a measured index can reach a due-diligence reader as Tier-1 fact. Mitigation: §4.1 is a hard gate; Phase 2 removes or relabels the number before any client work.
- **SSRF through the raster worker.** An unvalidated `assetUrl` lets a caller point TiTiler at a host inside the deployment network. Mitigation: Phase 1 ships independently of hosting decisions.
- **Hosting drift.** A manually provisioned TiTiler that is not in a deployment record becomes an undocumented production dependency. Mitigation: §4.2 names the environment and the rollback.
- **Acceptance theatre.** Claiming AC-1 from a `503`-free response is not a latency proof.
- **Reference rot.** The queue row's `ndviRoutes.ts:94` pointer is already wrong; prefer route-name lookups over line numbers in prose.

## 9. Rollback

Phase 1 and Phase 2 are local code reversions; reverting restores the current `503` contract, which is safe. If a raster host is provisioned, the rollback is to unset `TITILER_URL` — the route already degrades to the structured unavailable response rather than failing requests.

## 10. Definition of Done

- One canonical NDVI truth model; no code path emits an unmeasured index as an observation.
- `assetUrl` is either removed or confined to validated STAC assets.
- Tile responses carry the caching contract; `.env.example` names the variable without a fake host.
- AC-2 and AC-3 are met by an actual client surface with explicit states.
- `tsc` 0, `eslint` 0, `test:quality` green, `docs:links` green, `governance:gate` green, `security:gate` green — outputs pasted in the completion note.
- Queue row and `05-PRODUCT-BACKLOG.md` updated only after implementation is verified.

## 11. Ledger Linkage (deferred to the authorized queue-reconciliation pass)

This plan changes no queue membership. When §4 is answered, add the decision IDs to [`docs/engineering/DECISION-RECORDS.md`](../engineering/DECISION-RECORDS.md), register the hosting row in `06`, append a `SPEC-UPDATE-###` entry if the feature spec's contract changes, and correct the `15-NEXT-WORK-QUEUE.md` §1.B #12 pointer from `ndviRoutes.ts:94` to the actual read at `:31`.
