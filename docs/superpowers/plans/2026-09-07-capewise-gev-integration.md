<!--
FILE: docs/superpowers/plans/2026-09-07-capewise-gev-integration.md
PURPOSE: Superpowers campaign spec, plan, or state document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Implementation Plan — CapeWise × GEV Integration

**Date:** 2026-09-07 · **Status:** research-complete, implementation pending **CapeWise codebase access**

---

## GOAL

Selectively adopt GEV's architectural **patterns** (server-side provider proxy, centralized data/health governor, licensing discipline) into CapeWise's MapLibre GIS — without copying GEV globes, entertainment layers, or non-commercial datasets. Prioritize Cape Town / Western Cape / SA property & planning value.

## ARCHITECTURE

CapeWise stays MapLibre 2D + Firebase/tenant-safe. New subsystem:

```
CapeWise SpatialState (center/zoom/bearing/pitch/layers/terrain/time)
   Provayers (fetch/normalize/validate/health/attribution/rateLimit/cache/fallback)
      ├── keyless Esri World Imagery (basemap)
      ├── Open-Meteo weather (CC BY 4.0)
      ├── Overpass multi-mirror (roads/POI) [mirror-rotation pattern]
      ├── fire layer (SAWS/SANBI keyless first; FIRMS only if key)
      └── SA open-data (Cape Town portal, WCG, SANSA) [net-new]
   LayerRegistry (central registration)
   DataGovernor (coalesce/throttle/validate/render)
   server proxy (secrets, SSRF, response caps, rate-limit env)
```

## TECH STACK

Existing CapeWise: MapLibre, Firebase (auth/rules). Add: a provider-adapter module + DataGovernor (vanilla TS or small lib), server-side proxy route(s).

## CURRENT STATE → TARGET STATE

- **Current:** CapeWise (MapLibre) has no federated live-provider abstraction, no centralized health/rate-limit governor, no SA open-data context engine.
- **Target:** providers registered centrally, each with provenance + health; server-side secret brokering; SA context (property context: cadastre→zoning→transport→environment→terrain) discoverable on selection.

## GLOBAL CONSTRAINTS

- No non-commercial data (reject OpenSky, Google News RSS, TeleGeography).
- No secrets in browser. Tenant isolation + Firebase security intact. EPSG:4326 `[lng,lat]` preserved. Don't degrade GIS correctness for visuals.
- License/provenance recorded per source.

## DATA PROVIDERS (first wave, SA-value-first)

1. Esri World Imagery (keyless, attribution) — satellite base.
2. Open-Meteo (CC BY 4.0) — weather contextual.
3. Overpass multi-mirror — roads/POI transport context.
4. SA open data (Cape Town Open Data, WCG) — cadastre/zoning/planning (net-new, highest property value).
5. Opt-in: FIRMS with `MAP_KEY`, or SAWS/SANBI fire.

## INTEGRATION BOUNDARIES

- `src/providers/` = new adapter layer; `src/layers/` = new registry; `src/providers/health.ts` = state machine; server route = host secrets.
- External layers isolated; a failing provider → its layer DEGRADED/UNAVAILABLE, never the whole map.

## TASK GRAPH (todo)

1. Inventory current CapeWise stack + Firebase rules (blocked on codebase access).
2. Design `Provider` interface + `LayerRegistry` + `DataGovernor`.
3. Wire keyless Esri basemap with attribution.
4. Add Open-Meteo weather provider (provenance).
5. Add Overpass multi-mirror fetch (roads).
6. Add SA open-data provider (Cape Town portal).
7. Server-side proxy with SSRF guards + rate-limit env knobs.
8. Provider health UI + provenance panel.
9. Tests + browser/mobile verify + performance budget.

## DEPENDENCIES

None from GEV's package.json should be copied blindly. Cesium/satellite.js/mgrs are globe-specific → reject. Adopt only patterns, reimplement natively.

## TEST / VERIFICATION STRATEGY

- Unit: normalize/validate/health transitions; data-governor coalescing; provenance fields present.
- GIS verify: EPSG:4326, `[lng,lat]`, valid geometry, correct parcel selection.
- Browser DevTools/Lighthouse: mobile + tablet + desktop; layer toggle; provider-failure degradation.
- Security verify: no secrets in client bundle; SSRF guards; tenant isolation intact.
- Performance: measure startup/bundle/layer-activation before claiming gains.

## SECURITY

Server-side secret brokering (post-GEV): provider keys env-only, never client; SSRF protections; response caps; sanitized errors; per-provider rate-limit env knobs. Firebase security preserves tenant isolation for parcels/zoning.

## LICENSE

Adopt patterns only. No non-commercial datasets. Each SA dataset needs owner/license/attribution/freshness/redistribution check (data-adoption gate) before integration.

## ROLLBACK

Each provider is an independently removable module (mirrors GEV's self-contained-folder carve-out philosophy). Feature-flag live layers; wire toggles off if a provider misbehaves. No schema migration risk in first wave.

---
**Blocked on:** access to `/home/mr/Desktop/firebase-project` (CapeWise codebase) to finalize current-state inventory and begin task 1–2. Research artifacts complete: deep-dive, evidence matrix, provider registry, integration design.
