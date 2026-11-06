<!--
FILE: docs/plans/2026-11-04-pbi-051-serverless-cadastral-vector-tiles.md
PURPOSE: Level A TDD implementation plan and record for PBI-051 (Serverless Cadastral
         Vector Tiles / PMTiles) under FEAT-SPAT-003 and ADR-0028 D1. Authorized for
         implementation Phases 1–4 on 2026-11-04 in isolated worktree feat/pbi051-pmtiles.
LAST-VERIFIED: 2026-11-05 (addendum: validated-archive prerequisite, QDR-134)
AUTHORITY: Owner authorized via "Implement with recommendations" (Proceed). ADR-0028
           and ADR-0029 accepted; PBI-051 intake recorded. Phases 1–4 implemented and
           gates passed (tsc, eslint, test:quality incl. pbi051 suite, docs:links,
           governance:gate). No commit, push, merge, deploy, or Azure/IAM change.
CHANGE NOTES:
  - 2026-11-05: Added §17. The owner confirmed the live ArcGIS layer does not satisfy
    the "CoCT Cadastre Ingestion" prerequisite; only a validated archive does
    (QDR-134). No archive exists and M1–M5 are unrun, so PBI-051 remains
    non-dispatchable. Planning only — no build, upload, code, IAM, or queue change.
  - 2026-11-05: Review remediation on `fix/pbi051-attribution-zoom-boundary`
    (based on PR #566 head `6959050a`): the PMTiles Source now passes the
    descriptor attribution to MapLibre and the zoom swap follows the descriptor
    maxzoom; T9b covers both. Local commit only — not pushed or merged.
  - 2026-11-04: Promoted from PLAN_DRAFT to AUTHORIZED/IMPLEMENTED (Phases 1–4).
    ADR-0028 and ADR-0029 accepted; PBI-051 intake recorded in the queue row.
    Gates: tsc --noEmit (0), eslint src/ (0), test:quality (181/181 incl. pbi051
    suite), docs:links PASS, governance:gate PASS.
  - 2026-11-04: Created as PLAN_DRAFT. Replaces the four-line task skeleton in
    docs/plans/migration/implementation-backlog.md §PBI-051 only if and when the
    owner accepts the governing ADRs and promotes PBI-051 to NOW READY.
-->

# Implementation Plan — `PBI-051`: Serverless Cadastral Vector Tiles (PMTiles)

> **Status: `AUTHORIZED — IMPLEMENTED (Phases 1–4)`.** ADR-0028 and ADR-0029 accepted
> (2026-11-04); PBI-051 intake recorded. Implemented in isolated worktree
> `feat/pbi051-pmtiles` from `origin/master` `32d948e2`. Gates passed. No commit,
> push, merge, deploy, or Azure/IAM change.
>
> Phase 5 (manual browser/performance acceptance M1–M5) and Phase 6 (runbook) remain
> pending operator verification and are not claimed.

---

## 1. Purpose & Business Problem

Live vector-tile generation for the City of Cape Town cadastre currently flows through Express and Firestore: `GET /api/tiles/:layerId/:z/:x/:y.pbf` (`server.ts:5315`) reads an `imported_geojson` document, builds an in-memory `geojson-vt` index, and returns MVT bytes. Every pan/zoom can trigger that path, and the client's cadastre layer points at it directly (`src/components/map/ActiveVectorLayer.tsx:290-295`).

`PBI-051` replaces the hot path for the static cadastral base layer with a pre-built `.pmtiles` archive read directly from Azure Blob Storage over HTTP Range requests (`206 Partial Content`), so map panning no longer depends on Express tile generation or datastore reads. The archive remains derived open data, not a new statutory source.

**Intended outcome:** the cadastral base renders from an immutable, versioned archive; the existing `/api/tiles` endpoint remains available as a fallback and for non-cadastral layers.

---

## 2. Document Control & Traceability

| Field | Value |
|---|---|
| **PBI ID** | `PBI-051` |
| **Title** | Serverless Cadastral Vector Tiles (PMTiles) |
| **Parent feature** | `FEAT-SPAT-003` (Spatial Infrastructure) |
| **Governing ADR** | [`ADR-0028`](../decisions/ADR-0028-cloud-native-geoint-and-raster-architecture.md) D1 |
| **Related ADR** | [`ADR-0029`](../decisions/ADR-0029-giscarta-and-external-tile-provider-contract.md) (external tile boundary — no GISCARTA dependency in this PBI) |
| **Priority / complexity** | `P0` / `M` — 5 SP per migration backlog |
| **Prerequisites (declared)** | "CoCT Cadastre Ingestion" (`docs/planning/05-PRODUCT-BACKLOG.md:648`) |
| **Prerequisites (verified)** | Live CoCT ArcGIS `Property/FeatureServer` layer 0 is queryable; 851,345 features counted 2026-11-04. No separate completed "cadastre ingestion" PBI was found. **Owner decision 2026-11-05: live access does not satisfy the prerequisite; a validated archive does (`QDR-134`). See §17.** |
| **Phase acceptance** | [`acceptance-criteria.md`](../plans/migration/acceptance-criteria.md) §2, AC-1.1–AC-1.3 |
| **Queue state** | Not dispatchable: `docs/planning/15-NEXT-WORK-QUEUE.md:160` says "Candidate for implementation intake approval". |

### 2.1 Known contradictions and intake gaps (report, do not silently resolve)

| # | Contradiction / gap | Evidence | Effect on this plan |
|---|---|---|---|
| C-1 | `implementation-backlog.md` labels PBI-051 `READY`; the authoritative queue does not. | `implementation-backlog.md:20` vs `15-NEXT-WORK-QUEUE.md:160` | The plan stays draft; no dispatch. |
| C-2 | Parent feature `FEAT-SPAT-003` has **no Level A specification file**; it appears only as a portfolio/backlog identifier and one cross-reference. | `docs/features/spatial-analysis/` contains only `FEAT-SPAT-001` and `FEAT-SPAT-002`; `rg -l 'FEAT-SPAT-003' docs/features` matches only `FEAT-SPAT-001-site-assembly-studio.md`, not a dedicated spec. | Feature-level acceptance is taken from `acceptance-criteria.md`; owner may require a spec before intake. |
| C-3 | The open-data catalog advertises `keyFields` `ERF_NUMBER`, `SUB_COUNC_NAME`, `ALLOTMENT_AREA`; those fields do **not** exist on the live layer. | `src/services/openDataCatalogService.ts:67` vs live layer field list (verified 2026-11-04: `OBJECTID`, `SG26_CODE`, `SL_LAND_PRCL_KEY`, `ADR_NO`, `ADR_NO_SFX`, `STR_NAME`, `LU_STR_NAME_TYPE`, `OFC_SBRB_NAME`, `ALT_NAME`, `WARD_NAME`, `LU_LGL_STS_DSCR`, `PRTY_NMBR`, `ZONING`, `SUB_CNCL_NMBR`, `Shape__Area`, `Shape__Length`). | Archive contract uses the verified fields only. The catalog drift is a separate defect; fixing it is out of scope. |
| C-4 | AC-1.3 refers to PostgreSQL load, but the current tile route does not query PostgreSQL at all. | `server.ts:5315` uses Firestore `imported_geojson` + in-memory `tileCache`; no Drizzle/PostGIS call in the route. | Measure the real baseline: zero `/api/tiles/*` requests and zero `imported_geojson` reads during pan, not a fictional PostGIS metric. |
| C-5 | AC-1.2's `< 50ms` average is not qualified by region or cache state; the Azure account is East US (`AGENTS.md` §12), while users are in Cape Town. | `AGENTS.md` §12; AC-1.2 in `acceptance-criteria.md` | Measure and report honestly (§11); a cross-region RTT may make the literal target unattainable without a CDN. Do not mark it met without numbers. |
| C-6 | PBI-051's migration skeleton assumes `tippecanoe` / `pmtiles` CLI, but neither binary is installed on this host. An analogous raster-tool probe already exists (`scripts/solar-bake.ts:203-214`), and its PMTiles conversion is itself a documented TODO (`scripts/solar-bake.ts:226-242`). | `command -v tippecanoe` and `command -v pmtiles` → not found (2026-11-04); `scripts/solar-bake.ts:226-242` | Build tooling is an operator prerequisite; the plan reuses the probe pattern but does not add binaries to CI or `package.json`. |

---

## 3. Current-State Evidence (verified 2026-11-04)

| Fact | Evidence |
|---|---|
| `pmtiles` is already a runtime dependency (`^4.5.0`). | `package.json:126` |
| The `pmtiles://` MapLibre protocol is **already registered globally**; no new protocol wiring is needed. | `src/utils/maplibreConfig.ts:69-70` (`new Protocol()` + `addProtocol('pmtiles', …)`) |
| No PMTiles source is currently used; `rg 'pmtiles://' src` matches comments only. | Repository search, 2026-11-04 |
| The cadastre layer streams MVT from `/api/tiles/...` today. | `src/components/map/ActiveVectorLayer.tsx:290-295` |
| The current tile route is Firestore-backed and in-memory cached, not PostGIS-backed. | `server.ts:5315` (route), `server.ts:795` (LRU cache) |
| CoCT cadastre source is ArcGIS `Property/FeatureServer`, layer `0`. | `src/services/openDataCatalogService.ts:53-68` |
| Live feature count is **851,345**; `maxRecordCount` is 2,000; pagination is supported. | ArcGIS `returnCountOnly=true` and layer metadata queries, 2026-11-04 |
| Azure offload uses a **private** `app-uploads` container; SAS minting is confined to `users/{uid}/`. | `AGENTS.md` §12; `server.ts:6212` (`assertUserBlobPath`), `server.ts:6230` (SAS route) |
| `ADR-0028` and `ADR-0029` are Proposed, not binding. | `ADR-0028:12`, `ADR-0029:12` |
| An existing PMTiles conversion path for solar rasters is a documented TODO, not a working pipeline; its binary probe is reusable as a pattern. | `scripts/solar-bake.ts:203-214` (probe), `:226-242` (TODO) |

---

## 4. Scope & Non-Goals

### 4.1 In scope (only after both gates close)

1. A repeatable build pipeline that fetches the CoCT Land Parcels layer, validates every geometry, and produces a single `.pmtiles` archive plus a provenance manifest.
2. Upload of the versioned archive to an Azure Blob location with a documented access model.
3. A read-only serving contract that gives the browser the archive URL and metadata (including a kill switch).
4. Client wiring that renders the cadastral base from the archive, with automatic fallback to the existing `/api/tiles` path.
5. Unit/contract tests for all repo-owned logic, plus a documented manual browser/performance verification.

### 4.2 Explicit non-goals

- No Martin (Rust) dynamic tile server — that is `ADR-0028` D2, not D1.
- No TiTiler/STAC, no CesiumJS, no GISCARTA integration.
- No PostGIS schema or Drizzle migration.
- No change to `coctFY2025()`, DMS 2015 zoning logic, or any valuation calculation.
- No deletion or replacement of `/api/tiles`; it stays as fallback.
- No owner-name, deed, or personal data ingestion. Only the explicit property-attribute allowlist in §7.2.
- No queue/backlog edits by the implementing agent; promotion is an owner action.

---

## 5. Target Architecture

```mermaid
flowchart LR
  A[CoCT ArcGIS FeatureServer layer 0] --> B[build-coct-pmtiles.ts]
  B --> C[Validated GeoJSON sequence]
  C --> D[tippecanoe]
  D --> E[Versioned PMTiles archive]
  E --> F[Azure Blob tiles prefix]
  F --> G[MapLibre PMTiles protocol]
  G --> H[Cadastre source and layers]
  B --> I[Provenance manifest]
  I --> F
```

### 5.1 Data flow

1. `scripts/tiles/build-coct-pmtiles.ts` pages the ArcGIS query with `resultOffset` / `resultRecordCount=2000`, `outSR=4326`, `f=geojson`, and an explicit `outFields` allowlist.
2. Every feature is validated before it reaches the packer: geometry present and polygonal, coordinates in `[lng, lat]` order, longitude `[-180, 180]`, latitude `[-90, 90]`, not Null Island, and within a generous Western Cape envelope.
3. Valid features are streamed as newline-delimited GeoJSON to a temporary file; invalid features **fail the build** with a receipt (count + first N object IDs), because silently dropping a parcel is a provenance defect.
4. `tippecanoe` packs the sequence into a `.pmtiles` archive with a fixed source-layer name (`properties`) and **without feature dropping**.
5. The build computes SHA-256, byte size, feature count, zoom range, and a manifest containing source URL, retrieval timestamp, copyright text, licence basis, and tool version.
6. The archive + manifest are uploaded to Azure under an immutable versioned name. The client requests a descriptor, then mounts a `pmtiles://` vector source.

### 5.2 Why this shape

- `pmtiles` and the MapLibre protocol already exist in the bundle; the only new client work is one hook and one source branch.
- The source-layer name `properties` matches the existing cadastre mapping, so no style rewrite is required.
- The archive is immutable and versioned; rollback is a descriptor change, not a data migration.

---

## 6. Decisions Requiring Owner Approval (blocking)

These are architecture/infrastructure decisions. The implementing agent must not choose them unilaterally.

| ID | Decision | Options | Recommendation |
|---|---|---|---|
| **D-051.1** | Archive delivery model | **A)** Dedicated Azure container with anonymous **blob-level read** for the `tiles/` prefix only, no listing, no write. **B)** Keep the private container and mint a short-lived read SAS per client session. | **A.** PMTiles Range requests from MapLibre cannot attach Firebase auth headers; a public read-only container of already-public municipal data avoids SAS expiry and source re-mounting. B is viable but forces URL rotation and cache churn. Owner must approve the container/IAM change. |
| **D-051.2** | Build tool | **A)** `tippecanoe` ≥ 2.0 with native `.pmtiles` output. **B)** `tippecanoe` → `.mbtiles` → `pmtiles convert`. | **A**, with a preflight version check. Neither binary is installed; installation is an operator action, not a repo dependency. Version support for native PMTiles output is an **ASSUMPTION** to confirm in Phase 0. |
| **D-051.3** | Feature completeness | **A)** `--no-feature-limit --no-tile-size-limit` (no drops). **B)** `--drop-densest-as-needed` (smaller archive, missing parcels). | **A.** Dropping parcels contradicts "100% parcel coverage" and statutory accuracy. If archive size is unacceptable, escalate a zoom/size trade-off decision instead of dropping. |
| **D-051.4** | Zoom policy | Initial `-Z8 -z15`, client overzoom to 17 vs `-z14` for smaller tiles. | Start at `-Z8 -z15`; measure dense-CBD tile sizes and archive bytes in Phase 5. `-z14` is the fallback if the archive exceeds the agreed budget. |
| **D-051.5** | Descriptor endpoint auth | **A)** Public read-only metadata route with a rate limiter (URL is public data). **B)** `requireAuth()` metadata route. | **A** under D-051.1-A; **B** is mandatory under D-051.1-B. The route must never disclose secrets or a connection string. |
| **D-051.6** | Kill switch | Server env `PMTILES_CADASTRE_ENABLED` default `false` until verification; route returns `404` when off so the client falls back. | Adopt. No client rebuild needed to roll back. |

