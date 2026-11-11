<!--
FILE: docs/architecture/capewise-gev-integration.md
PURPOSE: System or integration architecture document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise × GEV Integration Design

**Purpose:** Which GEV capabilities CapeWise reuses, adapts, reimplements, or rejects — and how each lands in CapeWise without compromising MapLibre GIS semantics, tenant isolation, or Firebase security.

**Decisions available:** REUSE · ADAPT · REIMPLEMENT · INSPIRE · DEFER · REJECT

---

## Capability Matrix

| Capability | GEV | CapeWise | Decision | Reason |
|---|---|---|---|---|
| Server-side API proxy (secrets, SSRF) | `SECURITY.md`, server | CapeWise backend adapter | **REUSE** | Directly adoptable; highest-value pattern |
| Provider adapter interface | `src/data/*` (one module/layer) | CapeWise `Provider` interface | **REIMPLEMENT** | GEV has no uniform interface; build native `fetch/normalize/validate/health/attribution/rateLimit/cache/fallback` |
| Centralized data-update governor | ad-hoc per-module | CapeWise `DataGovernor` | **REIMPLEMENT** | Avoid GEV's patchwork; coalesce/throttle/validate |
| Layer model + centralized registration | `src/main.js` + data modules | CapeWise `LayerRegistry` | **ADAPT** | Central registry; keep provider config out of React components |
| Keyless Esri World Imagery basemap | basemap ladder | CapeWise base map | **INSPIRE** | Reuse Esri keyless endpoint w/ attribution |
| Terrain (elevation, viewshed, slope) | Re:Earth + EGM96 fallback | CapeWise terrain service | **INSPIRE** | CapeWise needs TIN/terrain for flood/solar/massing |
| Road geometry via Overpass mirror rotation | `src/data` + `/api/overpass` | CapeWise transport context | **ADAPT** | Robust multi-mirror fetch pattern valuable |
| Live vessel/location for port context | AISStream | CapeWise maritime (optional) | **DEFER** | Only if Cape Town port context is in scope |
| Live weather | Open-Meteo (CC BY 4.0) | CapeWise weather layer | **ADAPT** | SA-native weather; keyless, permissive |
| Fires | NASA FIRMS (needs key) | CapeWise fire layer | **ADAPT** | Prefer SAWS/SANBI keyless; FIRMS w/ key if needed |
| Shareable spatial state (2D/3D contract) | URL share-links | CapeWise `SpatialState` | **INSPIRE** | Serialize center/zoom/bearing/pitch/layers/terrain/time; never secrets |
| 3D globe / photorealistic tiles | Cesium | MapLibre (+optional 3D) | **REJECT** | CapeWise is MapLibre 2D; 3D only via shared-state contract |
| Shader modes (NVG/FLIR/CRT/Noir/Anime/Snow) | post-processing | — | **REJECT** | Entertainment, not analytical |
| Military HUD / intelligence overlay | hud.js | — | **REJECT** | Off-mission aesthetics |
| CCTV feeds | Austin/Caltrans/TfL | — | **REJECT** | No SA coverage; estimate poses are unreliable |
| Radio layer | Radio Browser | — | **REJECT** | Off-mission |
| Voice / OpenAI agent | OpenAI Realtime | — | **REJECT** | Cost + off-mission; not a planning GIS need |
| Detection overlay | screen-space boxes | — | **REJECT** | Not real inference; misleading |

---

## Where each adopted capability lives

- **Provider adapter + DataGovernor + LayerRegistry** → CapeWise `src/providers/`, `src/layers/` (new).
- **Server-side proxy** → CapeWise backend/API layer (host provider secrets; SSRF guards; response caps; per-provider rate-limit env knobs).
- **Esri basemap + Overpass multi-mirror fetch** → CapeWise data sources with attribution registered in a central `dataCredits`-style module.
- **Open-Meteo / weather + fire** → CapeWise contextual layers, opt-in, keyless-first.

---

## Provider failure behavior

Every external layer survives timeout / 429 / 5xx / malformed / empty / stale / revoked-cred without breaking unrelated layers. State machine: `LOADING → LIVE → DEGRADED → STALE → RATE_LIMITED → FAILED → DISABLED`. Expose health without secrets. One provider failure must not destroy the map (mirrors GEV's serve-stale / fail-soft practice, but centralized).

---

## Where secrets are held

- **Server-side only.** Provider keys live in environment / secret store; never bundled. Browser sees only public/client-restricted assets (e.g. keyless Esri, restricted map tokens). Follow GEV's trusted-server/untrusted-client split.
- No secrets serialized into share URLs.

---

## How provenance is preserved

Every layer answers WHAT / WHERE FROM / WHEN / HOW / TERMS / ACCURACY / LIMITATIONS. Minimum record: `provider, dataset, sourceUrl, retrievedAt, updatedAt, license, attribution, coverage, limitations, confidence`. Derived analysis additionally records `inputSources, algorithm, processingVersion, parameters, generatedAt` (critical for property intelligence). Central `dataCredits`-style attribution stays visible.

---

## How 2D/3D interoperate

CapeWise stays **MapLibre-first**. Where 3D is ever needed, both views read/write one shared `SpatialState` (center/zoom/bearing/pitch/projection/selectedEntity/selectedParcel/activeLayers/terrain/3D/time/filters). No competing source of truth; entities, selection, layers, coordinates shared.

---

## How data stays scalable & tenant isolation holds

- Server-side filtering + bounding-box queries before shipping large datasets to browser; vector tiles / PMTiles / spatial indexes where measured need justifies. No dumping full datasets client-side.
- Tenant isolation + Firebase security rules: providers are tenant-agnostic adapters; tenant-specific data (parcels, zoning) remains behind Firestore rules. External layers never bypass tenant isolation.

---

## Rejected / Deferred summary

**REJECT:** 3D globe, shaders, military HUD, CCTV, radio, voice/OpenAI, detection overlay, Google 3D tiles, OpenSky/Google News (commercial restrictions), bundled submarine cables (non-commercial).
**DEFER:** maritime/port cause only if Cape port context in scope; GDELT event overlay; GBFS bikeshare; adsb.lol flights.
**INSPIRE:** terrain/elevation pipeline, Esri keyless, shareable spatial state, centralized gov patterns.
