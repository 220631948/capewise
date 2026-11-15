<!--
FILE: docs/specifications/evidence/evidence/02-api-server.md
PURPOSE: Forensic evidence pack from the 2026-10-07 repository audit that underpins the docs/specifications/ suite.
LAST-VERIFIED: 2026-10-07 (imported verbatim from the /tmp/capewise-spec forensic scratch tree on 2026-10-07; secret values redacted at import, nothing else altered.)
CHANGE NOTES: Redacted at import: codes=2
-->

# Evidence Pack 02 — API Server (Express API surface)

DOMAIN: api-server
DATE OF PASS: 2026-10-06
PRIMARY: `server.ts` (repo root, 8060 lines)
SECONDARY: `src/server/authGuard.ts`, `src/server/functions/seedDatabase.ts`, `src/backend/*`, `functions/src/*`, `vite.config.ts`, `src/utils/apiConfig.ts`, `package.json`, `firebase.json`, `scripts/*.test.ts`

Tags: **FACT** = cited file:line or command actually run. **INFERRED** = chain stated. **TBD** = not resolvable from the repo.
No secret VALUES are recorded here; env var NAMES only.

---

## 1. Scope

### 1.1 Commands / extractions actually run
- `grep -nE "^\s*app\.(get|post|put|patch|delete|use|all|options|head)\s*\(" server.ts` → 105 route registrations + 7 `app.use`.
- Per-verb counts (FACT, command run): `get:44  post:56  put:0  patch:0  delete:2  all:3`; middleware `app.use:7`; **98 distinct `/api/*` paths** registered.
- `grep -nE "verifyIdToken|extractBearerToken|requireAuth\(\)|adminRequireRole|enforceSearchAccess|resolvePlanningTenant|authenticateMcp|x-user-role|x-tenant-id|x-user-id" server.ts` → full auth-gate map.
- Python pass over `server.ts` emitting, for every registration: method, path, line, gate middleware, `req.body/query/params` destructures, `res.status(N)` codes, `process.env.*` names. Results reproduced in §2.
- `grep -nE "fetch\(|AbortController|timeout" server.ts` → 36 upstream fetch call sites.
- Client→server path diff: `grep -rhoE "/api/..." src/ scripts/` vs. registered set.
- `wc -l server.ts vite.config.ts src/utils/apiConfig.ts` → 8060 / 261 / 142.

### 1.2 Files read in full or in large contiguous blocks
`server.ts` (§1.1 lists every block, ~2600 lines read contiguously), `src/server/authGuard.ts` (1–172), `src/utils/apiConfig.ts` (1–142), `vite.config.ts` (182–261), `functions/package.json`, `functions/src/index.ts` exports, `functions/src/gisAgent.ts` (95–155), `firebase.json` (top-level keys).

### 1.3 Deliberately NOT opened
`.env`, `seeded_credentials.json`, `credentials_export.md`, `functions/lib/*` (compiled output), any service-account key. `src/server/functions/seedDatabase.ts` was read only for field NAMES / behaviour, not for credential values.

---

## 2. EXHAUSTIVE ENDPOINT INVENTORY

Legend for **Gate** column:
- `shared-guard` = `requireAuth()` (`server.ts:502`) or `adminRequireRole([...])` (`server.ts:484`), both delegating to `src/server/authGuard.ts` → `extractBearerToken` + `verifyIdToken` + `resolveRequesterIdentity`.
- `inline` = hand-rolled `verifyIdToken` inside the handler (not the shared resolver).
- `none` = no token is read at all.
- `partial` = token read but verification failure is swallowed / header wins.

### 2.1 Root & infra (no prefix)