If any blocking decision is unresolved at Phase 0, implementation stops before code.

---

## 7. Domain Contracts

### 7.1 New types (`src/types/pmtiles.ts`)

```typescript
export interface CadastrePmtilesDescriptor {
  schemaVersion: '1.0.0';
  layerId: 'coct-cadastre';
  archiveUrl: string;          // https only, no credentials in the URL
  attribution: string;
  minzoom: number;
  maxzoom: number;
  featureCount: number;
  sha256: string;              // 64 lowercase hex chars
  sourceRetrievedAt: string;   // ISO 8601
}

export interface CadastreArchiveManifest {
  schemaVersion: '1.0.0';
  layerId: 'coct-cadastre';
  archive: string;             // file name only
  sha256: string;
  bytes: number;
  featureCount: number;
  counts: { fetched: number; valid: number; rejected: number };
  source: {
    name: string;
    url: string;
    layerId: 0;
    retrievedAt: string;
    copyrightText: string;
    licenceBasis: 'CoCT Open Data Policy 27781 + SDI Act';
  };
  attribution: string;
  minzoom: number;
  maxzoom: number;
  tileType: 'mvt';
  crs: 'EPSG:4326';
  build: { tool: 'tippecanoe'; version: string };
}
```

Validation rules: `counts.rejected === 0`; `featureCount === counts.valid`; `sha256` matches the archive bytes; `crs === 'EPSG:4326'`; `minzoom < maxzoom`; `archiveUrl` is `https:`.

