# Decisions Log: Geospatial Providers & GEE

## 2026-09-04 14:03
- **Decision 1: Real Data Policy for Earth Engine**:
  Because credentials are unset in `.env`, `/api/earth-engine/status` will return `{ configured: false, status: 'unconfigured' }`. We will not mock or synthesize fake satellite NDVI/elevation values. The UI will provide a clean setup guide and show catalog definitions.
- **Decision 2: Option A Unified Open Data Explorer**:
  Extend `OpenDataPortalExplorerModal.tsx` into a multi-tab provider hub (Curated Catalog, Live ArcGIS Search, Earth Engine Satellite Studio, Custom GeoJSON/OGC) rather than fracturing the UX into multiple modals.
- **Decision 3: Mandatory Headers**:
  All newly created and edited files must include the 45+ line `FILE:` header conforming to `AGENTS.md` section 10.
