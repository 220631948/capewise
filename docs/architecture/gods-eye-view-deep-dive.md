<!--
FILE: docs/architecture/gods-eye-view-deep-dive.md
PURPOSE: System or integration architecture document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# God's Eye View — Deep Dive (Research Findings)

**Research date:** 2026-09-07
**Method:** Repository forensics (GitHub, main @ 2026-09-05) → DeepWiki (indexed 2026-08-24, commit `880a672b`) → Firecrawl (env-level MCP down, pivoted to web_fetch). Evidence-hierarchy enforced: **Repository > DeepWiki > README > Firecrawl**.

---

## Executive Summary

God's Eye View (GEV) is an MIT-licensed, **vanilla-JS + CesiumJS + Vite** 3D globe aggregating 13 live/static layers onto a photorealistic base. It is architecturally valuable to CapeWise **as a reference for provider federation, server-side secret brokering, and licensing discipline** — but it is a **global-spy-globe toy**, not a property/planning GIS. CapeWise must **reimplement** terrain/imagery/data-provider patterns natively in its MapLibre stack, and **reject** the 3D-globe, CCTV, radio, and entertainment shader/HUD layers as off-mission.

**Critical finding — documentation drift.** DeepWiki indexed commit `880a672b` (2026-08-24); repository `main` is at 2026-09-05 (`7596522`). DeepWiki describes architecture ~13 days out of date. Several runtime behaviors (e.g. FIRMS live proxy, Overpass mirror rotation, Esri keyless basemap) are newer than the DeepWiki snapshot. **DeepWiki cannot be used as ground truth for GEV.**

---

## Repository Reality (ground truth)

| Concern | Finding | Source |
|---|---|---|
| License | **MIT covers source code only.** Third-party data/assets explicitly excluded; carve-outs documented. | `LICENSE`, `DATA_SOURCES.md` |
| Stack | Vanilla JS ESM, CesiumJS ^1.124, Vite ^8.3.5, satellite.js, mgrs, egm96-universal, pbf/@mapbox/vector-tile. **No React/framework.** | `package.json` |
| Engine | Node >=24.14.0 <25 or >=26 (Node 25 EOL-flagged). | `package.json` |
| Entry | `src/main.js` bootstrap + layer registration; `index.html` (55KB); `style.css` (256KB). | root listing |
| Basemap ladder | None→Esri satellite (keyless) / Google Photorealistic 3D via Cesium ion / direct Google; OSM fallback. | `README` |
| Provider model | One module per layer under `src/data/` + orchestration + context store; `config/` JSON for CCTV catalogs. | `README`, `config/`, `src/` |
| Imagery/panorama tooling | `tools/`: cesium-render, streetview-panorama, streetview-headings, sat-ortho, pano-pinhole. | `tools/` |
| Recent activity | 12 days of commits through 2026-09-05 (mapped installs, Overpass mirror rotation, v0.1.1). | `list_commits` |

---

## DeepWiki Findings (confidence: MEDIUM — stale snapshot)

- **Architecture:** trusted-server / untrusted-client split; long-lived secrets never reach browser; SSRF + resource-exhaustion mitigations in API proxy. (SECURITY page, `880a672b`)
- **Secret handling:** Client-Exposed Keys (Cesium, Google 3D Tiles — provider-side restricted) vs Server-Side Secrets (never leave backend). Strong, adoptable pattern.
- **Map stack & globe providers** documented under DeepWiki `2.3`; render governor `2.2`; full slide index confirmed (all listed URLs valid).
- DeepWiki index confirms layer taxonomy: Aviation, Maritime, Space, Environmental, Traffic, CCTV, Infrastructure, Radio/Bikeshare, Detection, Shaders, HUD, Voice, Annotations, 3D assets.

---

## Firecrawl Findings

- **Firecrawl MCP failed at environment level** — `firecrawl_scrape/_search/_map/_agent` all returned `Invalid URL` even for `https://example.com`. Recorded limitation; per recovery rule pivoted to `web_fetch` for DeepWiki retrieval.
- **web_fetch succeeded** for DeepWiki root + Security Model pages.

---

## Cross-Source Contradictions

| Claim | DeepWiki | Repository Reality | Resolution |
|---|---|---|---|
| FIRMS fires bundled snapshot | (snapshot era) | Snapshot removed 2026-07-16; now live `/api/firms` proxy, 30-min cache, needs `FIRMS_MAP_KEY` | Repository wins |
| Basemap default | older doc | Esri World Imagery keyless + OSM fallback | Repository wins |
| Data-source count | — | 13 layers, 11 keyless; doc'd in README table | Repository wins |
| Overpass | — | rotates 4 mirrors, rejects cached refusals (2026-09-03 commit) | Newer than DeepWiki |