### 7.2 Source attribute allowlist (verified against the live layer)

`OBJECTID`, `SG26_CODE`, `SL_LAND_PRCL_KEY`, `ADR_NO`, `ADR_NO_SFX`, `STR_NAME`, `LU_STR_NAME_TYPE`, `OFC_SBRB_NAME`, `ALT_NAME`, `WARD_NAME`, `LU_LGL_STS_DSCR`, `PRTY_NMBR`, `ZONING`, `SUB_CNCL_NMBR`.

Never use `outFields=*`: a future publisher field could add personal data without review. The source layer name in the archive is `properties`.

### 7.3 Serving contract

- `GET /api/tiles/pmtiles/cadastre` → `200` descriptor, `404` when the kill switch is off or the manifest is absent, `503` with a structured error when the archive is not configured.
- No tenant data, no user identifiers, no secrets in the response.
- Rate limited; `Cache-Control: public, max-age=300`.
- If D-051.1-B is chosen: `requireAuth()` plus a SAS confined to the single allowlisted blob path — never a user-supplied path, never a container-wide token.

### 7.4 Client contract

- New hook `useCadastralPmtilesSource()` fetches the descriptor once per session, validates it, and returns `null` on any failure.
- `ActiveVectorLayer` uses `<Source type="vector" url={`pmtiles://${descriptor.archiveUrl}`} …>` only when the descriptor is valid and the layer is cadastral; otherwise it keeps the existing `tiles={[…/api/tiles/…]}` branch.
- The `pmtiles` protocol is already registered globally; do not register it twice.
- Attribution comes from the descriptor and is rendered on the source; the global `Protocol` is constructed without `metadata: true`, so do not rely on automatic attribution.

