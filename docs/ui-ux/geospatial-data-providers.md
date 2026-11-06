<!--
FILE: docs/ui-ux/geospatial-data-providers.md
PURPOSE: UI/UX design document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise Geospatial Data Providers — Phase 0 Gap Analysis (2026-09-04)

Evidence-first reconciliation of the OPEN DATA + EARTH ENGINE mission against
repository reality. Live probe ran 2026-09-04 against all 15 unique catalog
service roots. Tree state at analysis time: `76a6e7e` + uncommitted
`ActiveVectorLayer.tsx` window-bridge (concurrent session, untouched).

## 1. Capability matrix

| Capability | Available | Selected | Reason |
| :--- | :--- | :--- | :--- |
| ArcGIS FeatureServer query via proxy | Yes | Yes | 9/15 catalog roots verified LIVE |
| Seeded catalog + live Hub search | Yes | Yes | `openDataCatalogService` (555 lines, 16 entries) |
| Explorer modal (Map + Sources) | Yes | Yes | Mounted in `MapPage` (lazy) and `SourcesPage` |
| Dual-mode map + spreadsheet | Partial | Yes | Table sync exists; vector bridge in progress (foreign) |
| Deals full professional grid | Yes | — | Shipped `23a5ce5`, keep |
| Server proxy allowlist + rate limits | Yes | Yes | 403 enforced, creds-in-URL forbidden |
| Earth Engine computed maps | No | Boundary only | No creds in `.env`; stub hook only |
| Browser automation (MCP) | Blocked | Fallback | Sibling sessions hold locks; direct Lighthouse used |

## 2. Current-state inventory (all verified in source)

- `src/source_connectors/cctOpenDataClient.ts` — 3-tier cadastre (LRU → indexed
  store → live proxy), Lo19/Lo27 → EPSG:4326, Null-Island guards.
- `src/services/openDataCatalogService.ts` — `CURATED_OPEN_DATASETS` (16),
  `queryOpenDatasetGeoJson`, `searchLiveArcGisHub`, CSV/GeoJSON export.
- `src/components/map/OpenDataPortalExplorerModal.tsx` — curated + live-search
  tabs, coordinates with `CadastreDataTableModal`.
- `src/sources/CctSources.ts` / `DataSources.ts` — queryable-only descriptors.
- `server.ts` `/api/proxy` — allowlist (services6, esapqa, WCG, arcgis.com,
  nominatim, opencagedata), Firestore-backed caches.
- EE: `useEarthEngineAccess` stub + `EarthEngineStatusBanner` +
  `/api/earth-engine/tiles/:year/:z/:x/:y` (public Landsat, server-held key).

## 3. Live probe results (public `?f=json`, polite single requests)

LIVE (9): Property, Zoning, Valuations GV2022/2025, Tree Canopies, Wetlands,
Building Plan Approvals, C3 Service Requests, Water Billing, Air Quality PM10,
Property Disposals (all `services6.arcgis.com`, 1 layer each).
DEAD (5): 4 × `esapqa.capetown.gov.za` ODP_SPLIT_* → HTTP 503 (backs MyCiTi,
parking, health, libraries, parks entries); `gis.westerncape.gov.za/server/...`
→ HTTP 404 (wrong path; provincial cadastre host unconfirmed).
Coverage gaps vs requested six: minibus-taxi routes, heritage, UDZs not in
catalog; biodiversity partial (wetlands + trees, no reserves layer).

## 4. Trust findings (fixed / filed)

- P0 FIXED: `/api/analytics/area-summary` emitted hardcoded `124m`/`12%`
  terrain stats into the AI summary prompt. Now returns explicit
  `earth-engine-not-implemented` unavailability with provenance (shape kept;
  sole consumer `RadiusResultsPanel` renders `summary` only).
- P2 FILED: `/api/analytics/bigquery` no-creds path returns mock OSM rows
  with fabricated `osm_id`s — labeled `simulated: true` + message, so honest
  but mock entities; replace with empty + message or clearly-marked fixtures.
- SMELL: `.env.example` `VITE_EARTH_ENGINE_PRIVATE_KEY` / `VITE_..._CLIENT_EMAIL`
  would leak service-account material into the client bundle if ever set.
  Rename to server-only vars before any EE credential is issued.

## 5. Execution slices (proposed order)

1. Dead-catalog triage: re-probe esapqa (transient 503?) and locate the true
   WCG services root; mark entries `status: degraded` with reason when
   unverifiable — no guessing URLs.
2. Coverage completion: taxi routes / heritage / UDZ entries only from
   verified-live services; else document as blocked.
3. Provider registry: thin `GeoDataProvider` interface over the two existing
   services (no rewrite); new providers plug in without touching MapPage.
4. EE boundary: keep stub + public tiles; wire real computePixels only after
   server-side service-account creds exist; fix VITE_ naming now.
5. Browser verification of discover → preview → add → toggle → attribution →
   remove once MCP locks clear or via scripted headless flow.

## 6. Verification strategy

Per-endpoint `?f=json` liveness (done, re-runnable); `eslint` + `tsc` per
batch; live Lighthouse for touched public routes; full workflow in browser
with console/network capture before claiming any integration verified.
