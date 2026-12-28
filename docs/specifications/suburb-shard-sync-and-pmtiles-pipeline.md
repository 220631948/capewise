<!--
FILE: docs/specifications/suburb-shard-sync-and-pmtiles-pipeline.md
PURPOSE: Server-side suburb cadastre shard packaging, serving, and Mode A gated PMTiles bulk ingestion specification.
LAST-VERIFIED: 2026-12-28
CHANGE NOTES:
  - 2026-12-28: Initial specification for versioned suburb shard sync, client IndexedDB budget/eviction, and fail-closed COCT_COMMERCIAL_CLEARANCE_APPROVED + HEL-48 Mode A gates.
-->

# Suburb Shard Sync & Mode A Gated PMTiles Bulk Ingestion Specification

**Status:** PROPOSED SPECIFICATION (Mode A — Research & Specification Only)
**Compliance Gates:** `COCT_COMMERCIAL_CLEARANCE_APPROVED=false` and `HEL48_PMTILES_BULK_INGESTION_APPROVED=false`

---

## 1. Purpose and Scope

This specification defines the architecture for partitioning Cape Town metropolitan cadastre parcels (~700,000 parcels) into versioned per-suburb shards for offline client search and comparable discovery, backed by the PMTiles cadastre pipeline (`src/server/routes/cadastreTilesHealthRoute.ts`, `src/services/tiles/pmtilesDescriptor.ts`) and City of Cape Town (CoCT) municipal cadastre extracts.

### Guardrails
1. **No static client bundling:** Never bundle metro-wide parcel datasets into static Vite JavaScript chunks.
2. **Zero synthetic production fixtures:** `CORE_CAPE_TOWN_SEED_FIXTURES` in `src/services/offlineCadastreService.ts` is strictly disabled in production startup and search.
3. **Dual fail-closed compliance gates:** All bulk shard manifest, payload, and ingestion endpoints fail closed with HTTP `403` until BOTH:
   - Written CoCT IKM, DM, and Webmaster commercial redistribution clearance is recorded (`COCT_COMMERCIAL_CLEARANCE_APPROVED=true` in both compile-time config and runtime env), AND
   - Explicit `HEL-48` owner sign-off moves the PMTiles bulk ingestion pipeline out of Mode A (`HEL48_PMTILES_BULK_INGESTION_APPROVED=true`).
4. **Attribution & cache policy preservation:** Every manifest entry, shard payload, and cached parcel retains the attribution and cache policies from [`docs/data/gods-eye-view-provider-registry.md`](../data/gods-eye-view-provider-registry.md):
   - Attribution: `City of Cape Town Open Data Portal — Land Parcels & Zoning Cadastre (indicative display; not an official determination)`
   - Cache policy: `15m server cache, client session; monthly statutory refresh cadence`

---

## 2. Versioned Suburb Shard Manifest Contract

Defined in `src/types/cadastreShards.ts` and aligned with `OfflineShardMetadata` in `src/services/offlineCadastreService.ts`:

```json
{
  "schemaVersion": "1.0.0",
  "generatedAt": "2026-12-28T00:00:00Z",
  "sourceProvider": "City of Cape Town",
  "sourceLicense": "City Open Data Policy 27781 + current portal terms; commercial redistribution requires written clearance",
  "attribution": "City of Cape Town Open Data Portal — Land Parcels & Zoning Cadastre (indicative display; not an official determination)",
  "cachePolicy": "15m server cache, client session; monthly statutory refresh cadence",
  "commercialClearanceApproved": true,
  "hel48GateMode": "mode_b_approved",
  "shards": [
    {
      "shardKey": "suburb:green-point",
      "suburb": "Green Point",
      "version": 1,
      "recordCount": 2418,
      "updatedAt": "2026-12-01T00:00:00Z",
      "sourceLicense": "City Open Data Policy 27781 + current portal terms; commercial redistribution requires written clearance",
      "checksum": "a1b2c3...64-char-lowercase-hex-sha256",
      "payloadUrl": "/api/cadastre/shards/suburb:green-point",
      "estimatedBytes": 1450800
    }
  ]
}
```