---

## 8. TDD Phases

Every phase is red → green → refactor. Tests are authored before implementation and must fail for the right reason before they pass.

### Phase 0 — Preflight and authorization (no product code)

- [ ] Dated owner acceptance of `ADR-0028` and `ADR-0029`.
- [ ] Owner promotion of `PBI-051` in the queue (or written scoped authorization naming this plan).
- [ ] Owner confirms the "CoCT Cadastre Ingestion" prerequisite is satisfied by the live ArcGIS source, or schedules the missing work.
- [ ] Owner selects D-051.1, D-051.2, D-051.4, D-051.5.
- [ ] Operator installs `tippecanoe` and records `tippecanoe --version`.
- [ ] Azure account CORS allows `GET`/`HEAD` with the `Range` request header from the production origins and local dev ports.
- [ ] A branch/worktree is created from the freshly fetched upstream trunk; no work on trunk.

**Stop condition:** any unchecked item above blocks Phase 1.

### Phase 1 — Pure contracts and validators (tests first)

**Files**
- `src/types/pmtiles.ts`
- `src/services/tiles/pmtilesDescriptor.ts` (pure build/validate helpers)
- `scripts/tiles/coctCadastreSource.ts` (pure pagination planner, feature validator, GeoJSON-sequence serializer)
- `scripts/pbi051.pmtiles.test.ts`