| # | Method | Path | Line | Gate | Limiter | Request shape | Response / error contract |
|---|--------|------|------|------|---------|---------------|---------------------------|
| 1 | GET | `/api/health` | 877 | none | none | – | `{status:'ok', timestamp, mode, hasAdmin}` (FACT 879–884). No DB/upstream probe — dependency-free by design. Logs `[HEALTH]` per call (878). |
| 2 | GET | `/` and `/*splat` | 8037 | n/a (SPA) | none | – | Prod only: `dist/index.html`; paths containing `.` that don't end `.html` → `404 'Asset not found'` (8039–8041). Express-5 array route `['/','/*splat']`. |
| 3 | GET | `/src/*splat`, `/node_modules/*splat`, `/@vite/*splat`, `/@fs/*splat` | 8031 | n/a | none | – | Prod-only `403 'Forbidden: Dev-mode assets are not available in production.'` (8033). |

### 2.2 `/api/proxy` and `/api/cct-cadastre` — generic upstream proxies

| Method | Path | Line | Gate | Limiter | Request | Response |
|--------|------|------|------|---------|---------|----------|
| ALL | `/api/proxy` | 647 | **none** | **none** | `url` from `req.query.url` OR `req.body.url` (648); forwards `req.method`, body, and client `Content-Type` (692–729) | 400 if url missing (650); 403 on non-allowlisted host (686) or credentials-in-URL (689); **all upstream/parse/transport failures return HTTP 200** with `{error, features:[], fallback:true}` (764, 794–798, 802–806, 812). JSON responses cached in in-process LRU. |
| ALL | `/api/cct-cadastre`, `/api/cct-cadastre/*splat` | 824 | **none** | **none** | `?upstream=parcels\|zoning\|provincial` (default `parcels`), remaining path appended to upstream base (825–834) | 400 `Unknown upstream` (832); upstream non-OK → **HTTP 200** `{error, features:[], fallback:true}` (854, 861, 868–872). 6000 ms `AbortController` (838–839). |

**Exact `/api/proxy` egress allowlist (FACT `server.ts:664-682`, 17 entries, matched exact-or-subdomain at 684):**
1. `gis.westerncape.gov.za`
2. `citymaps.capetown.gov.za`
3. `services6.arcgis.com`
4. `esapqa.capetown.gov.za`
5. `opendata.arcgis.com`
6. `arcgis.com`
7. `nominatim.openstreetmap.org`
8. `overpass-api.de`
9. `overpass.kumi.systems`
10. `api.opencagedata.com`
11. `earth-search.aws.element84.com`
12. `planetarycomputer.microsoft.com`
13. `api.open-meteo.com`
14. `air-quality-api.open-meteo.com`
15. `api.openaq.org`
16. `earthquake.usgs.gov`
17. `firms.modaps.eosdis.nasa.gov`

`CCT_UPSTREAMS` (FACT `server.ts:819-823`, 3 entries): `parcels` → `https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0`, `zoning` → same host `/Zoning/FeatureServer/0`, `provincial` → `https://gis.westerncape.gov.za/server2/rest/services`.

Proxy retry contract (FACT 732–751): 3 attempts, 1000 ms start, ×2 backoff, retried on 502/503 or thrown fetch error. Cache (FACT 643–645, 779–789): `Map` LRU, `PROXY_CACHE_MAX = 300`, `PROXY_CACHE_TTL_MS = 300000`, only GET, only bodies < 5 000 000 bytes; header `x-capewise-cache: HIT|MISS` (657, 790).

### 2.3 `/api/auth/*`

| Method | Path | Line | Gate | Limiter | Request | Response |
|--------|------|------|------|---------|---------|----------|
| POST | `/api/auth/dev-login` | 1032 | **none (credential match)** | devLoginLimiter (20/15min, 962–968) | `{email, password}` (972) | `{success, customToken, devUser{uid,email,role,tenantId,displayName}}` (1015–1025); 401 `Invalid credentials` (983); 500 if Admin uninit (978). **Registered only when `ALLOW_DEV_LOGIN==='true'` AND `DEV_AUTH_USERS` validates (901, 949, 961)** → otherwise 404. Side effect: writes `users/{uid}` + `user_profiles/{uid}` (988–1003) and mints privileged custom token. |
| POST | `/api/dev-login` | 1033 | same | same | same | same (alias handler `devLoginHandler`, 970) |
| GET | `/api/auth/status` | 3139 | **none (public by contract)** | none | – | generic `{status:'ok'}` after a bounded `users` read (handler `createAuthStatusHandler`, `src/server/routes/authDiagnosticsRoutes.ts:113-115`); 500 on Firestore down. No user-existence oracle (VQ-004). |
| POST | `/api/auth/seed-if-empty` | 3234 | **none** | devSeedLimiter (5/15min, 3226–3232) | – | `{seeded:false,message:'Database already seeded'}` when `users` non-empty (3240–3242); `{seeded:true}` on success; **500 returns only `{seeded:false,message:'Seeding failed'}` — deliberately no err echo** (3290–3294). Registered only when `ALLOW_DEV_SEED==='true'` AND `BOOTSTRAP_SEED_USERS` validates (3178, 3213, 3225). Creates Firebase Auth accounts with env passwords + sets claims (3254–3269). |
| POST | `/api/auth/check-user-exists` | 7861 | shared-guard `requireAuth()` | impersonateLimiter | `{targetUid}` (7863) | 400 missing; **403 `Only administrators can perform user pre-flight checks.`**; 403 `Cannot query a user from a different tenant`; `{exists:true,uid}` or `{exists:false}` |
| POST | `/api/auth/impersonate` | 7993 | shared-guard `requireAuth()` | impersonateLimiter | `{targetUid}` (7919) | `{customToken}` (7985); 400 missing targetUid; 403 non-admin; 404 unresolvable target; 500 `err.message`. Handler `impersonateHandler` (7916). Writes `impersonation_logs` (7969–7973). Auto-provisions Auth accounts via `verifyOrProvisionUser` **only when caller is super_admin** (7945–7951). |
| POST | `/api/impersonate` | 7992 | same | same | same | same (alias) |
| POST | `/api/auth/stop-impersonation` | 7419 | shared-guard | impersonateLimiter | – | `{customToken}` from `decodedToken.impersonatedBy` (7401–7411); 400 `Not currently impersonating a user` |
| POST | `/api/stop-impersonation` | 7418 | same | same | same | same (alias, handler 7394) |

### 2.4 `/api/search`

| Method | Path | Line | Gate | Limiter | Notes |
|--------|------|------|------|---------|-------|
| GET | `/api/search` | 1133 | `enforceSearchAccess` (Phase C, 1139) | **none** | Query: `q, tenantId, lat, lng, radius, priceMin, priceMax, bedrooms, propertyType` (1134–1168). Anonymous allowed **only unscoped**; tenant-scoped anonymous → 401; tenant mismatch → 403 (`src/server/authGuard.ts:148-171`). Effective tenant from verified identity, super_admin may pass explicit `tenantId` (1152–1157). Response `{hits, nbHits}` (1366) or `{hits}` from local path (1252/1301/1304). `Cache-Control: private, max-age=60` when tenant-scoped (1161). |

Behaviour details (all FACT):
- Algolia creds env names: `VITE_ALGOLIA_APP_ID`, `ALGOLIA_APP_ID`, `VITE_ALGOLIA_SEARCH_KEY`, `ALGOLIA_API_KEY`, `ALGOLIA_ADMIN_KEY`, `VITE_ALGOLIA_INDEX_NAME`, `ALGOLIA_INDEX_NAME`, default index `properties_index` (1170–1172).
- Delegates to `src/backend/searchApi.ts#searchProperties` **only** when `SEARCH_DELEGATE === 'true'` AND `tenantId` present (1231–1239); otherwise the server has its own Algolia client construction (1313–1351) — i.e. **two live implementations of the same search**, with the server copy as default.
- Local path reads Firestore `erfs` — **`db.collection('erfs').get()` with NO limit** when `tenantId` is absent (1266), and a `try/catch` that silently degrades to a full unbounded collection read if the tenant-scoped query fails (1260–1264).
- 3 hardcoded `FALLBACK_FIXTURES` (1174–1226) returned on empty result or Firestore failure (1252, 1301, 1304); each carries `isDemo:true`, `verificationStatus:'demo-unverified'`, `provenance:'synthetic-fixture'`.
- Defense-in-depth post-filter re-enforces the tenant boundary on Algolia hits (1357–1362).
- Server-composed Algolia filters: `tenantId:<id>` + `propertyType:<x>`; numeric `price>=`, `price<=`, `bedrooms>=` interpolated from raw query strings (1319–1327) — values are not type-validated (Algolia filter-injection surface).

### 2.5 `/api/gemini` and `/api/spatial-analyze`

| Method | Path | Line | Gate | Limiter | Request | Response |
|--------|------|------|------|---------|---------|----------|
| POST | `/api/gemini` | 1373 | **per-action** | geminiLimiter (60/15min, 254–262) | `{action, payload}` (1374) | see action table below |
| POST | `/api/spatial-analyze` | 1896 | **inline** `verifyIdToken` (1899–1906) | **none** | `{boundingBox, activeLayerIds, userPrompt}` (1908) | 200 `{analysis, timestamp}` (1992); 401 missing/invalid token; 400 invalid `userPrompt`/`boundingBox`/`activeLayerIds` (1919–1929); 200 `{analysis, fallback:true, warning}` when `GEMINI_API_KEY` missing (1912–1916); 500 `err.message` (1995). Model `gemini-2.5-flash`, temp 0.2 (1983–1988). No rate limiter on a paid model call. |

`/api/gemini` actions (FACT):

| action | Auth | Input bound | Model | Output |
|--------|------|-------------|-------|--------|
| `parseQuery` | **anonymous** | `payload.query` string ≤2000 chars else 400 (1379–1381) | `gemini-3-flash-preview`, JSON mime (1437–1452) | `{text}` |
| `chat` | inline `verifyIdToken` → 401 (1392–1402) | `payload.message` ≤4000 (1383–1385) | `payload.model \|\| 'gemini-2.5-flash'`; `enableSearch`→`gemini-3.5-flash`+googleSearch tool; `enableThinking`→`gemini-3.1-pro-preview`+thinkingLevel HIGH (1460–1472) | `{text}` |
| `insights` | same as `chat` | shares `chat` branch | same | same |
| `areaSummary` | inline `verifyIdToken` → 401 (1496–1505) | `payload.references.{center[lon,lat], erfNumber, parcelRef, include}`; EPSG:4326 range + Null-Island 400 (1484–1493) | `gemini-3-flash-preview`, temp 0.2, 1 validation retry (1786–1807) | validated `{facts, interpretation, unavailable[], evidenceTable[]}` + `evidenceHash, model, generatedAt`; cache hit adds `cache:true` (1547); key-missing → 200 template fallback (1407–1415, 1735–1745); citation failure → 200 `{fallback:true, quarantined:true}` (1810–1821); quota → **429** `{error, quotaExceeded, dailyLimit:50, geminiCalls}` (1755–1762) |
| unknown | – | – | – | 400 `{error:'Invalid action'}` (1867) |

Cross-cutting `/api/gemini` error contract (FACT 1868–1893): message sniffing for `429`/`RESOURCE_EXHAUSTED` and `503`/`UNAVAILABLE`; status `429`/`503`/otherwise **200**; body `{text:null, fallback:true, error, isQuotaExceeded, isUnavailable, details: err.message}` — raw upstream error text is echoed to the client.
`areaSummary` server-side evidence derivation: CoCT parcels (1558), zoning (1581), Overpass (1607), Google Solar (1636), Open-Meteo AQ (1663) — **all five fetches have no timeout/AbortController**. Tenant scoping key = `decoded.tenantId ?? decoded.uid` (1506). Caches into Firestore `areaSummaries/{tenantId}_{hash}` with per-class TTL map (1522–1529) and `accessCount` increment (1539); quota doc `tenantQuotas/{tenantId}_{YYYY-MM-DD}` (1750, 1826). PII scrub before prompt: drops keys `ownerName, ownerType, ownershipCategory, idNumber, userId, tenantId` and truncates strings >500 (1726–1730).

### 2.6 `/api/places/*` (Neighborhood Profile, Places API New)

| Method | Path | Line | Gate | Limiter | Request | Response |
|--------|------|------|------|---------|---------|----------|
| GET | `/api/places/nearby` | 2010 | **none** | mapsLimiter | query `lat, lng, radius='1000', categories` (2011) | **200 `[]` when key missing** (2013–2015); 400 NaN coords (2021); 400 Null-Island/out-of-range (2024–2026); `maxResultCount:20` (2054); caches `placeCache/nearby_{lat}_{lng}_{radius}_{categories}` 24 h — **cache key contains no tenant, doc has no tenantId field** (2030, 2076–2080); 500 `err.message` |
| POST | `/api/places/nearbySearch` | 2098 | **partial** | mapsLimiter | body `center[lon,lat] \| lat/lng, parcelId, radiusMeters=1500, categories, maxResultCount=20` (2101–2117) | `NeighborhoodErrorResponse` `{error, code, statusCode, traceId}`; codes `spatial_boundary_failure` (2120–2137), `budget_exceeded` (2168–2174); also 429/500/502/503. **`traceId` from `x-trace-id` header or generated** (2099), echoed via `x-trace-id` response header (2242, 2267, 2407). Tenant: `tenantId` default `'default'`, set from verified token when present, verification failure is swallowed (2183–2190), then **`x-tenant-id` header unconditionally overwrites it** (2191–2193). Cache doc `tenant_${tenantId}_parcel_${id}_r${radius}_cat_${b64}` in `placeCache` with `tenantId` field (2256, 2290). Fixture mode via header `x-places-fixture: true` or `PLACES_FIXTURE_MODE==='true'` (2196–2198) returns recorded Cape Town POIs with `source:'fixture'` and `routeDistanceMeters:null, routeUnavailableReason:'routes_api_unconfigured'` (2218–2236). Radius allowlist + category budget imported from `src/services/neighborhood/categoryMap.ts` (228–236). |
| GET | `/api/places/details/:placeId` | 2429 | **partial** | mapsLimiter | path `placeId`; header `x-places-fixture` (2445) | `NeighborhoodErrorResponse`; 400/503/500; same tenant pattern — token tenant then `x-tenant-id` override (2502–2503); cache `tenant_${tenantId}_place_details_${key}` (2508). |

### 2.7 `/api/streetview/*`, `/api/map/*`, `/api/maps/*` (Google platform proxies)

All are `mapsLimiter`-gated (100 req/min/IP, FACT 2000–2008) and all are **`none`-auth**. Common pattern: missing/placeholder `GOOGLE_MAPS_PLATFORM_KEY` (`apiKey.includes('YOUR_')`) → silent 200 fallback rather than 5xx.

| Method | Path | Line | Request | Notable response behaviour |
|--------|------|------|---------|----------------------------|
| GET | `/api/streetview/static` | 2570 | query `lat,lng,location,size='600x400',heading,pitch,fov` | `image/png` **1×1 transparent PNG** on: no key (2573–2576), invalid coords (2589–2592), upstream non-OK (2608–2611), thrown error (2619–2622). `size/heading/pitch/fov` forwarded unvalidated (2599–2604). `Cache-Control: public, max-age=86400` (2615). |
| GET | `/api/streetview/metadata` | 3998 | query `lat,lng,location` | 200 `{status:'ZERO_RESULTS', fallback:true}` when no key (4001–4003) or on error (4031); 400 when no resolvable location (4018 region) |
| GET | `/api/property/streetview-availability` | 2809 | query `lat,lng` | 200 `{available:false,status:'NO_API_KEY'}` no key (2812–2814); 400 NaN (2820); 400 Null-Island/out-of-range (2824); passes through upstream `response.status` (2835); `{available:true, metadata}` / `{available:false, status}` |
| GET | `/api/map/static-thumbnail` | 2773 | query `bbox,width='600',height='400',label=''` | Pure-Node synthetic PNG (grid + bbox outline), no upstream call. 400 `{error,code:'invalid_dimensions',statusCode}` outside 300–1200 × 200–800 (2784–2790); label sanitised to printable ASCII ≤64 (2792); headers `Cache-Control: public, max-age=3600`, `X-BBox` (2800–2801); 500 `{error, code:'thumbnail_render_failure'}` |
| GET | `/api/map/style-config` | 3895 | query `tenantId` (**read at 3896, never used**) | 200 static palette `{theme:'dark-intelligence', palette:{parcels,boundaries,selection,poi}}` (3898–3906). Hardcoded hex colours; dead parameter. |
| POST | `/api/maps/session` | 3909 | `{mapType='roadmap', language='en-US', region='ZA', mapId}` (3910) | Key resolution tries 4 env names (3911–3914). 200 `{session:null, fallback:true}` on missing key (3916), upstream non-OK (3952), or error (3965). In-process `googleMapsSessionCache` keyed `${mapType}_${language}_${region}_${mapId}` with 6 h expiry (265, 3919–3923, 3956–3959). |
| GET | `/api/maps/tiles/:session/:z/:x/:y` | 3969 | params | `z/x/y` interpolated into upstream URL unvalidated (3978). 1×1 PNG on no key / non-OK / error (3972–3995). `Cache-Control: public, max-age=604800` (3988). |
| POST | `/api/maps/solar` | 4030 | `{lat,lng}` (4031) | 400 missing (4034); 400 `SpatialBoundaryFailure` out of range; 400 `SpatialThresholdFailure` Null-Island; **503 structured unavailable** when unconfigured (4040 region + 4096 region) — no invented panels |
| ALL | `/api/maps/elevation` | 4107 | coords in query or body | 400 `Coordinates required`; 200 fallback envelope on no-key/error (4118/4131/4144 region) |
| POST | `/api/maps/placesNearby` | 4158 | `{locationRestriction}` (4165) | 400 invalid restriction / invalid circle coords; fixture mode via header/`PLACES_FIXTURE_MODE` (4170) returns recorded places; else 503 structured unavailable when key missing; upstream non-OK → **passes through `response.status`** (4234 region). Legacy mock fallback purged (per header 126). |
| POST | `/api/maps/autocomplete` | 4243 | `{input, sessionToken, locationBias}` | **500** `{error:'Google Maps API key not configured'}` (4246) — the only maps route that 500s instead of falling back |
| POST | `/api/maps/addressvalidation` | 4289 | `{addressLines}` | 200 fallback on missing key (4292 region) |
| POST | `/api/maps/places` | 4336 | `{textQuery, locationBias}` | 500 on error |
| GET | `/api/maps/places/:placeId` | 4362 | param | 500 on error |
| GET | `/api/maps/places/photo/:photoName` | 4412 | param + query `maxwidth=800` | 500 on error |
| POST | `/api/maps/routes` | 4437 | `{origin, destination, travelMode='DRIVE'}` | Calls `routes.googleapis.com/distanceMatrix/v1:computeRouteMatrix` (4443) — **route named "routes" but wired to RouteMatrix**; 500 on error |

### 2.8 `/api/tiles/*`, `/api/layers/*`, `/api/property/enrichment` (vector tiles)

| Method | Path | Line | Gate | Notes |
|--------|------|------|------|-------|
| GET | `/api/tiles/traffic/:z/:x/:y` | 4485 | none | **Permanent stub**: always returns the 1×1 transparent PNG (4486–4488), `Cache-Control: public, max-age=86400`. No traffic data exists. |
| GET | `/api/tiles/properties/:z/:x/:y.pbf` | 4492 | **none** | Reads `db.collection('property_data').get()` **unbounded, no tenant filter** (4509) + `db.collection('erfs').limit(500)` (4552), embeds `tenantId` in tile feature properties (4525, 4541). Falls back to `CADASTRE_PARCELS_STORE` when no polygons (4577–4597). Builds `geojsonvt({maxZoom:20, indexMaxZoom:5})` (4605) cached in-process `tileCache` with a 15-min `setTimeout` eviction (4490, 4606–4611). `Cache-Control: public, max-age=300`, `application/x-protobuf`; empty tile → **204** (4616); 500 `'Tile generation failed'` plain text (4623). |
| GET | `/api/tiles/:layerId/:z/:x/:y.pbf` | 4680 | **none** | Reads `imported_geojson/{layerId}` (4694) with **no tenant check**; special-cases `wcg-provincial-cadastre|provincial_cadastre|wcg_cadastre` → `getProvincialCadastreGeoJson()` (4708–4710) and `cct-udz-boundary|udz` → `COCT_UDZ_GEOJSON` (4713–4715). 204 for unknown layer (4719) and empty tile (4728). `Cache-Control: public, max-age=3600`. |
| GET | `/api/layers/udz` | 4740 | none | Returns `COCT_UDZ_GEOJSON`, `public, max-age=86400, s-maxage=86400` (4741). Copy labels it indicative-approximate (header 136–137). |
| GET | `/api/property/enrichment/:propertyId` | 4465 | **none** | `propertyEnrichment/{propertyId}` doc read by arbitrary caller-supplied id, no tenant/ownership check (4471); 404 `{error:'Not enriched yet'}`; 500 `err.message`. |
| (async boot) | provincial cadastre live hydration | 4651–4678 | n/a | IIFE fired at server start fetches `gis.westerncape.gov.za/server2/.../SG_PlanticCadastre.../MapServer/2/query?...resultRecordCount=300` **with no timeout** (4654) and replaces `cachedProvincialCadastreGeoJson`, stamping `PROVENANCE:'WCG_SURVEYOR_GENERAL_LIVE'` (4661). |

### 2.9 `/api/gisAgent`, `/api/agent/*`

| Method | Path | Line | Gate | Limiter | Request | Response |
|--------|------|------|------|---------|---------|----------|
| POST | `/api/gisAgent` | 4745 | **none** | mapsLimiter | `{query, userId, phase}` (4748) | 400 `INVALID_QUERY` / 413 `PAYLOAD_TOO_LARGE` (>2000 chars) (4750/4753); **writes `gis_reports/{autoId}` with `status:'pending'` using the client-supplied `userId`** (4759–4766); responds `{reportId}` immediately then runs Gemini **fire-and-forget** in a detached async IIFE that mutates the doc to `processing`/`complete`/`error` (4771–4874). Error state stores raw `err.message` in Firestore (4871). No polling/read route exists for `gis_reports` in `server.ts` — client must read Firestore directly. |
| POST | `/api/agent/run` | 4877 | **none** | **none** | `{query, center{lng\|longitude,lat\|latitude}, radiusMeters, erfNo, userId, tenantId, sessionId}` (4879–4917) | 400 `INVALID_QUERY` / 413 `PAYLOAD_TOO_LARGE` / 500 `{error:'Agent run failed', code:'AGENT_RUN_ERROR', message}`. `userId`/`tenantId`/`sessionId` are **purely client-asserted strings** (sliced 128/64/64), `traceId: crypto.randomUUID()` generated but **never returned to the caller** (4918), `budgetRemainingCent: 200` hardcoded (4919). Sanitised control-char strip + 2000 cap (4887). Returns `{run}` (4923). |
| POST | `/api/agent/stream` | 4958 | **none** | **none** | `{query, runId?, lastEventId?, center, radiusMeters, erfNo, userId, tenantId}` (4960–4971) | **SSE** (protocol below, 4973–4997). Reconnect: if `runId` exists in `agentRunSessions`, replays buffered events with `eventId > lastEventId`, then attaches as a listener (4999–5028). Session ring buffer `AgentRunSession.events[]` (4937–4945), pruned at 5 min (4949–4956). Errors are written **as SSE frames, not HTTP status** (5032); outer setup failure returns `res.status(500).json` after headers may already be sent (5127). |

SSE wire format (FACT 4985, 5076): `id: <n>\nevent: <event.type>\ndata: <JSON event>\n\n`; heartbeat comment `: keep-alive` every 15 000 ms (4991–4997); response headers `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`, `Connection: keep-alive`, `X-Accel-Buffering: no` (4973–4978); `flushHeaders()` if available (4979–4981); `Last-Event-ID` header / `?lastEventId` / `body.lastEventId` all honoured (4966–4971).

### 2.10 `/api/mcp/*` (outbound MCP server, D19)

| Method | Path | Line | Gate | Notes |
|--------|------|------|------|-------|
| GET | `/api/mcp/sse` | 5167 | `authenticateMcp` (5134) | Opens `SSEServerTransport('/api/mcp/messages', res)`; stores transport in `mcpSseTransports` Map keyed by its sessionId; deletes on `req.close` (5172–5181). 500 `{error:'Failed to initialize MCP SSE connection'}` if not already sent (5185). **No `Content-Type` written by the handler itself — the SDK transport owns it.** |
| POST | `/api/mcp/messages` | 5211 | same | `handleMcpPost` (5190): sessionId from `req.query.sessionId`; **404** `{error:"MCP SSE session '<id>' not found or has expired."}`; else `transport.handlePostMessage(req,res,req.body)`; 500 on throw. |
| POST | `/api/mcp/message` | 5212 | same | **typo-tolerant alias** of the same handler. |

`authenticateMcp` contract (FACT 5134–5165):
- credential sources: header `x-capewise-api-key` **or query `?apiKey=`** (5135), and `Authorization: Bearer`.
- **non-production shortcut**: `if (process.env.NODE_ENV !== 'production') { if (!apiKey && !authHeader) return true; if (apiKey === 'cw-dev-mcp-key-2026') return true; }` (5138–5141) — hardcoded API-key literal in source; unauthenticated access is default in any non-production process.
- production: `apiKey === process.env.CAPEWISE_MCP_API_KEY` → allow (5143–5145); else Bearer + `verifyIdToken` → allow (5147–5157); else **401** `{error:'Unauthorized: Valid X-CapeWise-API-Key or Bearer token required for MCP access', code:'UNAUTHORIZED_MCP'}` (5160–5163).
- **No rate limiter** on any MCP route; no per-session authorisation once the SSE stream is open.

### 2.11 `/api/earth-engine/*`

| Method | Path | Line | Gate | Notes |
|--------|------|------|------|-------|
| GET | `/api/earth-engine/status` | 5222 | none | 200 `{configured, status:'configured'\|'unconfigured', message, supportedLayers:[4], setupGuide}` (5227–5240). Env names read: `GOOGLE_EARTH_ENGINE_API`, `EE_SERVICE_ACCOUNT`. |
| GET | `/api/earth-engine/catalog` | 5244 | none | 200 static 4-entry catalog: `sentinel2-ndvi`, `dynamic-world-landcover`, `srtm-elevation`, `landsat-annual` (5245–5279). |
| GET | `/api/earth-engine/tiles/:layerOrYear/:z/:x/:y` and `/api/earth-engine/tiles/:layerId/:z/:x/:y` | 5282 | none | **503** `{error, configured:false, message}` when `GOOGLE_EARTH_ENGINE_API` unset (5288–5292). `layerKey` (Express-5 array-param normalised at 5297) → `landsat-annual-<year>` if `^\d{4}$`, `landsat-annual-2024` for `landsat-annual`, else passed through verbatim (5298–5302) into `https://earthengine.googleapis.com/v1beta/projects/earthengine-public/maps/${mapId}/tiles/${z}/${x}/${y}?key=${apiKey}` (5304). **`mapId`, `z`, `x`, `y` are all unvalidated URL interpolation**; fetch has **no timeout**; 500 `{error: err.message}`. |

### 2.12 `/api/analytics/*`

| Method | Path | Line | Gate | Limiter | Notes |
|--------|------|------|------|---------|-------|
| POST | `/api/analytics/area-summary` | 5319 | **none** | **none** | `{bbox}`; only check is `!bbox \|\| bbox.length !== 4` (5322) — **elements are never type-checked** yet are interpolated directly into a BigQuery SQL string (5358–5362). Terrain is a **hardcoded unavailability string** duplicated in both branches (5332–5345), `provenance:'earth-engine-not-implemented'`. BigQuery failure is swallowed to a console warning and the response still 200s (5368–5374). Gemini call `gemini-2.5-flash` (5390). Response `{success, summary, data:{bbox, terrainStats, bigquery}}` (5402–5410); 500 `{error: err.message}`. |
| POST | `/api/analytics/bigquery` | 5419 | **none** | **none** | `{query, params}` where `query` is a **raw client-authored SQL string** passed to `bqClient.createQueryJob({query, params})` (5479–5483). When `GOOGLE_APPLICATION_CREDENTIALS`/`BIGQUERY_PROJECT_ID` absent → returns **8 fabricated "simulated" Cape Town OSM rows** with `simulated:true, credentialsMissing:true` (5426–5459), keyword-filtered by sniffing the client SQL for `school/hospital/station/beach` (5443–5452). On client-init failure or query failure, returns **1–2 mock rows** with `simulated:true` and `message` embedding raw `err.message` (5467–5474, 5489–5498). Success path `{rows, simulated:false}`. |

### 2.13 `/api/storage/azure/*`

| Method | Path | Line | Gate | Limiter | Request | Response |
|--------|------|------|------|---------|---------|----------|
| POST | `/api/storage/azure/sas` | 5549 | shared-guard `requireAuth()` | azureStorageLimiter (200/15min, 5509–5517) | `{blobPath, contentType, operation:'write'\|'read'}` (5561) | 503 + `setup` guide when `AZURE_STORAGE_CONNECTION_STRING` unset (5554–5557) or SDK missing (5567); 500 when credential isn't `StorageSharedKeyCredential` (5571); 400 when `operation` invalid (5564); 403 on path rejection (5594). Success write → `{uploadUrl, blobUrl, blobPath, expiresOn}`; read → `{blobUrl, expiresOn, blobPath}` (5588–5591). SAS window `now-5min → now+15min`; permissions `cw` (write) / `r` (read); `contentType` sliced ≤255 (5573–5586). |
| DELETE | `/api/storage/azure/blob` | 5602 | shared-guard | azureStorageLimiter | `{blobPath}` (5614) | `{success:true, deleted:boolean, blobPath}` (5620) via `deleteIfExists()` (5619); same 503/500/403 contract. |

Path confinement `assertUserBlobPath` (FACT 5531–5538): backslashes → `/`, leading `/` stripped, rejects `..`, **must start `users/${uid}/`** where uid comes from the verified token, length ≤1024. Failure is signalled by thrown `Error('Forbidden blob path.')` and mapped to 403 by regex on the message text (5594, 5623) — string-matched status mapping, not typed errors. Env names: `AZURE_STORAGE_CONNECTION_STRING`, `AZURE_STORAGE_ACCOUNT`, `AZURE_STORAGE_CONTAINER` (default container `app-uploads`).

### 2.14 `/api/db/*` (Postgres/Drizzle + Firestore dual store)

| Method | Path | Line | Gate | Request | Response |
|--------|------|------|------|---------|----------|
| POST | `/api/db/sync-user` | 5634 | shared-guard | – (uid/email taken from token, 5641–5643) | `{success:true, user}` via `syncUser` (`src/db/operations.ts`) |
| GET | `/api/db/property-notes/:propertyId` | 5654 | shared-guard | param | `getPropertyNotes(propertyId, db, {uid, isSuperAdmin})` → array (super_admin all, others own rows only). 500 `err.message`. |
| POST | `/api/db/property-notes/:propertyId` | 5673 | shared-guard | `{title, content, color, isPinned}` (5677) | `{success:true, note}`; defaults `title:'Untitled Note'`, `content:''`, `color:'white'`, `isPinned:!!` |
| DELETE | `/api/db/property-notes/:noteId` | 5701 | **inline** (5704–5710) | param | 401 missing token; 404 `Property note not found`; 403 cross-owner; `{success:true}`. **Only route in the file that reads `decodedToken.role === 'super_admin'` directly off the ID token rather than through `resolveRequesterIdentity`** (5711). |
| GET | `/api/db/field-observations/:propertyId` | 5731 | shared-guard | param | array via `getFieldObservations(..., {uid, isSuperAdmin})` |
| POST | `/api/db/field-observations/:propertyId` | 5750 | shared-guard | `{observationText, riskRating, lat, lng}` (5754) | `{success:true, observation}`; `riskRating` defaults `'low'`; **lat/lng are `String()`-coerced with no range/Null-Island validation** (5766–5767) |
| GET | `/api/db/property-leads/:propertyId` | 5778 | shared-guard | param | array via `getPropertyLeads(..., {uid, isSuperAdmin})` |
| POST | `/api/db/property-leads/:propertyId` | 5797 | shared-guard | `{clientName, clientContact, interestLevel, notes, budgetZar}` (5801) | `{success:true, lead}` |

All 8 share the guard pre-condition `if (!adminApp || !db) → 500 {error:'Firebase Admin not initialized'}` — i.e. **when Firestore Admin is unavailable the whole `/api/db` family answers 500, never a graceful fallback.** No limiter on any of them.

### 2.15 Tenancy / onboarding / membership

| Method | Path | Line | Gate | Request | Response + notes |
|--------|------|------|------|---------|------------------|
| POST | `/api/register-tenant` | 5825 | shared-guard `requireAuth()` | `{tenantName}` (5828) | `{message, tenantId, customToken}` (5868). **Any authenticated caller — including `standard_user` — creates a tenant and self-assigns `role:'tenant_admin'` custom claims** (5850–5866). `tenantId = 'tenant_' + Math.random().toString(36).substr(2,9)` (5840) — non-cryptographic. Overwrites `users/{uid}` with `.set()` (no merge) (5862). 500 echoes `err.message`; logs `err.stack` (5870). No `db.user_profiles` write here (asymmetry vs `/api/onboard`). |
| GET | `/api/workspaces` | 5875 | shared-guard | – | `{success:true, workspaces:[{id,name}]}`. Reads **`db.collection('tenants').limit(100)` with no tenant filter** (5890) → enumerates every tenant id+name to any authenticated user; merges with 3 hardcoded `preSeeded` tenants (5876–5880). On DB error still returns `{success:true, workspaces: preSeeded}` (5924) — silent fabrication of a tenant list. No rate limiter. |
| POST | `/api/onboard` | 6984 | shared-guard | `{tenantId, tenantName, role}` (6988) | 400 missing tenantId/tenantName (6990); role allowlist 3 roles (6999–7002); 403 only super_admin may assign super_admin (7007). **Reads caller role from `decodedToken.role` (raw ID-token claim), not `identity`** (7004–7005). `targetRole = isSuper ? (role||'tenant_admin') : (decodedToken.role \|\| role \|\| 'tenant_admin')` (7011). Firestore batch writes `tenants/{tenantId}` (merge, arbitrary id), `users/{uid}`, `user_profiles/{uid}`, `layer_preferences/{uid}` (7016–7069), then `setCustomUserClaims` + `createCustomToken` (7074–7077). Response `{success, message, tenantId, customToken}`. |
| POST | `/api/invite/validate` | 7086 | shared-guard | `{inviteCode}` (7090) | 400 non-string (7092); **auto-seeds 2 hardcoded invite codes when absent from `tenant_invites`** — `[REDACTED invite code — live value remains in server.ts:7108-7136]`→`standard_user` in `tenant_coct_statutory`, `[REDACTED invite code — live value remains in server.ts:7108-7136]`→**`tenant_admin`** in `tenant_primary`, both `active:true` with `maxUses` 100/50 (7108–7136); 404 for any other code; 400 inactive/exhausted (7140/7144). Redeeming writes tenant + user + profile docs (7152–7170+) and (like onboard) mints a custom token. 404 error text echoes the requested code (7134). |
| POST | `/api/add-member` | 7235 | shared-guard | `{email, role, targetTenantId}` (7238) | 400 missing (7239); role allowlist **5 members: `standard_user, tenant_admin, owner, super_admin, superadmin`** (7258); 403 non-admin caller / wrong tenant (7245–7247); 403 only super_admin may mint super_admin (7262–7264). Creates Auth user with `crypto.randomBytes(32)` temp password when email unknown (7273–7274) — **the password is generated and discarded, never returned**; response flags `requiresPasswordSetup: created` (7301). Writes claims + `users/{uid}` + `user_profiles/{uid}` (7281–7294). 500 echoes `err.message`, logs `err.stack` (7304). No rate limiter. |
| POST | `/api/validateAccess` | 7309 | shared-guard | `{targetUser:{tenantId}}` (7316) | 400 malformed; `{canAccess:boolean}` (7328). Role compare accepts both `superadmin` and `super_admin` (7325) — the only place outside the resolver that admits the legacy alias in a decision. `catch` maps **any** handler error to **401** `Unauthorized: Invalid or expired ID token` (7331), mislabelling internal faults as auth failures. |
| POST | `/api/user/permissions` | 7335 | shared-guard | `{userId, datasetId, permissionType, value:boolean}` (7341) | 400 invalid (7343); 404 target user (7362); 403 insufficient privileges (7366). Mutates `users/{userId}.crudPermissions` as `` `${permissionType}:${datasetId}` `` array push/filter — **`permissionType` and `datasetId` are unvalidated strings** (7372). Returns `{success:true, crudPermissions}`. |

### 2.16 `/api/admin/*`

| Method | Path | Line | Gate | Limiter | Notes |
|--------|------|------|------|---------|-------|
| POST | `/api/admin/bootstrap` | 2791 | `requireAuth()` + `adminRequireRole(['super_admin','tenant_admin'])` + 3-role allowlist; shared secret in body still required | `adminBootstrapLimiter` | `{tenantId, email, displayName, role, bootstrapSecret}` (2795). 503 when `ADMIN_BOOTSTRAP_SECRET` unconfigured (2798–2800); 403 `Invalid bootstrap secret` on SHA-256 + `timingSafeEqual` comparison (2803–2811); 3-role allowlist (2819–2822); only a `super_admin` actor may assign `super_admin` (2826–2829). Creates/looks up Auth user by email, `setCustomUserClaims({role, tenantId})` (2847), writes `tenants/{tid}/users/{uid}` with `isBootstrap:true, mustResetPassword:true` (2849–2856), and **returns a `generatePasswordResetLink` result in the response body** (2859–2861). (VQ-002) |
| GET | `/api/admin/auth-diagnostics` | 2914 | `adminRequireRole(['super_admin'])` | none | Hardcoded expected-user list of 3 `{email, uid}` literals (2921–2925) — **a real personal Gmail address and 3 Firebase UIDs are committed in source**; response includes the raw caught error object `error: e` per entry (2932). |
| POST | `/api/admin/create-user` | 3299 | `adminRequireRole(['tenant_admin','owner'])` | none | `{email, password, displayName, role, tenantId}` (3308). 403 cross-tenant (3311); 3-role allowlist (3317–3320); 403 non-super may not mint super_admin (3321–3323). Creates Auth user **with a client-supplied password** and `emailVerified:true` (3326–3331); claims; `user_profiles/{uid}` + legacy `users/{uid}` (3337–3352). `{success, uid, message}`. |
| POST | `/api/admin/invite` | 3361 | `adminRequireRole(['tenant_admin','owner'])` | none | `{email, displayName, role, tenantId}` (3369). Same allowlist + super_admin rule (3378–3384). Creates passwordless Auth user, claims, `adminInvites/{uid}` with `invitedBy: decodedToken.uid`, `tenantUsers/{uid}`, and returns `inviteLink` from `generatePasswordResetLink` (3387–3417). |
| POST | `/api/admin/force-password-reset` | 3424 | `adminRequireRole(['tenant_admin','owner'])` | none | `{uid}` (3432); 400 missing; tenant check against **target's claims** (3437–3443); `revokeRefreshTokens` + `resetLink` in body (3446–3450). |
| GET | `/api/admin/firebase-auth-users` | 7421 | `impersonateLimiter, adminRequireRole(['super_admin'])` | yes | `listUsers(100)` → `{users:[{uid,email,displayName,lastSignInTime,creationTime,customClaims,disabled}]}` (7425–7436). Dumps full custom claims of up to 100 accounts. |
| GET | `/api/admin/user-mismatch-report` | 7443 | `impersonateLimiter, adminRequireRole(['super_admin'])` | yes | `listUsers(1000)` (7450) + Firestore `user_profiles` + SQL `users` (`sqlUsersTable`, env `SQL_HOST`) reconciliation. |
| POST | `/api/admin/fix-user-mismatch` | 7652 | `impersonateLimiter, adminRequireRole(['super_admin'])` | yes | Mutating: `sqlDb.update(sqlUsersTable).set({uid: matchingAuth.uid})` (7675–7676) and `db.collection('user_profiles').doc(...).set(...)` (7710) — writes across SQL + Firestore. |
| POST | `/api/admin/sync-user-roles` | 7761 | `impersonateLimiter, adminRequireRole(['super_admin'])` | yes | `{targetUid, desiredRole}`; role allowlist; `setCustomUserClaims` in bulk loop (7812). |

### 2.17 `/api/planning/*` and `/api/valuation/*`

Common preconditions, all FACT:
- `planningLimiter` on every route: 60 req/min/IP, body `{success:false, error, code:'RATE_LIMITED'}` (5936–5941).
- Gate = `resolvePlanningTenant(req)` (5965–6008), called *inside* the handler, not as middleware. Contract: reads `x-tenant-id` / `x-user-role` / `x-user-id` headers with slice caps (5966–5968); **if `adminApp` is null**: production → `503 AUTH_UNAVAILABLE`, development → **header identity is trusted outright** (5972–5978). If a Bearer token is present it must `verifyIdToken` (5993) — a `TENANT_MISMATCH` 403 is raised only when `headerTenant !== claimTenant && headerTenant !== 'capewise-default'` (5997–6000); super_admin keeps `headerTenant` as the resolved tenant (6002). No token: dev → header identity, prod → 401 `UNAUTHENTICATED` (5985–5991).
- `planningError(res, err)` normaliser → `{success:false, error:err.message, code:err.code}` with status `err.status||500` (5955–5958).
- Input helpers: `PLANNING_ID_RE = /^[A-Za-z0-9][A-Za-z0-9\-_:.]{0,127}$/` + `assertPlanningId` (5943–5949), `clampInt(v,def,min,max)` (5950–5954), `sanitizeAgentText(s, max=2000)` control-char strip + slice (6009–6010), `planningParamId` Express-5 `string[]` normalisation (5961–5964).
- `resolvePlanningParcel(parcelId)` (6012–6018): searches `CADASTRE_PARCELS_STORE`; **on no match silently returns `CADASTRE_PARCELS_STORE[0]`** (6017).

| Method | Path | Line | Tenant call? | Request | Response |
|--------|------|------|--------------|---------|----------|
| POST | `/api/planning/parcel/:id/pre-screen` | 6021 | yes (6040) | body `proposal{proposedLandUse, estimatedFloorAreaM2, estimatedUnits, proposedHeightM, parkingBaysProvided, hasHeritageStructure}` with defaults + clamps (6025–6039) | `{success:true, assessment}` |
| GET | `/api/planning/parcel/:id/potential` | 6049 | yes (6053) | param `id` | `{success, timestamp, data}`; **15 000 ms `Promise.race` timeout** → 504 `TIMEOUT` (6054–6057) |
| GET | `/api/planning/accessibility/:id` | 6065 | **NO** | param | `{success, profile}`; falls back to hardcoded centre `lng 18.4720 / lat -34.0580` when parcel has no centre (6069–6070) |
| GET | `/api/planning/resilience/:id` | 6079 | **NO** | param | `{success, profile}` |
| GET | `/api/planning/changes` | 6091 | **NO** | query `suburb` (≤120 sanitised), `verification` ∈ {verified,pending,flagged} else 400 `INVALID_FILTER` | `{success, count, observations}` |
| GET | `/api/planning/hotspots` | 6108 | **NO** | query `suburb` (default `'Retreat / Cafda Village'`), `category` (**never validated against an allowlist**) | `{success, count, hotspots}`; privacy note: 250 m grid centroids (6107) |
| POST | `/api/planning/simulate-infrastructure` | 6120 | yes (6131) | `scenarioName, targetSuburbOrDistrict, projectedNewUnits, projectedNewPopulation, targetDensityUnitsPerHa, implementationYear` all clamped (6122–6130) | `{success, result}` |
| GET | `/api/planning/participatory/submissions` | 6140 | yes (6142) | query `projectId` ≤128 | `{success, count, submissions}` |
| POST | `/api/planning/participatory/submissions` | 6151 | yes (6153) | **`{...req.body, tenantId}`** — full-body spread (6154–6157) | `{success, submission}`; validation delegated to `CommunityMappingService.validate` (own file lines 95–110: tenantId required, geometryType allowlist, coords ≤`MAX_COORDS`=500, EPSG range, Null-Island) + `checkSubmitRate` throttle |
| GET | `/api/planning/observatory/metrics` | 6165 | **NO** | query `level` ∈ {city,planning_district,ward,suburb} else `suburb`; `name` ≤160 (default `'Retreat / Cafda Village'`) | `{success, metrics}` |
| POST | `/api/planning/observatory/report` | 6177 | yes (6182) | `reportType` ∈ 4 allowlisted else `parcel_pre_feasibility` (6179–6180); `targetGeography` ≤160 | `{success, report}` |
| POST | `/api/planning/agent/execute` | 6197 | yes (6206) | `{toolName}` ≤64 (else 400 `INVALID_TOOL`), `{params}` JSON ≤20 000 chars (else **413** `PAYLOAD_TOO_LARGE`) | raw `PlanningAgentRuntime.executeTool(toolName, params, context)` output; **`toolName` is passed unvalidated to the runtime — no server-side allowlist visible in `server.ts`** |
| POST | `/api/planning/suitability/evaluate` | 6229 | yes (6231) | `erfNumber\|parcelId` (default `'1042'`), `suburb`, `zoningCode` (default `'GB1'`), `extentM2` clamp 10…5 000 000, `valuationZar` clamp 10 000…1 000 000 000, `coordinates` array\|{lng,lat}, `weights` merged over `DEFAULT_HOUSING_WEIGHTS` (6233–6256) | `{success, score, metadata{...monthlyRatesZar, suitabilityScore, suitabilityTier, coordinates, tenantId}}`; **400 `NULL_ISLAND`** only when lng===0 && lat===0 (6249–6251) — no ±180/±90 range check here |
| POST | `/api/planning/dossier/generate` | 6302 | yes (6304) | identical field set to suitability (6306–6333) | `{success, dossierId, sha256Digest, filename, certificate{sha256Digest,dossierId,status:'valid',verifiedAt,payloadFingerprint,attestationText}, metadata, suitabilityScore, pdfBase64}` (6491–6507). PDF via `await import('pdf-lib')` (6372); digest `crypto.createHash('sha256').update(canonicalJson)` (6372 region); ledger insert (6226) |
| GET | `/api/planning/dossier/verify/:sha256` | 6514 | **NO** | param digest, min length 8 else 400 `INVALID_DIGEST` | **exact-then-prefix Map lookup** (6522–6530); miss → 404 `{status:'unregistered', dossierId:'unregistered', payloadFingerprint:'none'}`; hit → `{status:'valid', …, metadata}` — **the record's full `metadata` is disclosed to an anonymous caller who only needs an 8-char prefix of the digest** |
| POST | `/api/valuation/anomaly-scan` | 6562 | **NO** | `suburb` ≤80, `thresholdPercent` clamp 5…150 (6565–6566) | Scans **7 hardcoded fabricated sample parcels** (6569–6577) against a hardcoded `medianSuburbGrowth = 21.5` (6579); `{success, suburb, scannedParcelsCount, medianSuburbGrowthPercent, anomalousCount, totalPotentialFiveYearSavingsZar, anomalies[]}`. No provenance/unavailable marker in the response. |
| POST | `/api/valuation/appeal/generate-packet` | 6634 | **NO** | `formType` ∈ {FORM_A_RESIDENTIAL, FORM_B_COMMERCIAL}, `erfNumber`, `suburb`, `streetAddress`, `allotmentArea`, `sg21Code`, `objector{fullName, idOrRegistrationNumber, role, contactPhone, emailAddress, postalAddress}` — **all with hardcoded placeholder defaults including a fake SA ID number and phone** (6637–6652); `rollValuationZar`/`proposedValuationZar` clamps; `coordinates` array; 400 `NULL_ISLAND` | Statutory impact schedule + PDF bundle; rating-category label embeds the literal rate factor text (6755) |

**Hardcoded CoCT rate factors still present in `server.ts` (FACT, current line numbers): `server.ts:6276`, `6349`, `6589`, `6672` (`isCommercial ? 0.0126 : 0.0063`), the R300 000 residential rebate literal at `6275`, `6348`, `6590`, `6595`, `6673`, `6674`, and the display label at `6755`.** None of these delegate to `coctFY2025()`. Note: `coctFY2025()` is not even reachable from the server — the code documents that `SpatialComputationService` is a client-only Vite module that cannot be `require()`d in the Express runtime (`server.ts:1671–1681`, header note 114–118).

### 2.18 Other

| Method | Path | Line | Gate | Notes |
|--------|------|------|------|-------|
| POST | `/api/process-geojson` | 1037 | shared-guard | `{layerId, geojson, tenantId}` (1041); 400 missing; 403 cross-tenant twice (body + stored doc) (1049–1060); **updates** `imported_geojson/{layerId}` with `status/featureCount/processedAt` via `.update()` — will throw `not-found` for a non-existent doc (1065). `{success, message:'Successfully processed N features.'}`. |
| POST | `/api/recompute-tiles` | 1078 | shared-guard | `{tenantId, dataCollection}`; 403 cross-tenant. **Explicitly a simulation**: comment `// In a real environment, this would call tippecanoe or a tile server API / Here we just simulate success` (1094–1095), then a `setTimeout(…, 2000)` writes `system_events` `{type:'TILE_RECOMPUTED', …, status:'completed'}` (1096–1106) and the response already claims `{success:true, message:'Tile recomputation triggered successfully.'}` (1108). No limiter. |
| POST | `/api/property/context/enrich` | 3457 | **none** | `{propertyId, lat, lng, categories, radius=1000}` (3461). Reads/writes `propertyEnrichment/{propertyId \|\| `${lat}_${lng}`}`. **Returns and persists fabricated constants**: comment `// Mocking for now, in real app would trigger parallel fetches` with `nearbyPoiCount: 0, accessibilityScore: 85` (3483–3491), then `.set()` into Firestore (3494). 7-day freshness gate on the cache read (3470). Anonymous callers can write arbitrary docs into `propertyEnrichment`. |
| POST | `/api/context/property-dossier` | 3508 | **none** | `{erfNumber, coordinates[lon,lat], address, suburb, zoningCode, marketValuationZar}` (3510). 400 chain: non-array/length (3512), non-finite `SpatialBoundaryFailure` (3521), Null-Island `SpatialThresholdFailure` (3528), range (3533). Delegates to `propertySpatialContextService.assemblePropertyDossier` (3539). Sets `x-capewise-provenance: verified-multi-provider` (3549). 500 `err.message`. |
| GET | `/api/context/weather` | 3559 | **none** | query `lat`, `lon` (note: **`lon`, not `lng`**); 400 invalid/range (3564), 400 Null-Island (3568); upstream `api.open-meteo.com/v1/forecast` (3572), **no timeout**; passes through upstream status (3576); raw Open-Meteo body returned; 500 `err.message`. |
| GET | `/api/context/air-quality` | 3588 | **none** | query `lat`,`lon`; 400/400 guards (3593/3596); Open-Meteo CAMS `air-quality-api.open-meteo.com` (3605) + optional OpenAQ using `OPENAQ_API_KEY` (3612–3630) with a 24 h staleness cut-off; **503** structured `{status:'unavailable', reason:'timeout', provider:'open-meteo-air-quality', message, tier:1, retrievedAt}` (3715). No limiter → unauthenticated paid-API bridge. |
| GET | `/api/context/fires` | 3719 | **none** | no params; uses `FIRMS_MAP_KEY`; **200 `{status:'unavailable'…}`-style envelope when key missing** (3722 region), non-OK → **200 `{type:'FeatureCollection', features:[]}`** (3729 region); returns NASA FIRMS GeoJSON `FeatureCollection`; 500 `{error, features:[]}`. |
| GET | `/api/context/seismic` | 3786 | **none** | no params; USGS `earthquake.usgs.gov`; non-OK → `res.status(response.status){error:'USGS feed unreachable', features:[]}`; 500 `{error, features:[]}`. |
| GET | `/api/context/earth-observation` | 3820 | **none** | query coordinates; 400 guards; delegates `stacSentinelProvider`; error path re-throws provider status (3841 region). |
| POST | `/api/context/earth-observation` | 3851 | **none** | `{coordinates}` (3854); 400 chain for non-array / non-finite / Null-Island / range (3857–3878 region); provider envelope returned. |
| (removed) | `POST /api/seed` | note at 5214–5219 | – | Deleted. Header comment records it was an unauthenticated handler minting a hardcoded super_admin, writing generated passwords to disk and logging them; replacement is env-gated `/api/auth/seed-if-empty`. |

### 2.19 Route aliases and duplicates (inventory)
- `/api/dev-login` ≡ `/api/auth/dev-login` (1032–1033, same `devLoginHandler`).
- `/api/impersonate` ≡ `/api/auth/impersonate` (7992–7993, same `impersonateHandler`).
- `/api/stop-impersonation` ≡ `/api/auth/stop-impersonation` (7418–7419, same `stopImpersonationHandler`).
- `/api/mcp/message` ≡ `/api/mcp/messages` (5211–5212, same `handleMcpPost`) — but `SSEServerTransport` is constructed with the plural path only (5172).
- `/api/earth-engine/tiles/:layerOrYear/...` and `/:layerId/...` are two patterns on one registration (5282).
- `/api/planning/*` (10 routes) + `/api/valuation/*` (2) + `/api/planning/dossier/verify` (1) = **13 planning-domain routes**, all sharing `planningLimiter` + `resolvePlanningTenant` + `planningError`.

---

## 3. Middleware, ordering, and cross-cutting contracts

### 3.1 Registration order (FACT, the only 7 `app.use` calls)
1. `app.use(compression({ filter: shouldCompress }))` — `server.ts:288` (registered before every route; comment at 271–277 explains the "FIRST" intent).
2. `app.use('/api', cors({...}))` — `server.ts:625` (scoped to `/api` only).
3. `app.use(express.json())` — `server.ts:635` — **no `limit` option → Express 5 default 100 kB for JSON bodies**.
4. `app.use(express.urlencoded({ extended: true, limit: '10mb' }))` — `server.ts:636`.
5. (dev only) `app.use(vite.middlewares)` — `server.ts:8006`.
6. (prod only) `app.use('/assets', express.static(dist/assets, {maxAge:'1y', immutable:true, fallthrough:false}))` — `server.ts:8018`.
7. (prod only) `app.use(express.static(dist, {index:false, fallthrough:true}))` — `server.ts:8025`.

**Absent**: `helmet` or any security-headers middleware; any request-logging middleware (morgan/pino/winston — none in `package.json`; 169 raw `console.*` calls in `server.ts`); any global rate limiter; any body-size route override; any 4-arg error handler; any `/api` 404 handler. **There is no `app.use((err, req, res, next) …)` anywhere** (FACT: the only `next)` occurrences in the file are at 485/495/503/513 inside `adminRequireRole`/`requireAuth`).

Consequence (INFERRED from Express 5 semantics + `server.ts:626-629`): the CORS guard calls `callback(new Error('CORS origin blocked: <origin>'))`; with no custom error handler Express's default emits an HTML `500` — so blocked origins get an inconsistent non-JSON response, outside the documented `{code,message}` contract.

### 3.2 Payload bounds
| Boundary | Value | Cite |
|---|---|---|
| JSON body | Express default **100 kB** (implicit) | `server.ts:635` |
| urlencoded body | **10 MB** | `server.ts:636` |
| multipart / raw | **not configured at all** → uploads cannot reach this server via body | absence of any `express.raw`/`express.text`/multer |
| Gemini `parseQuery.query` | ≤2000 chars | 1379 |
| Gemini `chat.message` | ≤4000 chars | 1383 |
| agent `query` / gisAgent `query` | ≤2000 chars → **413** `PAYLOAD_TOO_LARGE` | 4884–4886 / 4752–4754 |
| planning `params` | ≤20 000 chars JSON → **413** | 6203–6205 |
| planning ids / text | `PLANNING_ID_RE` ≤128; `sanitizeAgentText` default 2000, per-field caps 30–160 | 5943–5949, 6009 |
| Azure `blobPath` | ≤1024, must start `users/{uid}/`, no `..` | 5534 |
| Azure `contentType` | ≤255 | 5584 |
| proxy upstream cache | bodies < 5 000 000 bytes are cached | 779 |
| static thumbnail | width 300–1200, height 200–800, label ≤64 printable ASCII | 2784–2792 |
| `x-tenant-id`/`x-user-id`/`x-user-role` | 128/128/32 char slices | 5966–5968 |

The 100 kB JSON default vs. 10 MB urlencoded asymmetry is almost certainly unintended (INFERRED): `/api/process-geojson` accepts a full `geojson` object in a JSON body (`1041`) and will fail at ~100 kB, while `/api/proxy` POSTs parsed as urlencoded get 10 MB.

### 3.3 CORS origin policy (FACT `server.ts:611-634`)
Allowlist (11 literals + env extension):
`https://capewise-fd-dev.web.app`, `https://capewise-fd-dev.firebaseapp.com`, `http://localhost:5173`, `http://localhost:5000`, `http://localhost:3000`, `http://127.0.0.1:3000`, `http://localhost:3005`, `http://127.0.0.1:3005`, `http://localhost:3100`, `http://127.0.0.1:3100`, `http://127.0.0.1:5173`, plus `process.env.CORS_ORIGINS` comma-split (623).
- Null/absent `Origin` is **allowed** (627) — non-browser clients are never constrained by this.
- Methods: `GET, POST, PUT, DELETE, OPTIONS, PATCH` (630) — **PUT and PATCH are advertised but no route in `server.ts` registers either verb** (FACT: `app.put(` / `app.patch(` counts = 0).
- Allowed headers: `Content-Type, Authorization, x-tenant-id, x-user-role, x-user-id, x-requested-with` (631). Notably **absent** while actually consumed: `x-trace-id` (2099/2430), `x-capewise-api-key` (5135), `x-places-fixture` (2197/2445), `Last-Event-ID` (4967), `Accept`/`Cache-Control`. Cross-origin clients cannot use them (INFERRED from cors behaviour).
- `credentials: true`, `maxAge: 3600` (632–633).
- Scope: `/api` only — SPA/static responses get no CORS headers at all.

### 3.4 Rate limiting inventory (all `rateLimit({...})`, FACT)
| Name | Line | Window | Max | Body on limit | `trustProxy:false` | Applied to |
|------|------|--------|-----|---------------|--------------------|-----------|
| `impersonateLimiter` | 244 | 15 min | 200 | `{error:'Too many impersonation requests…'}` | yes | check-user-exists, impersonate ×2, stop-impersonation ×2, firebase-auth-users, user-mismatch-report, fix-user-mismatch, sync-user-roles (9 registrations) |
| `geminiLimiter` | 254 | 15 min | 60 | `{error, isQuotaExceeded:true}` | yes | `/api/gemini` only |
| `devLoginLimiter` | 962 | 15 min | 20 | `{error:'Too many dev-login attempts…'}` + `standardHeaders` | no | `/api/auth/dev-login`, `/api/dev-login` |
| `mapsLimiter` | 2000 | **1 min** | 100 | `{error:'Too many requests to Google Maps proxy.'}` | yes | 21 registrations (all `/api/places/*`, `/api/streetview/*`, `/api/maps/*`, `/api/map/static-thumbnail`, `/api/property/streetview-availability`, `/api/gisAgent`) |
| `azureStorageLimiter` | 5509 | 15 min | 200 | `{error:'Too many storage requests…'}` | yes | `/api/storage/azure/sas`, `/api/storage/azure/blob` |
| `planningLimiter` | 5936 | 1 min | 60 | `{success:false, error, code:'RATE_LIMITED'}` | yes | 13 `/api/planning` + `/api/valuation` registrations |
| `devSeedLimiter` | 3226 | 15 min | 5 | `{error:'Too many bootstrap attempts…'}` + `standardHeaders` | no | `/api/auth/seed-if-empty` |

**Unlimited** (FACT, by absence of any limiter in the registration line): `/api/proxy`, `/api/cct-cadastre`, `/api/health`, `/api/search`, `/api/spatial-analyze`, `/api/auth/status`, `/api/property/context/enrich`, all 7 `/api/context/*`, `/api/map/style-config`, `/api/property/enrichment/:propertyId`, all 3 `/api/tiles/*`, `/api/layers/udz`, `/api/agent/run`, `/api/agent/stream`, all 3 `/api/mcp/*`, all 3 `/api/earth-engine/*`, both `/api/analytics/*`, all 8 `/api/db/*`, `/api/register-tenant`, `/api/workspaces`, `/api/onboard`, `/api/invite/validate`, `/api/add-member`, `/api/validateAccess`, `/api/user/permissions`, `/api/process-geojson`, `/api/recompute-tiles`, and all 4 `/api/admin/{create-user,invite,force-password-reset,auth-diagnostics}`.

Additional application-level quota/throttle mechanisms: tenant daily Gemini cap 50/50 → 429 (`server.ts:1748–1766`); `CommunityMappingService.checkSubmitRate` (`src/services/planning/CommunityMappingService.ts:71,183`); per-category request budget `MAX_CATEGORY_REQUEST_BUDGET` → `budget_exceeded` 400 (`server.ts:2168–2174`).

`trustProxy` conflict (FACT): `app.set('trust proxy', 1)` at `server.ts:270`, while every limiter sets `validate:{trustProxy:false, forwardedHeader:false}` (248–251 etc.). INFERRED consequence: `express-rate-limit` treats each Azure App Service front-end IP as one key (or warns/refuses depending on mode), so per-user limits collapse to per-Pod limits behind the proxy.

### 3.5 Auth architecture (facts)
- Two guard factories, both rebuilt per request so `adminApp`/`getDb()` are read at call time: `adminRequireRole(roles)` (`server.ts:484-497`) and `requireAuth()` (`502-515`). Both 500 `{error:'Firebase Admin not initialized'}` when Admin/Firestore are absent (488, 506) — i.e. **guards fail closed but with 500, not 503**.
- `src/server/authGuard.ts`: `extractBearerToken` regex `/^Bearer\s+(\S+)$/i` (85); `createRequireAuth` → 401 `{error:'missing bearer token'}` (94) / 401 `{error:'invalid or expired token'}` (101) / attaches `req.auth={decodedToken,identity}` (105) / `next(err)` on resolver failure → 500 (108); `createRequireRole` → 403 `{error:'insufficient role'}` unless `identity.isSuperAdmin` or role ∈ allowlist (126-128).
- `resolveRequesterIdentity` (`server.ts:394-478`) precedence: (1) server-minted custom claims via `auth().getUser(uid)` (409-424); (2) ID-token claims `role`/`tenantId` (428-439); (3) profile fallback scanning `users` then `user_profiles` — fills gaps only, never overrides (448-468). Normalises legacy `superadmin`→`super_admin` (470). `isTenantAdmin` also true for `owner` (476). Deny-by-default: no role ⇒ `role:null` ⇒ no privilege (392, 471). Email never consulted (385-387).
- `/api/search` uses the third path `enforceSearchAccess` (`authGuard.ts:148-171`) rather than middleware, plus inline identity attachment (1146–1148).
- **Four routes still use hand-rolled inline verification instead of the shared guard**: `/api/gemini` (chat/insights 1392–1402; areaSummary 1496–1505), `/api/spatial-analyze` (1899–1906), `/api/db/property-notes/:noteId` DELETE (5704–5711), `/api/planning/*` via `resolvePlanningTenant` (5965–6008) and `/api/places/*` (2179–2193, 2497–2503). Two of these (`onboard` 7004, `delete note` 5711) read role off the raw ID-token claim, bypassing the profile fallback.

### 3.6 Upstream fetch timeouts (measured)
36 `fetch(` call sites in `server.ts`. **Exactly one has a timeout**: `server.ts:838-839` — `AbortController` + 6000 ms, inside `/api/cct-cadastre`. `/api/context/air-quality` produces a `reason:'timeout'` 503 body (`3715`) — INFERRED to come from an internal `Promise.race`, not a signal-bound fetch. `/api/proxy` has retry-with-backoff (732–751) but **no abort/timeout**, as do the Gemini calls, all Google Maps Platform calls, Open-Meteo/USGS/FIRMS/OpenAQ, Overpass, STAC, the BigQuery path, the WCG hydration fetch (4654), and the `/api/planning/parcel/:id/potential` route's own 15 s `Promise.race` (6056) which is a response deadline, not an abort. This directly contradicts the repo's own `AGENTS.md §9 §A` baseline ("timeouts on all upstream fetches").

### 3.7 Build / run: dev vs prod
- **Dev**: `npm run dev` = `tsx server.ts` (`package.json:7`). Single process on `PORT||3000` (`server.ts:289`), Vite mounted as **middleware** (`middlewareMode:true`, `appType:'spa'`, `hmr:{server:httpServer}`) at 7996–8006, attached to the same `http.Server` (comment 89–90). One Express process — no second server.
- **Prod**: `npm run build` = `vite build && esbuild server.ts --bundle --platform=node --format=cjs --external:vite --sourcemap --define:import.meta.env=process.env --outfile=dist/server.cjs` (`package.json:8`); `npm run start` = `NODE_ENV=production node dist/server.cjs` (`package.json:9`). `server.ts:1-4` self-detects production from a `__filename` ending in `.cjs`.
- Prod static/SPA: `/assets` immutable 1 y with `fallthrough:false` (8018–8022), root static `index:false` (8025–8028), dev-asset block returning 403 (8031–8034), SPA fallback (8037–8049).
- Listen: `httpServer.listen(PORT, "0.0.0.0", …)` (8052); `startServer().catch(... process.exit(1))` (8057–8060).
- `vite.config.ts` server block: HMR `clientPort` from `CLIENT_PORT` else **3000** (227), `timeout:120000`, `DISABLE_HMR` switch; `server.watch.usePolling` with a 19-entry `ignored` list (228–251); `define:{'process.env.GOOGLE_MAPS_PLATFORM_KEY': …}` **bakes a server-side key name into the client bundle** (219); `proxy` `/api/cct-cadastre` → `https://citymaps.capetown.gov.za` and `/api` → `http://localhost:3000` (252–258).
- `src/utils/apiConfig.ts`: browser-side `window.fetch` **and** `XMLHttpRequest.prototype.open` monkey-patches rewriting any `/api/` path to `VITE_API_BASE_URL` when the page origin is not localhost/127.0.0.1/`[::1]` (`apiConfig.ts:53-62`, 81–142). Installed once at bootstrap (`interceptorInstalled`, 77-79). XHR patch was added specifically because MapLibre tiles use XHR (comment 118–123).

---

## 4. Partially implemented / stubs / scaffolded-but-unwired

1. **`/api/recompute-tiles` — declared simulation.** Comment `// In a real environment, this would call tippecanoe or a tile server API / Here we just simulate success` (`server.ts:1094-1095`); responds `success:true` before any work; the only effect is a `system_events` doc written 2 s later (`1096-1106`).
2. **`/api/tiles/traffic/:z/:x/:y` — permanent 1×1 PNG stub** (`server.ts:4485-4489`). No traffic source, no unavailability flag in the response (unlike `/api/maps/solar`).
3. **`/api/property/context/enrich` — mock constants presented as data.** `nearbyPoiCount: 0, accessibilityScore: 85` under comment `// Mocking for now, in real app would trigger parallel fetches`, and persisted to Firestore (`server.ts:3483-3494`).
4. **`/api/analytics/area-summary` terrain — deliberate honest stub.** Both branches of the `GOOGLE_EARTH_ENGINE_API` check return identical `"Unavailable — Earth Engine terrain computation not implemented"` + `provenance:'earth-engine-not-implemented'`; the `if (eeApiKey)` branch is dead code (`server.ts:5331-5345`).
5. **`/api/analytics/bigquery` — simulator mode returns 8 fabricated OSM rows** as the primary response when credentials are absent (`server.ts:5431-5459`), and 1–2 fabricated rows on client-init failure (`5467-5474`) or query failure (`5489-5498`). Mitigated only by the `simulated:true` flag in the body.
6. **`/api/valuation/anomaly-scan` — 7 hardcoded fabricated parcels + hardcoded 21.5 % suburb median growth**, no `simulated`/provenance field in the response (`server.ts:6569-6579`).
7. **`/api/plan­ning/participatory/submissions` — persistence is an in-process static array** `private static submissionsStore: ParticipatorySubmission[] = [ … ]` pre-seeded with 3 demo rows under `tenantId:'capewise-default'` (`src/services/planning/CommunityMappingService.ts:119-152`, `166-198`). Lost on restart, not shared across instances, and `getSubmissions` defaults to `tenantId='capewise-default'` (`166`).
8. **Dossier ledger `/api/planning/dossier/verify/:sha256` — in-memory `Map` ledger** (`server.ts:6226` `DOSSIER_VERIFICATION_LEDGER = new Map()`), no Firestore/Postgres backing. INFERRED: "cryptographically attested" dossiers report `status:'unregistered'` on every other server instance and after every deploy.
9. **`/api/analytics/parcel-salt` — client fully wired, server route does not exist.** Constant `PARCEL_SALT_ENDPOINT = '/api/analytics/parcel-salt'` (`src/types/analytics.ts:101`), real `fetch(resolveApiUrl(PARCEL_SALT_ENDPOINT), …)` (`src/services/analytics/parcelHashSalt.ts:136`), consumed by `ga4AnalyticsHelper.ts:56`. Not present in the 98 registered paths. POPIA salted parcel-linkage therefore cannot work in production.
10. **`src/backend/searchApi.ts` is 50 % orphaned.** `searchProperties` is imported (`server.ts:198`) but reachable only behind `SEARCH_DELEGATE === 'true'` **and** a tenant scope (`1231-1239`); the default path uses the server's own inline Algolia implementation (`1313-1351`). `autocompleteProperties` is exported (`src/backend/searchApi.ts:138`) and referenced **only by a test** (`scripts/search-authorization.test.ts:47,161-170`) — no route registers it.
11. **`src/backend/vectorTiles.ts` (`generateVectorTiles`, `getTilePbf`) and `src/backend/indexingTrigger.ts` (`indexPropertyTrigger`) are not imported by `server.ts`** (FACT: `server.ts` imports only `./src/backend/searchApi.ts`, line 198). The tile routes re-implement geojson-vt inline (`4605`, `4722`).
12. **`src/server/functions/seedDatabase.ts` — privileged handler exists but is never mounted.** `export const seedDatabase = onRequest({ cors: true }, …)` (`:111`); `functions/src/index.ts` exports only `onPropertyCreated, onPropertyUpdated, gisAgent, validateInviteCode` (`:80-82`), and `functions/lib/` contains no `seedDatabase.js` (FACT `ls functions/lib`). It carries a fallback bootstrap secret literal (`:114`) and writes credential artifacts to disk (`:244`, `credentials_export.md`; file contents not opened). Only `resolveSeedPasswords`/`cryptoRandomPassword` are consumed (`scripts/seed.ts:92`).
13. **`POST /api/seed` is deleted** with an explanatory note (`server.ts:5214-5219`); a stale client-side comment still points at it (`src/pages/app/TenantUsersPage.tsx:42`).
14. **`/api/map/style-config` ignores its only input.** `req.query.tenantId` is read at `3896` and never used; the response is one static palette for every caller.
15. **`/api/gisAgent` is a fire-and-forget async job with no result endpoint.** It creates `gis_reports/{id}` and returns `{reportId}` (`4768`), but no `/api/*` GET exists for `gis_reports`; the client must poll Firestore directly (INFERRED from the absence in the 98-path inventory).
16. **`/api/maps/routes` is misnamed** — it calls the Routes API *Route Matrix* method (`server.ts:4443`), not `directions:computeRouteDirections`.
17. **`agent-core` tool-egress `tool.egress` is declarative only.** Hosts declared: `solar.googleapis.com` (`src/agent-core/tools/envSolar.ts:64`), `services6.arcgis.com` (`cctFeatureTools.ts:142,189,235`), `earth-search.aws.element84.com` + `planetarycomputer.microsoft.com` (`stacSentinelNdvi.ts:95`), `nominatim.openstreetmap.org` (`osmGeocoder.ts:253`), `places.googleapis.com` (`neighborhoodProfile.ts:156`), plus overpass/open-meteo/sars references in tool sources. **No enforcement code found in `src/agent-core/index.ts` / `loop.ts`** (FACT: `grep -nE "egress|allowlist" src/agent-core/index.ts src/agent-core/loop.ts` returned no match). Consequently `places.googleapis.com`, `solar.googleapis.com` and `earthengine.googleapis.com` are reachable by tools but absent from the `/api/proxy` allowlist, so `AGENTS.md §13`'s "one contract, two locations" claim is **not actually a single contract** — see §6.
18. **`traceId` is a local convention, not a request-context contract.** `ctx.traceId` exists for the agent engine (`server.ts:4918`, `5105`) but is generated per-call and never returned to the client on `/api/agent/run`. `x-trace-id` is only honoured by the 2 `/api/places/*` routes (`2099`, `2430`) and echoed as a header (`2242`, `2267`, `2407`). No tracing middleware, no correlation on the other ~96 routes.

---

## 5. Risks & weaknesses (ranked)

### R1 — Unauthenticated mutating / cost-bearing endpoints (explicit task flag)
Mutating POST/DELETE with **no authentication** (FACT, gate column §2):
- `POST /api/property/context/enrich` (3457) — writes arbitrary docs into `propertyEnrichment` and returns fabricated `accessibilityScore: 85`.
- `POST /api/gisAgent` (4745) — creates `gis_reports` rows with a client-supplied `userId` and spends Gemini quota. Only `mapsLimiter` (100/min/IP).
- `POST /api/analytics/bigquery` (5419) — **executes client-authored SQL against the project's BigQuery** (see R2).
- `POST /api/analytics/area-summary` (5319) — runs a real BigQuery job per request, unlimited.
- `ALL /api/proxy` (647) and `ALL /api/cct-cadastre` (824) — unlimited anonymous relay off the server's IP to 17 external hosts.
- `POST /api/valuation/anomaly-scan` (6562), `POST /api/valuation/appeal/generate-packet` (6634) — never call `resolvePlanningTenant`; produce ZAR figures + PDFs.
- `POST /api/admin/bootstrap` (2851) — **creates Firebase Auth accounts and sets `super_admin` custom claims**, gated only by a shared secret in the JSON body. **Superseded by VQ-002:** the route now also requires an ID token + admin role and is rate-limited (see §2 table).
- `DELETE /api/db/property-notes/:noteId` (5701) — not "unauthenticated" but bypasses the shared guard (inline `verifyIdToken` + raw claim read).
Read-side cross-tenant exposure without any auth: `GET /api/tiles/properties/…` (4492), `GET /api/tiles/:layerId/…` (4680), `GET /api/property/enrichment/:propertyId` (4465).

### R2 — Client-authored SQL to BigQuery, unauthenticated
`POST /api/analytics/bigquery` takes `{query, params}` (`5420`) and calls `bqClient.createQueryJob({ query, params })` (`5483`). The `query` string itself is entirely caller-controlled. No auth, no rate limit, no project/dataset allowlist, no read-only flag, no `maximumBytesBilled`. INFERRED impact: arbitrary query execution billed to the CapeWise GCP project and reads of any public dataset the project can see, plus `err.message` disclosure in the fallback body (`5497`).

### R3 — SQL string interpolation of an unvalidated array in `area-summary`
`if (!bbox || bbox.length !== 4)` (`5322`) is the only check; `bbox[0..3]` are interpolated into `ST_GEOGPOINT(${bbox[0]}, ${bbox[1]})` etc. (`5358-5362`). Elements are never confirmed numeric (contrast `spatial-analyze`, which *does* validate types at `1923-1925`). INFERRED: string elements pass through `Number`-free interpolation → BigQuery SQL injection reachable by an anonymous caller.

### R4 — Tenant-scope spoofing on the neighborhood/search family
`/api/places/nearbySearch` (`2177–2193`) and `/api/places/details/:placeId` (`2490–2503`) start at `tenantId='default'`, set it from the verified token if verification succeeds, **swallow the verification error** (`2187-2189` "Token verification non-fatal for local dev"), then unconditionally let `x-tenant-id` overwrite it (`2191-2193`, `2502-2503`). That `tenantId` is the **Firestore cache-partition key** (`2256` `tenant_${tenantId}_parcel_…`, `2508` `tenant_${tenantId}_place_details_…`) and is persisted as a `tenantId` field on the cache doc (`2290`). INFERRED: any caller can read/overwrite another tenant's cached neighborhood results by setting one header, and can force cache misses into paid Google Places calls. This is the only place where the documented "tenant isolation triangle" is broken by header precedence over claims. Note the contrast with `resolvePlanningTenant`, which *does* 403 on mismatch (`5997-6000`) — the two patterns diverge.

### R5 — Cross-tenant leakage through unauthenticated vector tiles
`GET /api/tiles/properties/:z/:x/:y.pbf` (`4492`) reads the **entire `property_data` collection with no filter and no limit** (`4509`) plus `erfs` capped only at 500 (`4552`), embeds `tenantId` into every tile feature's properties (`4525`, `4541`), sets `Cache-Control: public, max-age=300` (`4497`) and serves it to anonymous callers. `GET /api/tiles/:layerId/:z/:x/:y.pbf` (`4680`) reads `imported_geojson/{layerId}` (`4694`) — a tenant-owned collection written via `/api/process-geojson`, which *is* tenant-checked on write (`1049-1060`) — with **no tenant check on read**. INFERRED: tenant-private imported layers and tenant-stamped valuation attributes are disclosed and CDN-cacheable.

### R6 — Privilege-escalation paths in the self-service family
- `POST /api/register-tenant` (`5825`): any authenticated user, including `standard_user`, obtains `role:'tenant_admin'` custom claims (`5850`) plus a minted `customToken` (`5866`). This contradicts `AGENTS.md §6` "no write-escalation of own roles" (INFERRED from the code + that policy).
- `POST /api/onboard` (`6984`): `targetRole = isSuper ? … : (decodedToken.role || role || 'tenant_admin')` (`7011`) — when the caller carries **no** role claim, the body-supplied `role` is used, and `tenant_admin` is not restricted (only `super_admin` is, at `7007`). It also `batch.set(..., {merge:true})` into `tenants/{tenantId}` for an arbitrary caller-chosen `tenantId` (`7019-7025`).
- `POST /api/invite/validate` (`7086`): two hardcoded backdoor invite codes are auto-seeded on first use, one granting `tenant_admin` in `tenant_primary` (`7108-7136`).
- `POST /api/add-member` (`7235`): role allowlist is a **5-member superset** including `owner` and `superadmin` (`7258`), whereas `admin/create-user` and `admin/invite` allow only 3 (`3317`, `3378`). `owner` is treated as tenant-admin-equivalent by the resolver (`476`) but collapses to `standard_user` in planning (`5960`) — the same string means different privilege in different subsystems (INFERRED).
- `GET /api/admin/auth-diagnostics` returns a raw caught error object per probed account (`2932`) — error-shape leak past the super_admin gate.

### R7 — Public cryptographic-verifier disclosure
`GET /api/planning/dossier/verify/:sha256` (`6514`) is anonymous and accepts a **prefix match of ≥8 hex chars** (`6517-6530`), then returns the matched record's entire `metadata` (`6550`) — which is the dossier's canonical parcel/valuation/owner-adjacent object. INFERRED: 8 hex chars = 32 bits; the prefix rule turns verification into an enumeration oracle, on top of the in-memory durability gap (#8 in §4).

### R8 — Secret/PII material in tracked source
- Real personal email + three Firebase UIDs hardcoded as an expected-users list (`server.ts:2921-2925`).
- Hardcoded MCP dev key literal `cw-dev-mcp-key-2026` (`server.ts:5140`) — and the non-production branch admits requests with **no** credential at all (`5138-5139`), so any staging/pre-prod process running with `NODE_ENV !== 'production'` exposes the MCP tool suite unauthenticated.
- Fallback secret literal in `src/server/functions/seedDatabase.ts:114` (`ADMIN_BOOTSTRAP_SECRET || <literal>`).
- `cryptoRandomBytes(32)` temp password generated and immediately discarded (`server.ts:7273`) — the account is then unreachable by password; `requiresPasswordSetup:true` is the only signal (`7301`).
- `/api/admin/bootstrap` compares the shared secret with `!==` (`2863`) — timing-unsafe (INFERRED), and returns a live `generatePasswordResetLink` value to the caller (`2906-2908`). **Superseded by VQ-002:** the comparison is now SHA-256 + `timingSafeEqual` (`2803-2811`); the reset link is still returned.
- `AGENTS.md §5`'s own claim that `verifyOrProvisionUser` "still contains hard-coded legacy passwords" is **no longer true** — see §6 D6.
- `server.ts:571` logs `saKey.trim().substring(0, 15)` on parse failure — first 15 chars of a service-account key string to stdout. Flagged as a handling concern; no value reproduced here.

### R9 — Error-contract inconsistency and information leakage
Six mutually incompatible shapes coexist (FACT):
1. `{error}` only — the majority (`500 {error:'Firebase Admin not initialized'}`, `res.status(500).json({error: err.message})`).
2. `{error, features:[], fallback:true}` — proxy family (`686`, `764`, `794`, `802`, `812`, `854`, `861`, `868`).
3. `{success:false, error, code}` — planning family (`5957`).
4. `NeighborhoodErrorResponse {error, code, statusCode, traceId}` — `/api/places/*` (`2120-2125`).
5. `{code, error, message}` — agent family (`4882`, `4926`, `5160`).
6. `{status:'unavailable', reason, provider, message, tier, retrievedAt}` — context family (`3715`).
`AGENTS.md §9 §J` prescribes a structured `{code, message}` contract; only shape (3)/(5) partially match. Additionally **~30 handlers echo `err.message` to the client** (examples: `1074`, `1891` incl. `details`, `1995`, `2089`, `2619`, `3028`, `3357`, `3420`, `3453`, `3500`, `3553`, `3715`, `4187`, `4477`, `4623`, `5215`, `5314`, `5413`, `5497`, `5649`, `5668`, `5696`, `5726`, `5773`, `5871`, `7082`, `7305`, `7414`, `7439`, `7988`) while `AGENTS.md §9 §J` requires server-only stack traces. Raw `err.stack` is also logged for two of them (`5870`, `7304`) — acceptable — but `/api/gisAgent` persists `err.message` **into Firestore** (`4871`).

### R10 — Availability / resource-exhaustion
- No global rate limiter and no request timeout (`httpServer` has no `headersTimeout`/`requestTimeout`/`keepAliveTimeout` configured; FACT: only `listen` at 8052).
- `/api/agent/stream` holds sockets open with a 15 s heartbeat (`4991`) and an unbounded `events[]` array per session (`5074`) with **no cap on events, bytes, or concurrent sessions** — only a 5-minute prune triggered lazily on new runs (`4949-4956`). Unauthenticated (`4958`). INFERRED: trivial memory/socket exhaustion.
- `/api/mcp/sse` accumulates transports in a `Map` removed only on `req.close` (`5179`) — a client that never closes leaks.
- In-process caches are unbounded except `proxyLruCache` (`644`): `googleMapsSessionCache` (`265`), `tileCache` (`4490`, evicted only by per-key `setTimeout`), `DOSSIER_VERIFICATION_LEDGER` (`6226`), `submitThrottle` (`CommunityMappingService.ts:71`).
- `/api/search` can issue `db.collection('erfs').get()` with no limit (`1266`) and degrades *from* a scoped query *to* the unscoped one on error (`1260-1264`).
- `/api/planning/*` default 60 req/min/IP with `trustProxy:false` behind App Service (see §3.4) may apply limits to the wrong key.

### R11 — Response-status semantics that defeat clients and monitoring
`/api/proxy`, `/api/cct-cadastre`, `/api/gemini`, `/api/spatial-analyze`, `/api/maps/session`, `/api/context/fires`, `/api/analytics/bigquery`, `/api/planning/dossier/verify` all return **HTTP 200 for failures** with a `fallback:true`/`simulated:true` body (`686`/`764`/`794`/`802`/`812`, `854`, `1417`, `1912`, `5454`, `6533` is the exception at 404). INFERRED: HTTP-level error-rate alerting and the `x-capewise-cache` signal cannot distinguish a dead upstream from a healthy response; `/api/health` (`877`) never checks any dependency, so liveness is reported while every upstream is down.

### R16 — Unknown parcel IDs silently resolve to parcel #1
`resolvePlanningParcel` (`server.ts:6012-6018`) falls through to `|| CADASTRE_PARCELS_STORE[0]` (`6017`) when nothing matches. INFERRED: every unrecognised `:id` on `/api/planning/parcel/:id/{pre-screen,potential}`, `/accessibility/:id`, `/resilience/:id` returns the *first seeded record's* attributes with no "not found" signal — a wrong-answer failure mode rather than a 404. `CADASTRE_PARCELS_STORE` is a static Tier-2 seed array (`src/source_connectors/cctOpenDataClient.ts:208`), so planning results are computed against fixture data, not live cadastre, despite `getProvincialCadastreGeoJson`'s live hydration path (`server.ts:4651-4678`).

### R17 — Proxy follows upstream redirects after the allowlist check
`grep -n "redirect" server.ts` → **no matches**: neither `/api/proxy` (`server.ts:692-699`) nor `/api/cct-cadastre` (`840-847`) sets `redirect:'manual'`. Node `fetch` defaults to following redirects, and the hostname allowlist is evaluated only on the caller-supplied URL (`663-687`). INFERRED: an allowlisted host that 302s to an internal or non-allowlisted target gets proxied anyway (residual SSRF past the 2026-09-04 hardening noted at `server.ts:75-77`).

### R18 — Service-account key prefix written to stdout
`server.ts:571`: `console.log("[INIT] Key hint (first 15 chars):", saKey.trim().substring(0, 15))` on `FIREBASE_SERVICE_ACCOUNT_KEY` parse failure. Only the leading 15 chars of a JSON SA key (typically `"{"type":"service","` — low sensitivity) but it is credential-derived material in logs; `AGENTS.md §6` forbids logging raw personal/credential material. Reported as a handling concern; no value reproduced.

### R12 — Unvalidated identifiers reaching upstream URLs
`/api/earth-engine/tiles/:layerOrYear/...` interpolates `mapId`, `z`, `x`, `y` into a keyed Google URL with no validation (`5297-5304`). `/api/maps/tiles/:session/:z/:x/:y` interpolates all four (`3978`). `/api/proxy` takes a full URL but does block credentials in it (`688`) and does enforce the host allowlist (`684`); it does **not** block private/link-local IPs or non-http(s) schemes beyond what `new URL()` + the hostname comparison gives — INFERRED residual SSRF risk if any allowlisted host resolves internally or if a redirect is followed (Node `fetch` follows redirects by default and the allowlist is checked only on the *initial* URL, `663-687`).

### R13 — Full-body spread into services
`POST /api/planning/participatory/submissions` passes `{...req.body, tenantId}` to the service (`6154-6157`) — mass assignment is only bounded by the service's own validator. Same class: `/api/planning/agent/execute` forwards arbitrary `toolName` (`6207`).

### R14 — Missing security headers / transport hardening
No `helmet`, no CSP, no `X-Content-Type-Options`, no HSTS, no `Referrer-Policy`, no frame controls anywhere in `server.ts` (FACT: grep for helmet/morgan/pino/winston in `package.json` → only `body-parser` at `138`). `app.listen` binds `0.0.0.0` (`8052`) with no TLS termination assumption documented in-file.

### R15 — CORS/header allowlist drift
`Access-Control-Allow-Headers` (§3.3) omits four headers the server actually reads, so a cross-origin production SPA cannot legitimately send them (INFERRED). Conversely it advertises PUT/PATCH that no route handles.

---

## 6. Doc-vs-reality divergences

**D1 — `AGENTS.md §5` rate-hardcoding line numbers are stale.** Doc cites `server.ts:5991, 6114, 6397, 6480` (+ label `:6563`). Observed now: **`6276`, `6349`, `6589`, `6672`** (+ label `6755`). The violation count is unchanged (4 sites + 1 label); only the pointers rotted. (FACT: both sets compared.)

**D2 — `AGENTS.md §13` `/api/proxy` allowlist "~line 610".** Actual `allowedDomains` literal is at **`server.ts:664-682`**; `610` is inside the CORS comment. Pointer rot.

**D3 — `AGENTS.md §13` "one contract, two locations" for egress is not literally true.** `tool.egress` values include `places.googleapis.com` (`src/agent-core/tools/neighborhoodProfile.ts:156`) and `solar.googleapis.com` (`envSolar.ts:64`); **neither is in the `/api/proxy` allowlist** (`server.ts:664-682`), and no code enforces `tool.egress` (`grep` over `src/agent-core/index.ts`/`loop.ts` found no reference). Two disconnected lists, not one.

**D4 — `server.ts` header KEY ELEMENTS / CHANGE NOTES cite stale line numbers and one stale route.** Header at `server.ts:31` advertises `/api/tiles/*` and `/api/auth/*` as "key elements" (accurate) but the `DEPENDENCIES` block (`49-50`) states `cors` is "scoped to `/api/storage/` for the Firebase-hosted SPA", while the actual mount is `app.use('/api', cors(...))` (`625`) — the storage-only scoping was broadened on 2026-09-06 (the file's own note `96-97` records this) and the DEPENDENCIES line was never updated.

**D5 — `AGENTS.md §4`/`§12` "Azure App Service is the live API host; Firebase Hosting serves `dist/`" vs `firebase.json`.** `firebase.json` hosting `rewrites` contains `{"source":"/api/**","destination":"/api"}` (FACT, json read) — a rewrite to a path that is not a Cloud Function and not a Storage artifact. INFERRED: dead/misconfiguration left from the pre-Azure era; harmless only because the SPA rewrites `/api/*` client-side via `src/utils/apiConfig.ts`.

**D6 — `server.ts:163-165` (echoed into `AGENTS.md §5` area) claims "Re-provisioning helpers (`verifyOrProvisionUser`, `add-member`) still contain hard-coded legacy passwords".** Observed: `verifyOrProvisionUser` mints **no** password, with an explicit comment on both paths (`server.ts:3005-3007`, `3036`) and `createUser` calls at `3008-3013` / `3037-3042` carry no `password` field; `add-member` uses a freshly generated random password that is never stored or returned (`7273-7274`). The disclosed debt described in the header is **already remediated** — the header is now the defect.

**D7 — `AGENTS.md §1`/`§13` "runtime `nodejs24` per `firebase.json`" — confirmed** (`functions.runtime.nodejs24`), but the Express server itself is documented as Node 22 in `AGENTS.md §1` while `functions/package.json` pins `@types/node": "^26.3.0"` — a third, inconsistent Node-surface claim. (FACT for each file; the mismatch is the finding.)

**D8 — `AGENTS.md §9 §A` "timeouts on all upstream fetches".** Only 1 of 36 fetch sites has an abort timer (`server.ts:839`). (FACT §3.6.)

**D9 — `AGENTS.md §9 §J` structured `{code, message}` error contract.** Six incompatible shapes in production (§5 R9); most routes return bare `{error}` and ~30 leak `err.message`.

**D10 — `AGENTS.md §6` claims `server.ts` is the "enforcement triangle" leg agreeing with `firestore.rules`.** `resolveRequesterIdentity` reads both `users` and `user_profiles` with a claims-first ordering and documents the rules coupling (`server.ts:377-390`, `441-468`) — consistent. **But** `/api/onboard:7004` and `/api/db/property-notes DELETE:5711` decide privilege from `decodedToken.role` alone, skipping the profile fallback and the normalisation the shared resolver performs — the triangle has two ad-hoc corners (INFERRED).

**D11 — Vite dev proxy vs Express route duplication for `/api/cct-cadastre`.** `vite.config.ts:253` proxies `/api/cct-cadastre` to `https://citymaps.capetown.gov.za`, which `server.ts:816-818` documents as **dead** ("citymaps EGISViewer MapServer 57/59 is dead: 499 Token Required / 500 Service not started"). In the real dev flow the Express route (`824`) is registered before `app.use(vite.middlewares)` (`8006`), so the Vite proxy never sees those requests — INFERRED dead configuration that would misdirect traffic if someone ran `vite dev` standalone instead of `tsx server.ts`.

**D12 — `apiConfig` header claims a single-process model** ("one Express process (Vite middleware is mounted in dev; there is no second server)", `AGENTS.md §12`). Confirmed by `server.ts:7996-8006`. No divergence — recorded as a passing verification.

**D13 — `README`/docs claim `POSTGRES_URL`; not relevant to this domain except that `/api/admin/*` SQL paths use `SQL_HOST` (`7455`, `7662`, `7767` region) and never `POSTGRES_URL`** — consistent with `AGENTS.md §12` and inconsistent with README (deferred to the DB domain).

**D14 — client comment still advertises a deleted route.** `src/pages/app/TenantUsersPage.tsx:42` says "backend `POST /api/seed` was deleted for security" — accurate as history, but `scripts/` and page code that once called it must not still attempt it; no live call found in this pass.

---

## 7. Open Questions (not resolvable from the repo)

1. **Which `/api/*` routes actually serve production traffic on Azure App Service?** `server.ts` registers all 98 paths unconditionally; there is no per-environment mount list beyond `ALLOW_DEV_LOGIN`/`ALLOW_DEV_SEED` and `NODE_ENV`. A live probe of `https://capewise-fd-dev-api.azurewebsites.net/api/*` (GET only, no mutation) would settle it — not run here.
2. **Is `/api/analytics/bigquery` reachable by unauthenticated users in production?** Depends entirely on whether App Service is fronted by an auth/WAF rule outside this repo. Same for `/api/proxy`, `/api/gisAgent`, `/api/admin/bootstrap`.
3. **Does `NODE_ENV === 'production'` hold on Azure?** `server.ts:1-4` infers production from `__filename` ending `.cjs` — but `npm run start` also sets it. TBD which mechanism fires on the App Service container, because `authenticateMcp`'s dev bypass (`5138`) and `resolvePlanningTenant`'s header-trust fallback (`5977`, `5987`) both key off it. If `NODE_ENV` is unset on Azure, planning routes accept spoofed `x-user-role: super_admin` and MCP accepts unauthenticated calls. **This is the single highest-value unverified fact in this domain.**
4. **Is `SEARCH_DELEGATE` ever set in any deployment?** Only `package.json`/`.env.example` style references exist; the flag decides which of the two live search implementations answers traffic (`server.ts:1231`).
5. **Is `ALLOW_DEV_LOGIN` / `ALLOW_DEV_SEED` / `BOOTSTRAP_SEED_USERS` set anywhere besides a developer laptop?** `AGENTS.md §12` says both deployments should set the same env "or omit it everywhere" — unverifiable from the repo.
6. **Are `functions/src/{gisAgent,invite,watchlistAlerts}` actually deployed?** `firebase.json` declares `functions.source = "functions"` with `nodejs24` and a `predeploy` install, and `functions/lib` is committed-adjacent build output — but no deploy log/artifact exists in-repo, and `gisAgent` duplicates `POST /api/gisAgent`. Which of the two does the client hit?
7. **Does anything still consume the `gis_reports` documents written by `/api/gisAgent`?** No read route exists in `server.ts`; a Firestore read would be needed.
8. **What is the intended semantics of the `owner` role?** Treated as tenant-admin by the resolver (`476`) and `adminRequireRole(['tenant_admin','owner'])` (`3299`, `3361`, `3424`), but as `standard_user` by `asPlanningRole` (`5960`), and mintable only through `/api/add-member` (`7258`) — never minted by `create-user`/`invite`.
9. **Is `budgetRemainingCent: 200` (`4919`, `5106`) a real cost bound enforced by `agent-core`, or a constant?** Requires reading `src/agent-core/loop.ts` (owned by the agent-core domain).
10. **Should `/api/planning/dossier/verify/:sha256` be public at all?** It is documented as "Public … Verification API" (`6513`) but returns full dossier metadata on an 8-char prefix — deliberate design or oversight cannot be distinguished from code alone.
11. **Where does the POPIA parcel-salt feature expect its server half?** `src/services/analytics/parcelHashSalt.ts:136` calls `/api/analytics/parcel-salt`, which no file in the repo registers; no TODO/spec was located in this pass.