### Contract Invariants
- `shardKey` MUST match `^suburb:[a-z0-9]+(?:-[a-z0-9]+)*$` (no traversal, spaces, or query strings).
- `version` MUST be a positive integer (`>= 1`) incremented on every monthly statutory refresh.
- `checksum` MUST be a non-zero 64-character lowercase hex SHA-256 digest of the canonical shard payload.
- `recordCount` MUST match `payload.records.length`.
- All parcel centroids and polygon/MultiPolygon vertices MUST be valid EPSG:4326 `[longitude, latitude]` coordinates inside Cape Town BBox (`[18.2, 19.1]` lon, `[-34.4, -33.5]` lat) with Null-Island (`|coord| < 0.0001`) rejection.

---

## 3. Server-Side Packaging & Serving Pipeline (Mode A Specification)

When both compliance gates are cleared in a future Mode B rollout:

1. **Extract & Normalize (Offline Build Job):**
   - Pull monthly CoCT Land Parcels & Zoning Cadastre extract from approved municipal export.
   - Reproject / verify EPSG:4326 `[lng, lat]` coordinates, reject Null-Island and out-of-bounds geometries, and drop zero-area/corrupt rings.
   - Partition parcels deterministically by normalized suburb slug (`suburb:<slug>`).
   - Emit compact per-suburb JSON shard files (`SuburbShardPayload`) alongside the PMTiles vector tile archive checked by `GET /api/tiles/cadastre/health` (`src/server/routes/cadastreTilesHealthRoute.ts`).
   - Compute SHA-256 `checksum`, `recordCount`, `estimatedBytes`, and publish the versioned `SuburbShardManifest` to read-only blob storage.
2. **Gated HTTP Endpoints (`src/server/routes/cadastreShardRoutes.ts`):**
   - `GET /api/cadastre/shards/manifest` — Returns `403 COMMERCIAL_CLEARANCE_REQUIRED` or `403 HEL48_MODE_A_GATE_ACTIVE` when gates are closed; returns `200 SuburbShardManifest` with `Cache-Control: public, max-age=900` when cleared.
   - `GET /api/cadastre/shards/:shardKey` — Validates `shardKey`, enforces fail-closed gates (`403`), and serves `SuburbShardPayload` with `ETag: "<checksum>"` and `Cache-Control: public, max-age=900`.
   - `POST /api/cadastre/shards/ingest` — Authenticated admin trigger; fails closed with `403` while `COCT_COMMERCIAL_CLEARANCE_APPROVED=false` or `HEL-48` remains in Mode A.
3. **Pre-Clearance Fallback Behavior:**
   - While `COCT_COMMERCIAL_CLEARANCE_APPROVED=false`, all bulk shard routes return `403` with `fallbackEndpoint: "/api/cct-cadastre"`.
   - The client hydrates zero synthetic records and relies on live `/api/cct-cadastre` lookups with truthful provenance.

---

## 4. Client Sync, Storage Budgets & Provenance

1. **Worker-Backed Sync (`src/workers/cadastreHydrationWorker.ts`):**
   - `SYNC_SHARD` fetches the shard payload with an `AbortController`, verifies `shardKey`, `expectedVersion`, and `expectedChecksum`, validates every parcel's EPSG:4326 centroid and polygon vertices, emits `HYDRATION_PROGRESS` events, and returns validated records via `HYDRATION_COMPLETE`.
   - `ABORT_SYNC` cancels in-flight fetches or mid-validation loops and emits `SYNC_ABORTED`.
2. **Delta Checks, Storage Budgets & Deterministic Eviction (`src/services/offlineCadastreService.ts`):**
   - `checkShardDelta()` skips downloads when local `version` and `checksum` already match the manifest, and performs atomic stale-record eviction before writing refreshed shards.
   - `enforceStorageBudget()` enforces `maxShards`, `maxRecords`, and `maxEstimatedBytes` by deterministically evicting least-recently-used shards (`lastAccessedAt ?? hydratedAt` ascending, tie-broken by `shardKey` ascending) across both IndexedDB (`DB_VERSION = 1`) and in-memory fallback modes.
3. **Truthful Provenance (`src/hooks/useErfSearch.ts`, `src/components/search/OmniSearchPalette.tsx`, `src/hooks/useCadastreComparables.ts`):**
   - Offline shard hits are labeled `status: 'offline_cached'` and `DataConfidenceTier.ESTIMATED` with an explicit cached sync date (`Cached · YYYY-MM-DD` or `Cached (Stale)` after 30 days) — never `statutory_verified` or `DataConfidenceTier.VERIFIED`.