**Red tests (must fail first)**
- T1: pagination planner for 851,345 features at 2,000/page yields 426 offsets, terminates on a short page, and never loops.
- T2: valid ArcGIS polygon feature becomes a deterministic GeoJSON sequence line with the allowlisted properties only.
- T3: Null Island (`[0,0]`), swapped coordinates, out-of-range longitude/latitude, non-polygon geometry, and missing `OBJECTID`/`SG26_CODE` are rejected with structured reasons.
- T4: manifest validator rejects `counts.rejected > 0`, a feature-count mismatch, a bad SHA-256, a non-4326 CRS, and a non-`https` archive URL.
- T5: descriptor builder accepts only `coct-cadastre`; rejects path traversal, absolute URLs, unknown layer IDs, and archive names outside the allowlist.

**Green gate**
```bash
npx tsx --test scripts/pbi051.pmtiles.test.ts
npx tsc --noEmit
npx eslint "src/" --quiet
```

### Phase 2 — Build pipeline

**Files**
- `scripts/tiles/build-coct-pmtiles.ts` (CLI orchestrator)
- Extend `scripts/tiles/coctCadastreSource.ts` with the network fetch (injectable `fetch` for tests)

**Behaviour**
- Preflight: require `tippecanoe --version`, verify `≥ 2.0`, and abort with an actionable message otherwise.
- Fetch with `orderByFields=OBJECTID ASC`, `resultOffset`, `resultRecordCount=2000`, explicit `outFields`, `returnGeometry=true`, `outSR=4326`, `f=geojson`.
- Respect a timeout and a bounded retry count; never hot-loop on 429/5xx.
- Stream to a temp `.geojsonseq`; write the manifest; invoke tippecanoe; verify the produced archive by opening it with `PMTiles` + `FileSource` and asserting header/tile type/zoom range.
- Exit non-zero on any rejected feature or verification failure.

