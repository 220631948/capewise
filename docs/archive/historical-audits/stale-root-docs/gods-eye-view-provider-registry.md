<!--
FILE: docs/archive/historical-audits/stale-root-docs/gods-eye-view-provider-registry.md
PURPOSE: Historical unmaintained root copy of the God's Eye View provider registry preserved for archival auditability.
LAST-VERIFIED: 2026-10-09
LIFECYCLE: HISTORICAL / SUPERSEDED
CANONICAL-TARGET: docs/data/gods-eye-view-provider-registry.md
-->

# God's Eye View — Provider Registry (Historical Archive Copy)

> [!WARNING]
> This is a historical, superseded snapshot archived from `docs/gods-eye-view-provider-registry.md`.
> The active, authoritative master registry is maintained at [`docs/data/gods-eye-view-provider-registry.md`](../../../data/gods-eye-view-provider-registry.md).

> Source: `DATA_SOURCES.md`, `LICENSE`, `README.md` at main `7596522` (2026-09-05). "Commercial?" is whether the **data** permits commercial use (not the MIT code). CapeWise decision per row.

| Provider / Dataset | Endpoint / Transport | Auth | License | Attribution | Commercial? | Cache | Coverage | Freshness | CapeWise Decision |
|---|---|---|---|---|---|---|---|---|---|
| Google Map Tiles / Places | Google Maps Platform | Own key (client-restricted) | Proprietary ToS | "Google" required | Conditional (billing) | Not allowed (ToS) | Global 3D | — | REJECT (CapeWise MapLibre 2D; use keyless Esri) |
| OpenSky Network | opensky-network.org REST | None / OAuth | Non-commercial | Schäfer et al. + opensky-network.org | ❌ non-commercial | — | World flights | 15–30s | REJECT (SA aviation not core property need) |
| adsb.lol | api.adsb.lol point API | None | ODbL 1.0 | "adsb.lol" (ODbL) | ✅ | capped snapshot | Regional | live | DEFER |
| AISStream | websocket | AISSTREAM_API_KEY | Free/beta, public broadcast | "AISStream.io" | Conditional | — | Global ships | live | DEFER (ports/Cape Town maritime value) |
| CelesTrak | REST TLE | None | US gov public domain | "CelesTrak, Dr. T.S. Kelso" | ✅ | disk-cached | Global | TLE cadence | REJECT |
| Launch Library 2 | ll.thespacedevs.com | None (anon 15/hr) / token | Space Devs terms | "Launch Library 2" | ✅ (attrib encouraged) | 15-min in-mem+disk | Global | rolling 30d | REJECT |
| Esri World Imagery | ArcGIS Online tile service | None (keyless) | Esri Master Agreement | "Powered by Esri…" | ✅ (attrib) | — | Global satellite | — | **INSPIRE/REUSE** (SA satellite basemap) |
| USGS Earthquakes | USGS FEED | None | US public domain | "USGS" | ✅ | — | Global | 24h | ADAPT (SA earthquakes via VS/SAWS) |
| OSM Overpass | overpass-api (4 mirrors) | None | ODbL 1.0 | "© OpenStreetMap contributors" | ✅ (share-alike data) | serve-stale | Global roads/POI | — | **ADAPT** (SA roads/POI: mirror rotation pattern) |
| TomTom Traffic | /api/tomtom proxy (BYOK) | TOMTOM_API_KEY | Proprietary | "Traffic flow © TomTom" | Conditional | 120s TTL only | Global | live | REJECT (SA-local road flow instead) |
| Nominatim | OSM | None | ODbL + policy | "© OpenStreetMap" | ✅ | serialized 1/s | Global geocoding | — | ADAPT (reverse geocode SA) |
| Open-Meteo | REST | None | CC BY 4.0 | linked "Open-Meteo.com" | ✅ | 5-min cells | Global weather | live | **ADAPT** (SA weather) |
| Google News RSS | RSS | None | Google News ToS (non-commercial) | publisher | ❌ non-commercial | 5-min | Regional | live | REJECT |
| GDELT DOC 2.0 | API | None | GDELT ToS (commercial OK) | "GDELT Project" | ✅ | — | Global | 15-min | DEFER (news/event overlay) |
| City of Austin CCTV | data.austintexas.gov | None | Austin Open Data | "City of Austin, TX" | ✅ | — | Austin | live | REJECT (no SA cameras) |
| Caltrans CCTV | cwwp2.dot.ca.gov | None | Public | "Caltrans" | ✅ | — | California | live | REJECT |
| TfL JamCams | api.tfl.gov.uk + S3 | None/optional key | TfL Open Data (attrib req) | "Powered by TfL Open Data" | ✅ | — | London | live | REJECT |
| GBFS Bikeshare | Per-feed | None | Per-feed attribution | operator | ✅ | — | Cities | live | DEFER |
| Radio Browser | /api/radio | None | PDDL 1.0 | "Radio Browser" | ✅ | 45-min | Global | journal | REJECT |
| Re:Earth Terrain | quantized-mesh | None | CC BY 4.0 (+EGM2008) | "Re:Earth / Mapterhorn" | ✅ | disk-cached | Global terrain | — | **INSPIRE** (CapeWise terrain/elevation) |
| NASA FIRMS | /api/firms | FIRMS_MAP_KEY | CC0 / public domain | "NASA FIRMS" | ✅ (citation) | 30-min | Global fires | 24h | ADAPT (SA fires: SANBI/CSIR keyless, or FIRMS with key) |

## Bundled (must-not-blindly-copy)

| Dataset | Folder | License | Commercial | CapeWise Decision |
|---------|--------|---------|-------------|-------------------|
| Datacenters (4,351) | `local_data/datacenters` | ODbL 1.0 | ✅ (SA) | DEFER (find SA facility data) |
| Dams (704) | `local_data/dams` | ODbL 1.0 / OpenInfraMap | ✅ | ADAPT (SA dams exist in DWS/GEO) |
| Submarine Cables (712) | `local_data/telegeography_submarine_cables` | **CC BY-NC-SA** | ❌ | REJECT (non-commercial) |
| Natural Earth regions | `local_data/natural_earth` | Public domain | ✅ | INSPIRE (physical regions for SA) |
| SF Neighborhoods | `local_data/neighborhoods` | PDDL 1.0 | ✅ | REJECT (SF-specific) |

## CapeWise SA-native replacements (net-new, no GEV equivalent)

Cape Town Open Data Portal (cadastre/zoning/planning), Western Cape Government open data, SANSA remote sensing, SAWS weather, CSIR/SANBI fire & flood, DWS water/dams, SACNASP/roads. Prioritize by property/planning value.
