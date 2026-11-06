<!--
FILE: docs/ai/known-limitations.md
PURPOSE: AI / Gemini integration report, plan, or capability matrix.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise Platform Known Limitations & Operational Boundaries

- **Document ID**: CW-SPEC-LIMITATIONS-001
- **Status**: Production Authoritative
- **Last Verified**: 2026-10-08

## 1. Domain & Statutory Non-Authoritative Boundaries

CapeWise is a spatial due-diligence and decision-support platform designed for property professionals, urban planners, developers, and investors. It is **not** a statutory authority and does not issue legal certificates.

| Domain Area | Current Platform Capability | Explicit Limitation & Statutory Boundary |
| :--- | :--- | :--- |
| **Cadastral & Survey** | Erf boundary rendering, SG26 identifier lookup, beacon coordinate estimation. | **Not a Cadastral Survey Authority**: Cannot replace a survey diagram approved by the Surveyor-General (SG) or a demarcation by a registered Professional Land Surveyor (SAGC). |
| **Municipal Planning** | Zoning envelope estimation, DMS 2015 development parameters, departure guidance. | **Not a Statutory Planning Authority**: Does not replace formal municipal approval from the City of Cape Town or advice from a registered Professional Planner (SACPLAN). |
| **Property Valuation** | Automated Valuation Model (AVM) estimate, GV2025 comparison, historical sales ranking. | **Not an Official Municipal Valuation**: Rates estimates are based on the CoCT FY2025 schedule; formal objections require municipal valuation appeal proceedings. |
| **Environmental & Heritage** | Screening of heritage overlay zones, flood scenarios (1:50, 1:100), conservation areas. | **Advisory Screening Only**: Does not substitute for an Environmental Impact Assessment (EIA) or Heritage Western Cape (HWC) formal Section 38 permit. |

---

## 2. External Data Sources & Availability

1. **Surveyor-General Cadastral Live Sync**:
   - CapeWise consumes open data cadastral polygons from the City of Cape Town Open Data Portal.
   - Real-time Deeds Office transfers (subdivisions, consolidations, pending caveats) have an inherent data latency of 30–90 days. Unregistered survey diagrams are marked as `unavailable`.
2. **Oblique & High-Resolution Aerial Imagery**:
   - Primary high-resolution imagery is served where licensed tiles exist.
   - For parcels lacking direct oblique capture, the `ObliqueViewer` implements a strict fallback sequence (Primary → Mapillary/Permitted Source → Standard Aerial Ortho → Unavailable Banner). Black screens or missing fallback states are prohibited.
3. **OpenStreetMap / Overpass Transport Endpoints**:
   - Public Overpass endpoints are subject to rate limiting and temporary upstream downtime.
   - The platform employs caching, retry with exponential backoff, and local CBD fixtures when external Overpass mirrors fail.

---

## 3. Modeling Assumptions & Approximations

1. **Automated Valuation Model (AVM)**:
   - Valuations represent statistical regression estimates with Interquartile Range (IQR) confidence intervals.
   - Parcels with fewer than 3 comparable transactions in the spatial catchment are flagged as `LOW CONFIDENCE / INSUFFICIENT COMPS`.
2. **3D Solar Massing & Shadows**:
   - Solar angles are computed using Southern Hemisphere astronomical equations (SunCalc).
   - Calculations assume bare terrain and planar roofs; microclimate effects, tree canopy shading, and complex roof geometry are approximate unless imported via detailed mesh.
3. **Inundation & Flood Risk Scenarios**:
   - Scenarios model 1:50 year and 1:100 year hydrological envelopes from digital elevation models (DEM).
   - They do not account for real-time stormwater pipe blockages or localized infrastructure failure during extreme cloudburst events.

---

## 4. Mobile & GPU Performance Boundaries

1. **Mobile Viewport 3D Rendering**:
   - On low-end mobile hardware or high-DPI viewports with low VRAM, 3D building extrusion and shadow passes are throttled to maintain 30+ FPS.
   - Desktop viewports maintain full 60 FPS WebGL rendering with a Lighthouse performance benchmark of 82/100.
2. **Offline Tile Storage**:
   - Vector tiles are cached in IndexedDB via `useVectorTileCache`. Maximum client-side storage quota is capped at 50 MB to prevent mobile device storage pressure.

---

## 5. Future Infrastructure Roadmap

1. **Dedicated Vector Tile Server**: Migrate from cloud-bucket PMTiles to a self-hosted Martin / PostGIS vector tile engine for sub-50ms tile delivery.
2. **Direct Deeds Office Connector**: Establish a direct batch integration with the Chief Registrar of Deeds API for daily transfer tracking.
3. **Automated HWC / Heritage GIS Feed**: Connect to Heritage Western Cape live GIS database when published for real-time Section 34/38 application status.