**Draft command (implementation may adjust only with measured justification)**
```bash
tippecanoe \
  -o out/coct-cadastre-v2026-11-04.pmtiles \
  --force \
  -l properties \
  -Z8 -z15 \
  --no-feature-limit --no-tile-size-limit \
  --attribution "City of Cape Town — Corporate GIS Cadastre" \
  input.geojsonseq
```

**Manual verification**
- Run the build against the live source; record exact feature count, archive bytes, SHA-256, and duration in the plan's evidence folder.
- Expected count is 851,345 as of 2026-11-04; a materially different count is data drift and must be recorded, not hidden.

### Phase 3 — Serving endpoint

**Files**
- `server.ts` (route + env gate)
- `src/services/tiles/pmtilesDescriptor.ts`

**Red tests**
- T6: route returns `404` when `PMTILES_CADASTRE_ENABLED` is not `true`.
- T7: route returns the documented descriptor shape when enabled; no connection string, SAS token, or tenant identifier appears in the response.
- T8: under D-051.1-B, the SAS path is the single allowlisted blob and `assertUserBlobPath` is not widened; a user-supplied path is impossible by construction.

**Security**
- Add the env var to `.env.example` with a comment; default is disabled.
- No token logging. Structured error contract `{ code, message }`; no internal governance markers in user-visible text.

### Phase 4 — Client wiring

**Files**
- `src/hooks/useCadastralPmtilesSource.ts`
- `src/components/map/ActiveVectorLayer.tsx` (cadastral branch only)

**Behaviour**
- Fetch the descriptor once; cache the result at module scope; return `null` on failure.
- When valid, mount the `pmtiles://` source with descriptor attribution and zoom bounds; keep the `properties` source-layer mapping.
- On any tile error, fall back to the existing `/api/tiles` branch without a retry storm. Surface a non-blocking status only if the map would otherwise be empty.
- Do not touch `MapPage.tsx` unless the descriptor cannot be resolved inside `ActiveVectorLayer`.

**Tests**
- T9: pure URL helper returns `pmtiles://https://…` only for a valid descriptor and `null` for disabled/invalid input.
- T10: the component's source-selection helper chooses PMTiles when available and tiles otherwise (extract the choice into a pure function so it is testable without a DOM).

### Phase 5 — Verification, performance, and acceptance evidence

**Manual gates**
- M1: archive completeness — manifest feature count equals the source count; `counts.rejected === 0`.
- M2: browser render — cadastral boundaries visible at z8–z17; pan/zoom for 60 seconds; no console errors; no `/api/tiles/*` requests and no `imported_geojson` reads during that window (server log evidence).
- M3: performance — record p50/p95 for archive Range requests from the browser and from the API host region; record cache state. Report the literal AC-1.2 comparison and any cross-region limitation honestly.
- M4: rollback — set `PMTILES_CADASTRE_ENABLED=false`, restart, confirm the client falls back to `/api/tiles` and the map still renders.
- M5: licence/provenance — attribution visible; manifest records source URL, retrieval timestamp, copyright text, and licence basis.

No AC is marked met without the corresponding recorded output.

### Phase 6 — Documentation and rollout