---

## Security

- Server-side proxy brokers all private-key APIs (OpenAI, AISStream, OpenSky OAuth, camera frames). SSRF protections, response caps, sanitized errors. Browser sees only Google Maps + Cesium ion keys (provider-restricted). `SECURITY.md` documents threat model, per-IP throttles, rate-limit env vars, LAN-sharing caveat (`GEV_RATELIMIT_*`).
- **Adoptable:** server-side secret brokering + SSRF guards + response caps; rate-limit env knobs; explicit "app-level throttles ≠ billing caps" stance.

---

## Licensing / Attribution (critical, source-verified)

**Live sources** (runtime, not stored): Google Maps, OpenSky (non-commercial), adsb.lol (ODbL), AISStream, CelesTrak, Launch Library 2, Esri World Imagery, USGS (public domain), OSM/Overpass (ODbL), TomTom (proprietary BYOK; fallback sim without key), Nominatim, Open-Meteo (CC BY 4.0), Google News RSS (non-commercial), GDELT, City of Austin CCTV, Caltrans, TfL Open Data (attribution required), GBFS, Radio Browser (PDDL), Re:Earth Terrain (CC BY 4.0).

**Bundled snapshots** (`src/data/local_data/`, none MIT): Datacenters (ODbL), Dams (ODbL/OpenInfraMap), **TeleGeography (CC BY-NC-SA — must delete for commercial use)**, Natural Earth (public domain), DataSF neighborhoods (PDDL).

**CapeWise implication:** Every GEV layer has source-specific license/attribution/caching/commercial terms. Do not bundle without provenance; NASA FIRMS requires a free `FIRMS_MAP_KEY`; OpenSky/Google News restrict commercial use.

---

## Cape Town / South Africa Opportunity

GEV has **zero South African-specific sources** (CCTV is Austin/Caltrans/London; neighborhoods is SF). CapeWise should prioritize:
- **Cape Town Open Data Portal** (planning, cadastre, zoning) — no GEV equivalent.
- **Western Cape Government** open data.
- **SANSA / remote sensing** for Earth observation.
- **SAWS weather** + **CSIR** fire/earthquake monitoring.
GEV's pattern (provider abstraction + per-source provenance + server-side proxy) is the reusable part; actual SA data must be sourced natively.

---

## Recommended CapeWise Architecture (source-grounded)

1. **Reimplement** a minimal provider adapter interface: `discover / metadata / fetch / normalize / validate / health / attribution / rateLimit / cache / fallback` — only what evidence supports (GEV does not expose a formal uniform interface; it's one module per layer).
2. **Adopt (fix weakness):** GEV's per-source caching/governor is ad-hoc (OpenSky credit governor, TomTom daily tile budget, FIRMS 30-min cache). CapeWise should build **one centralized provider-health + cache + data-update-governor** rather than GEV's per-module patchwork.
3. **Server-side secret brokering** + SSRF guards — direct adopt.
4. **Terrain:** GEV's Re:Earth keyless quantized-mesh + EGM96 geoid fallback is a good INSPIRE for CapeWise terrain (slope/elevation/viewshed analysis).
5. **2D/3D:** GEV is globe-only (Cesium). CapeWise stays MapLibre-first; where 3D needed, a shared spatial-state contract (center/zoom/bearing/pitch/selectedEntity/activeLayers/terrain/time) keeps 2D/3D from competing as sources of truth.
6. **Reject:** shader modes (NVG/FLIR/CRT/Noir/Anime/Snow), military HUD, CCTV feeds, radio, voice/OpenAI, detection overlay (screen-space boxes, not real inference). Off-mission for property/planning; carry licensing (OpenAI, Google News) or accuracy (CCTV poses are estimates) concerns.

---

## Risks

- **License contamination**: any copied dataset has independent terms; TeleGeography/OpenSky/Google News are commercial-restricted.
- **DeepWiki drift**: don't cite DeepWiki as truth for current behavior.
- **Accuracy**: many GEV layers are modeled/estimated (traffic sim, CCTV poses, launch reconstruction) — must not be presented as fact in CapeWise.
- **Performance**: 3D globe + dense layers is heavy; CapeWise MapLibre needs measured budgets before layering live feeds.

---

## Evidence

Repository: `github.com/bilawalsidhu/gods-eye-view` (main @ 7596522). Files: `package.json`, `LICENSE`, `README.md`, `DATA_SOURCES.md`, `config/`, `tools/`, `docs/`, `list_commits`.
DeepWiki: `deepwiki.com/bilawalsidhu/gods-eye-view` (+ security page), indexed `880a672b` 2026-08-24.
Firecrawl: unavailable (recorded env failure); web_fetch fallback used.
