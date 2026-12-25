<!-- FILE: docs/research/competitor-intelligence.md -->
# CapeWise Competitor & Open-Source Intelligence

Generated: 2026-12-22 (SAST)
Methodology: Clean-room research via public docs/product pages only. No proprietary source code accessed.

---

## 1. Commercial GIS Platforms

### Felt AI (felt.com)
**Category:** AI-native GIS / collaborative mapping  
**Pricing:** Free tier, Business, Enterprise  
**Key Capabilities:**
- Plain-language spatial prompts compile into multi-step geospatial pipelines
- Results streamed as GeoJSON scratchpad features onto live MapLibre canvas
- Transparent lineage — shows each step as it works
- Travel-time areas (isochrones) on Business/Enterprise plans
- Felt AI extension builder — custom map tools via prompt
- Custom popups, dashboards, stat components
- MCP server available for AI tool integration

**CapeWise Application:**
- Our Cycle 2 GeoAI DAG (development_precedent, heritage_lookup, flood_risk, comparable_sales, parcel_due_diligence) directly parallels Felt AI's pipeline approach
- Opportunity: Add natural-language spatial query interface (P4-01)
- Opportunity: Add travel-time/isochrone analysis
- Opportunity: Add custom tool builder extensions

**Differentiation Opportunity:** CapeWise focuses on South African municipal data (CoCT) with statutory valuation and zoning — Felt is US-centric. We can own the South African property intelligence niche.

---

### Regrid (regrid.com)
**Category:** Parcel data foundation  
**Pricing:** Free (25 lookups/day), Pro $10/mo, enterprise licensing  
**Key Capabilities:**
- Parcel boundaries + ownership records across US, Canada, Europe
- Web app, bulk files, API
- Standardized zoning in ~14,000 municipalities
- MCP server for AI tools
- Attribute fields: zoning type, subtype, setbacks, FAR

**CapeWise Application:**
- Parallels our CoCT land parcels integration
- Regrid's MCP server is a model for our own capewise-mcp server
- Opportunity: Standardized zoning attribute schema for CoCT DMS 2015

---

### Zoneomics (zoneomics.com)
**Category:** Zoning due diligence  
**Pricing:** $112/mo billed annually (starter), $279/mo (builder)  
**Key Capabilities:**
- Address-level zoning and land-use lookups
- Analyst-checked zoning reports
- API access
- AI assistant for zoning code questions

**CapeWise Application:**
- Our DMS 2015 zoning rights engine (CAP-005) is comparable
- Opportunity: Add API-accessible zoning reports
- Opportunity: Add AI assistant for zoning code questions (partially covered by our Gemini agent)

---

### TestFit (testfit.io)
**Category:** Site feasibility / building yield  
**Pricing:** Parking Solver $195/mo; Site Solver from $15,000/yr  
**Key Capabilities:**
- Instant building and parking layouts
- Unit count and yield testing
- For developers, architects, contractors

**CapeWise Application:**
- Our Site Assembly Studio (CAP-007) and ZoningEnvelopeMassingService (CAP-006) are comparable
- Opportunity: Add instant yield testing
- Opportunity: Add 3D zoned capacity visualization

---

### Gridics
**Category:** 3D zoned capacity  
**Pricing:** Custom  
**Key Capabilities:**
- Parcel-level zoning capacity in 3D
- Tied to code rules
- Demo on request

**CapeWise Application:**
- Our Map3DPage + ZoningEnvelopeMassingService is comparable
- Opportunity: 3D envelope clash detection (P3-03)

---

## 2. Open-Source GIS Stack

### GeoServer (geoserver.org)
**License:** Open source  
**Role:** OGC-compliant spatial data server (WMS, WFS, WCS, OGC API Features)  
**Assessment:** CapeWise uses vector tiles + direct PostGIS queries instead — appropriate for MapLibre frontend. GeoServer only needed if OGC compliance required.

### DuckDB-spatial (duckdb.org)
**License:** Open source (MIT)  
**Role:** In-process analytical database with spatial extension  
**Assessment:** Strong candidate for P3-02 (suburb-level aggregations, zero-server analytics). Can export PMTiles directly. Integrates with GDAL.

### QGIS (qgis.org)
**License:** Open source (GPL)  
**Role:** Desktop GIS for QA/cartography  
**Assessment:** Useful for data validation and cartographic QA, not for web app integration.

### GDAL / PROJ
**License:** Open source  
**Role:** Geospatial data translation and projection  
**Assessment:** Already part of CapeWise ecosystem via coordinateTransformService. Candidate for COG/STAC pixel sampling (P3-01).

---

## 3. South African Data Sources

### City of Cape Town Open Data Portal (odp-cctegis.opendata.arcgis.com)
**Access:** ArcGIS REST services, live from internal systems  
**Key Layers:**
- Land Parcels (ID: 7) — SG26_CODE, SL_LAND_PRCL_KEY, ZONING, Official Suburb Name
- Zoning Scheme (ID: 5) — DMS 2015 zoning
- Split Zoning (ID: 8)
- Street Name (ID: 6)

**Terms:** Open Data Policy applies. Spatial layers served live; metadata dates may not reflect data currency.  
**Assessment:** Already integrated via cctOpenDataClient.ts. Data governance documented in docs/engineering/domains/spatial-and-projections.md.

---

## 4. Competitive Differentiation Summary

| Capability | Felt | Regrid | Zoneomics | TestFit | CapeWise | Gap |
|------------|------|--------|-----------|---------|----------|-----|
| Plain-language spatial AI | ✅ | ❌ | ❌ | ❌ | PARTIAL (Cycle 2) | P4-01 |
| Parcel + ownership data | ✅ | ✅ | ❌ | ❌ | CURRENT (CAP-003) | Unit door mapping P2-01 |
| Zoning due diligence | ❌ | ✅ | ✅ | ❌ | CURRENT (CAP-005) | API reports |
| Building yield / 3D massing | ❌ | ❌ | ❌ | ✅ | CURRENT (CAP-006) | IFC/OBJ export P2-03 |
| Real spectral NDVI | ❌ | ❌ | ❌ | ❌ | PARTIAL (heuristic) | P2-02 |
| South African municipal data | ❌ | ❌ | ❌ | ❌ | CURRENT | N/A — our moat |
| Statutory valuation (MPRA) | ❌ | ❌ | ❌ | ❌ | PARTIAL (CAP-004) | Source verification |
| Virus scanning on uploads | ❓ | ❓ | ❓ | ❓ | MISSING (CAP-019) | P1-02 |
| Real payment fulfillment | ❓ | ❓ | ❓ | ❓ | PARTIAL (mock) | P1-01 |

**CapeWise Moat:** South African municipal data with statutory valuation and zoning — none of the competitors cover this market. Our differentiation is deep CoCT integration + GeoAI for South African property intelligence.

---

## 5. Research Sources
- https://help.felt.com/felt-ai/ai-assistant
- https://felt.com/platform/felt-ai
- https://getbuiltstack.com/guides/best-ai-tools-site-feasibility-zoning
- https://www.hertiv.com/blog/best-ai-zoning-research-tools
- https://regrid.com/
- https://geoserver.org/
- https://duckdb.org/docs/extensions/spatial/overview.html
- https://odp-cctegis.opendata.arcgis.com/
- https://docs.payfast.solutions/api
- https://developers.payfast.co.za/docs/checkout