- Update `server.ts` and new-file `FILE:` headers.
- Add a short runbook: how to rebuild, verify, upload, enable, disable, and roll back.
- Record the archive version and checksum in the runbook, not in a mutable table that will drift.
- Update the acceptance evidence file with real command output.
- Do not edit the queue/backlog; report the promotion request to the owner.

---

## 9. Test Matrix

| ID | Type | Target | Runs in CI? |
|---|---|---|---|
| T1 | Unit | Pagination planner | Yes — `test:quality` |
| T2 | Unit | Feature → GeoJSON sequence serialization | Yes |
| T3 | Unit | Geometry/attribute rejection rules | Yes |
| T4 | Unit | Manifest validation (counts, hash, CRS, URL) | Yes |
| T5 | Unit | Descriptor allowlist and traversal rejection | Yes |
| T6 | Contract | Disabled route → 404 | Yes |
| T7 | Contract | Descriptor shape and secret leakage | Yes |
| T8 | Security | SAS path confinement (only if D-051.1-B) | Yes |
| T9 | Unit | Client URL helper | Yes |
| T10 | Unit | Client source-selection helper | Yes |
| M1–M5 | Manual | Build, browser, performance, rollback, provenance | No — evidence recorded |

Wire `scripts/pbi051.pmtiles.test.ts` into the explicit `test:quality` script list in `package.json`. Do not rely on test discovery.

**Fixture policy:** unit tests use small in-memory fixtures and an injectable `fetch`; no test downloads 851k features or requires `tippecanoe`. The real archive is validated by the build script and the manual gates. A "skipped" test is not a pass.

---

## 10. Security, Privacy, Licensing & Provenance

- **Licence basis:** CoCT Open Data Policy 27781 and the Spatial Data Infrastructure Act, per [`RES-028`](../research/RES-028-cadastral-municipal-reuse-rights.md). Commercial reuse is permitted with attribution; the archive must carry the attribution string and the manifest must record the basis.
- **Attribution:** "City of Cape Town — Corporate GIS Cadastre" plus the source copyright text in the manifest.
- **PII:** the selected fields contain property attributes only; no owner names, identity numbers, contact details, or deed personal data. Explicit `outFields` prevents accidental future PII inclusion.
- **Secrets:** `AZURE_STORAGE_CONNECTION_STRING` stays server-side; never in the client bundle, the archive, the manifest, logs, or this document.
- **SAS:** if used, single-blob, read-only, short-lived, never logged, never returned to an unauthenticated caller under D-051.1-B.
- **Errors:** structured `{ code, message }`; no stack traces, connection strings, or internal governance markers in client-facing text.
- **POPIA:** the archive is public municipal data; do not add user-derived overlays to it.

---

## 11. Acceptance Measurement (honest interpretation)

| AC | How it will be measured | Risk |
|---|---|---|
| **AC-1.1** 850k+ parcels | Build manifest reports `featureCount` and `counts.rejected`; verify against the live source count on the build date. The live layer has **no `ERF_NUMBER` field**; `SG26_CODE` + `PRTY_NMBR` are the parcel identifiers, and `ZONING` is present. | Source drift; record the date and count, and do not claim a field that does not exist. |
| **AC-1.2** `< 50ms` average | Record p50/p95 Range-request timing from the browser and from the API host region; state cache state and network path. | Cross-region RTT may exceed the literal target. Do not claim success without numbers; a CDN/Front Door decision may be required. |
| **AC-1.3** zero database load | During a 60-second pan session, assert zero `/api/tiles/*` requests and zero `imported_geojson` reads. | The current route is Firestore-backed, not PostGIS; measure the real path. |

---

## 12. Rollout & Rollback

1. Build and verify the archive with the kill switch **off**.
2. Upload the immutable archive and manifest.
3. Enable the descriptor for internal verification.
4. Enable by default only after M1–M5 pass.
5. **Rollback:** set `PMTILES_CADASTRE_ENABLED=false` and restart; the client falls back to `/api/tiles`. The archive can remain in place, versioned; no data is deleted and no schema is migrated.
6. Never delete the previous archive version during the first rollout cycle.

---

## 13. Files Expected (implementation phase, not this draft)

**New**
- `src/types/pmtiles.ts`
- `src/services/tiles/pmtilesDescriptor.ts`
- `src/hooks/useCadastralPmtilesSource.ts`
- `scripts/tiles/coctCadastreSource.ts`
- `scripts/tiles/build-coct-pmtiles.ts`
- `scripts/pbi051.pmtiles.test.ts`

