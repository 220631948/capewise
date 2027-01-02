<!--
FILE: docs/engineering/domains/agent-core.md
PURPOSE: Canonical contract for the dependency-free rule-based spatial agent - engine injection,
  loop semantics, evidence tiers, tool contracts, egress enforcement, and build gates
  (AGENTS.md §13 and §14 detail layer).
CANONICAL-FOR: src/agent-core/**, server.ts (agent routes), scripts/poc6-demo.ts
LAST-VERIFIED: 2027-01-02
CHANGE NOTES:
  - 2027-01-02: Wired PostGIS async flood evaluation (flood_risk) and registered six vertical planning tool adapters (inclusionary_incentive, adaptive_reuse_feasibility, micro_developer_yield, parcel_signage_screen, industrial_siting_scorecard, social_facility_siting); total registered tools = 37.
  - 2026-12-26: Updated registered tool count to 21 (added development_pipeline and grid_capacity; upgraded stac_sentinel_ndvi to real server-side COG sampling) and inventoried direct COG egress hosts (Beyond Limits Cycle 3).
  - 2026-12-06: Updated registered tool count to 19 (added development_precedent and heritage_lookup) per Beyond Limits Cycle 2.
  - 2026-11-11: Updated §1 /api/proxy allowlist and SSRF controls to match server.ts:977-1047 (exact 20-host Set, HTTPS-only, DNS private-IP block, redirect: 'manual', 10s timeout, proxyLimiter).
  - 2026-10-02: promoted from .claude/rules/agent-core.md during instruction-system refactor; fact corrections applied
-->

# Agent Core Contracts

The rule-based spatial agent is dependency-free TypeScript under `src/agent-core/`. It is
framework-free and does not touch global `fetch` directly. It is shared by `server.ts`
(`POST /api/agent/run`) and `scripts/poc6-demo.ts`.

## Entry point and injection

`createEngine({ fetch, now, newId, parcelLookup? })` returns `{ run(nlQuery, ctx) }`. Construct
one engine per request; the tool registry is cheap and the engine is stateless.

Every dependency is injected so no Node or global assumptions leak into the package.

Run context:

```ts
ctx = { userId, tenantId, sessionId, traceId, budgetRemainingCent }
```

`server.ts` passes `userId: 'anonymous'`, `tenantId: 'default'`, `sessionId: 'cli'`, a fresh
`traceId`, and `budgetRemainingCent: 200`.

## Loop semantics

- `MAX_STEPS = 8` (`loop.ts`). The planner is deterministic; the loop slices
  `planned.steps.slice(0, MAX_STEPS)` and warns when a plan overruns.
- The planner references earlier step output with `{ $step: '2' }` and may narrow to a
  subfield with `{ $step: '1', field: 'geometry' }`.
- A missing referenced step must fail fast. Never fabricate an input that a `$step` ref
  points at.
- Result JSON contains `steps[] { toolName, status, content }`, `evidence[]`, `costs`,
  `badges` (`'partial'` on step failure, `'budget-limited'`), `converged` (all steps ok), and
  `answer` (text citations per step).

## Evidence tiers

| Tier | Meaning | `source` values |
| ---- | ------- | --------------- |
| 0 | Computed locally (buffer, intersection, isochrone) | `computed` |
| 1 | External open data over the wire | `cct-open-data`, `osm` |
| 2 | Proprietary intelligence | `ana-intelligence` |

External wire data is always Tier 1, never Tier 0. Label answers as evidence-backed or
`[general knowledge]`; never let a Tier 1 source imply local computation.

## Tool registry

`src/agent-core/tools/registry.ts` is the canonical and complete list of registered tools
(`createDefaultRegistry(deps)`, `findTool(registry, name)`). **Count as of 2027-01-02: 37**,
established by constructing the registry at runtime rather than by reading prose:

```bash
npx tsx -e "import {createDefaultRegistry} from './src/agent-core/tools/registry.ts';
  const r = createDefaultRegistry({fetch: globalThis.fetch, now: () => new Date(), newId: () => 'x'});
  console.log(r.length, r.map(t => t.name).join(','));"
# 37 spatial_buffer,spatial_corridor_buffer,spatial_intersection,cct_parcels,cct_zoning,
#    cct_valuations,parcel_lookup,osm_query,osm_geocoder,stac_sentinel_ndvi,env_solar,
#    env_airquality,gemini_area_summary,neighborhood_profile,tax_udz_simulator,evidence_compile,
#    cct_comparables,flood_risk,development_precedent,heritage_lookup,development_pipeline,
#    grid_capacity,infrastructure_siting_screen,coct_municipal_rates,bylaw_rag_search,
#    valuation_estimate,site_assembly_evaluate,parcel_mcda_compare,coct_development_charges,
#    permitwise_prescreen,parcel_potential_score,inclusionary_incentive,
#    adaptive_reuse_feasibility,micro_developer_yield,parcel_signage_screen,
#    industrial_siting_scorecard,social_facility_siting
```

`cct_parcels`/`cct_zoning`/`cct_valuations` arrive via a spread (`...createCctFeatureTools()`), so
line-counting `widen(...)` in the array literal **undercounts** — always expand the spread or run the
probe above. Never restate a tool count without re-checking it: an earlier "9 tools" figure was
stale, and the "18 tools" figure carried by this file and AGENTS.md §13 from 2026-10-02 was stale too.

## Planner model facts (hybrid planner, AGENTS.md §14)

The dual-mode planner uses the deterministic slot/regex path for high-frequency queries and a
Gemini JSON-DAG fallback for complex plans. Models with actual call sites (verified 2026-10-02):
`gemini-2.5-flash`, `gemini-3-flash-preview`, `gemini-3.5-flash`, `gemini-3.1-pro-preview`.
`gemini-2.5-pro` is a documented tier with NO call site. `@google/generative-ai@^0.24.1` is
declared in `package.json` and `functions/package.json` with zero imports - documented removal
debt, not an integration point.

## Tool-specific contracts

`cct_valuations` resolves only the parcel registry record: erf, zoning, address, ward. The
Property FeatureServer carries no valuation fields, so statutory and market figures must come
from the municipal valuation roll via `coctFY2025()`. Do not re-add `VALUATION` or
`MARKET_VALUATION` to `outFields`.

`osm_query` posts Overpass QL as `data=` to `overpass-api.de`, falling back to
`overpass.kumi.systems`. Elements cap at 500 and timeout clamps to 180s. A `remark` with no
`elements` is a structured error, not an empty result.

`osm_geocoder` delegates forward and reverse geocoding to the shared server-side adapter
(`src/server/services/geocodingAdapter.ts`), routing through OpenCage or a configured private
Nominatim-compatible endpoint (`GEOCODER_NOMINATIM_BASE_URL`). Public `nominatim.openstreetmap.org`
is never used as a default and is rejected in production mode. Reverse mode rejects `[0,0]` and
out-of-range lat/lon. `limit` clamps to 5 and an empty result set throws. Never fabricate coordinates.

Both OSM tools assert ODbL attribution: `OSM data is © OpenStreetMap contributors (ODbL)`.

## Egress enforcement

There are two separate egress boundaries. Conflating them produces either a tool that looks
configured but fails at runtime, or a browser-reachable proxy wider than the product needs.

### 1. Browser gateway: `/api/proxy`

Client-supplied URLs pass through the exact-host `allowedDomains` `Set` on the `/api/proxy` route
in `server.ts`. That allowlist — not `tool.egress` — is the enforcement
boundary for browser-gateway traffic. A host fetched through this route must be present in both
places.

Current exact-host allowlist (18 hosts — `nominatim.openstreetmap.org` removed):

```
gis.westerncape.gov.za
citymaps.capetown.gov.za
services6.arcgis.com
esapqa.capetown.gov.za
opendata.arcgis.com
overpass-api.de
overpass.kumi.systems
api.opencagedata.com
earth-search.aws.element84.com
planetarycomputer.microsoft.com
api.open-meteo.com
air-quality-api.open-meteo.com
api.openaq.org
earthquake.usgs.gov
firms.modaps.eosdis.nasa.gov
tiles.openfreemap.org
demotiles.maplibre.org
basemaps.cartocdn.com
```

The proxy also enforces HTTPS-only URLs, rejects URLs carrying embedded credentials, resolves
hostnames via DNS to block private/loopback/link-local/CGNAT IPs, gives each of its three fetch
attempts a fresh 10s timeout (`AbortController` + `setTimeout`), disables redirect following
(`redirect: 'manual'`), and is rate-limited by `proxyLimiter` (300 requests/minute) — a cache-hit
GET is served before the limiter and spends no token. Adding a host in one place and not the other
produces a tool that looks configured but fails at runtime.

### 2. Direct server-side egress

Hosts fetched by the Express server itself (dedicated `/api/*` routes, the Gemini SDK, Azure
Blob, or an agent-core tool whose handler calls a server route) are **not** governed by
`/api/proxy`. Adding them to `allowedDomains` would let any authenticated client proxy arbitrary
requests to those hosts, so they stay out of the browser allowlist by design.

Direct-egress inventory (verified 2026-12-26):

| Host | Consumer | Access path |
|---|---|---|
| `solar.googleapis.com` | `POST /api/maps/solar`; `env_solar` tool declaration | Server-side `fetch` with the server-held Maps key. `env_solar` makes no direct call; it resolves through the route (`src/agent-core/tools/envSolar.ts`). |
| `places.googleapis.com` | `/api/places/*`, `/api/maps/places` and `/api/maps/autocomplete` routes; `neighborhood_profile` tool declaration | Server-side `fetch`. The agent tool calls `/api/places/nearbySearch` through injected `deps.fetch`, never the host directly (`src/agent-core/tools/neighborhoodProfile.ts`). |
| `sentinel-cogs.s3.us-west-2.amazonaws.com` | `GET /api/raster/stac/sample`, `/api/context/earth-observation`, `stac_sentinel_ndvi` tool | Server-only HTTP Range reads via `geotiff` `fromCustomClient` gated by `validateNdviAssetUrl()` (`src/services/earthObservation/sentinelCogSampler.ts`). |
| `ai4edataeuwest.blob.core.windows.net` | `GET /api/raster/stac/sample`, `/api/context/earth-observation`, `stac_sentinel_ndvi` tool | Server-only HTTP Range reads via `geotiff` `fromCustomClient` gated by `validateNdviAssetUrl()` (`src/services/earthObservation/sentinelCogSampler.ts`). |
| `nominatim.openstreetmap.org` | `POST /api/geocode/forward`, `POST /api/geocode/reverse`, `osm_geocoder` tool | Server-only centralized Nominatim gateway (`src/services/geocoding/nominatimGateway.ts`) enforcing 1 req/s serialization, HTTP 429 `Retry-After` backoff, compliant `User-Agent`/`Referer`, and shared TTL caching. Deliberately excluded from `/api/proxy`. |

A new direct-egress host must be declared in the owning tool's `tool.egress` (when an agent tool
represents it) **and** recorded in this inventory. It must not be added to `/api/proxy` unless
the browser itself is meant to reach it, which requires an explicit decision.

The three Tier-1 vertical planning tool adapters (`parcel_signage_screen`,
`industrial_siting_scorecard`, and `social_facility_siting`) only declare hosts already in the
`/api/proxy` allowlist (`esapqa.capetown.gov.za`, `citymaps.capetown.gov.za`, and
`services6.arcgis.com`) and are wrapped with `buildToolWithEgressGuard` in `registry.ts`; they
introduce no new direct server-side egress hosts. The three Tier-0 vertical planning adapters
(`inclusionary_incentive`, `adaptive_reuse_feasibility`, `micro_developer_yield`) declare
`egress: []`.

## Build gate

```
npx eslint --quiet src/agent-core server.ts scripts/poc6-demo.ts
npx tsc --noEmit
npx tsx scripts/poc6-demo.ts
```

`npx tsc --noEmit` must report 0 errors. Every agent-core file needs the `FILE:` header. When
a change alters runtime contracts, update statuses in
`docs/product/implementation-roadmap.md`.