**Modified**
- `server.ts` (descriptor route + env gate)
- `src/components/map/ActiveVectorLayer.tsx` (cadastral source branch)
- `package.json` (`test:quality` wiring)
- `.env.example` (`PMTILES_CADASTRE_ENABLED=false`)
- `docs/` runbook/evidence entry

**Not modified:** `src/pages/app/MapPage.tsx` (unless the hook cannot be resolved inside `ActiveVectorLayer`), Drizzle/PostGIS schema, valuation or zoning logic.

---

## 14. Open Questions for the Owner

1. Does the live CoCT ArcGIS layer satisfy the declared "CoCT Cadastre Ingestion" prerequisite, or is a separate ingestion deliverable required first?
2. Which delivery model: public read-only `tiles/` container (recommended) or private container + SAS?
3. Is a new `FEAT-SPAT-003` Level A specification required before intake, or is this plan plus `ADR-0028` D1 sufficient?
4. What is the acceptable archive-size / tile-size budget, and what is the fallback zoom if `-z15` is too large?
5. Is a CDN/Front Door acceptable if cross-region Range latency prevents the literal `< 50ms` target?
6. Who owns the `tippecanoe` installation and the recurring rebuild when CoCT publishes a bi-weekly update?

---

## 15. Explicit Non-Authorization

This draft records **no** implementation, **no** test execution, **no** archive build, **no** upload, **no** queue promotion, **no** ADR acceptance, **no** commit, **no** push, **no** merge, and **no** deployment. The `READY` label in `implementation-backlog.md` at `:20` does not override the queue. Any implementation requires the Phase 0 gates above.

## 16. Verification Log (plan stage)

| Check | Result |
|---|---|
| New file is not gitignored | Pass — `.gitignore:96` negation `!docs/**/*.md` applies |
| Link targets resolve | Run `node scripts/qa/verify-doc-links.mjs` after writing |
| Product code changed | None |
| Queue/backlog/planning files edited | None |
| ADR status checked | `ADR-0028:12`, `ADR-0029:12` — both Proposed |
| Live source reachable and counted | 851,345 features, 2026-11-04 |
| `pmtiles` protocol already registered | `src/utils/maplibreConfig.ts:69-70` |
| Build tool present | No — operator prerequisite |

---

_End of `PLAN_DRAFT`. Do not implement from this document until the owner records dated acceptance of `ADR-0028`/`ADR-0029` and authorizes PBI-051 intake._

---

## 17. Addendum 2026-11-05 — validated-archive prerequisite (`QDR-134`)

The owner confirmed that a queryable live ArcGIS layer does **not** satisfy the declared "CoCT Cadastre Ingestion" prerequisite. The prerequisite is satisfied only by a **validated archive**, evidenced as follows:

| # | Evidence required | Current state |
|---|---|---|
| V-1 | A reproducible build from the pinned source URL with a recorded `tippecanoe --version` and the exact command line. | Not run — neither binary is installed on this host. |
| V-2 | Complete feature coverage: `counts.rejected === 0`, `featureCount` equal to the live source count on the build date, and the date/count pair recorded. | Not run — no archive exists. |
| V-3 | Source rights documented: `RES-028` basis, attribution string, and the manifest licence field. | Documented in §10; not yet attached to a produced artifact. |
| V-4 | Provenance manifest: source URL, retrieval timestamp, copyright text, licence basis, SHA-256, byte size, feature count, zoom range, and tool version. | Contract defined (§7.1); no produced manifest. |
| V-5 | M1–M5 acceptance evidenced with recorded output (completeness, browser render, performance numbers, rollback, attribution). | M1–M5 all unrun. |
| V-6 | Archive and manifest stored at an immutable, versioned location, with the descriptor able to read them. | Not uploaded; no Azure/IAM change authorised. |

**Effect:** the prerequisite remains **unmet**; PBI-051 stays non-dispatchable. The Phases 1–4 code is retained, but no capability claim is made. Satisfying V-1..V-6 is a separate scoped task and does not itself promote the queue row — promotion remains an owner action.
