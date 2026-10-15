<!--
FILE: docs/planning/08-DATA-AND-LICENSING-BACKLOG.md
PURPOSE: Comprehensive data provider inventory, licensing terms, commercial redistribution rights, freshness, and fallback mechanisms.
LAST-VERIFIED: 2026-10-14
AUTHORITY: High (Data Governance & Legal Compliance)
CHANGE NOTES:
  - 2026-10-14 (PERMITWISE-DOC-AUDIT): added `DATA-012` — the CoCT DMS 2015 scheme as **transcribed into TypeScript** by `src/services/permitwise/dms2015RulesMatrix.ts`, with no access mechanism, no gazette version, no recorded freshness, and no established commercial redistribution right. Status `BLOCKED`: `DATA-003` covers the live ArcGIS **overlay geometry**, not the scheme **text**, so the permitwise rules have no licensed source record behind them. Evidence: `docs/audits/PERMITWISE_EVIDENCE_DOSSIER.md` (`PW-10`).
-->

# Document 08 — Data & Licensing Backlog

> **Status:** ACTIVE & AUTHORITATIVE  
> **Master Index:** [00-PLANNING-INDEX.md](00-PLANNING-INDEX.md)  
> **Golden Principle:** *Public access does not imply commercial redistribution rights.* CapeWise must verify commercial data licenses before monetizing derivative data products.

---

## 1. Master Data Asset Register

| Dataset ID | Provider | Dataset Name | Primary Feature Dependency | Access Mechanism | Coverage | Freshness | Commercial Rights | Redistribution | Status |
|---|---|---|---|---|---|---|---|---|---|
| `DATA-001` | City of Cape Town | **Official Cadastre (Erven Polygons)** | `CAP-001`, `CAP-003` | ArcGIS REST / Vector Tiles | Metropolitan CoCT | Monthly update | Permitted with attribution | Permitted in app | `CURRENT` |
| `DATA-002` | City of Cape Town | **General Valuation Roll (GV2025)** | `CAP-004`, `FEAT-VAL-001` | CoCT Open Data Portal (CSV) | ~890,000 properties | Statutory 4-yr roll | Public statutory roll | Permitted with disclaimer | `CURRENT` |
| `DATA-003` | City of Cape Town | **Zoning Overlay (DMS 2015)** | `CAP-005`, `FEAT-PLAN-001` | ArcGIS MapServer REST | Metropolitan CoCT | Quarterly update | Permitted with attribution | Permitted in app | `CURRENT` |
| `DATA-004` | National Deeds Office / Vendor | **Registered Property Transfers** | `FEAT-PROP-002`, `FEAT-VAL-002` | Commercial Feed / Batch | Western Cape | Monthly batch / API | Requires Commercial License | Restriced by POPIA | `RESEARCH_REQ` |
| `DATA-005` | Surveyor-General | **SG Cadastral Diagrams & Servitudes**| `FEAT-PROP-001`, `FEAT-SPAT-001` | SG Spatial Data Portal / TIFF | Western Cape | Static / On-demand | Public statutory records | Permitted in reports | `PLANNED` |
| `DATA-006` | Heritage Western Cape / CoCT | **Heritage Protection Overlays (HPOZ)**| `FEAT-PLAN-002` | CoCT GIS Open Data | Metropolitan CoCT | Annual update | Permitted with attribution | Permitted in app | `PLANNED` |
| `DATA-007` | Dept of Water & Sanitation / CoCT| **Flood Risk Lines & Wetland Buffers** | `FEAT-SPAT-002` | WCG Spatial Data Directory | Western Cape rivers | Bi-annual update | Open government data | Permitted with disclaimer | `PLANNED` |
| `DATA-008` | European Space Agency / MS | **Copernicus Sentinel-2 Multi-Spectral**| `CAP-012` | Planetary Computer STAC | Global / Western Cape | 5-day revisit | Open access (CC BY-SA) | Free commercial use | `CURRENT` |
| `DATA-009` | OpenStreetMap Contributors | **Base Roads, Amenities & Buildings** | `CAP-001` | Overpass API / Vector Tiles | Global / Western Cape | Real-time community | ODbL (Open Database License)| Requires attribution | `CURRENT` |
| `DATA-010` | Algolia / Custom Index | **Geocoded Parcel & Address Index** | `CAP-002` | Algolia Search API | Metropolitan CoCT | Synced to cadastre | Proprietary SaaS | SaaS API quota | `CURRENT` |
| `DATA-011` | Western Cape Government (WCG) | **Provincial Cadastre Seed (Offline)** | `CAP-015`, `FEAT-DATA-001` | Bundled JSON / IndexedDB | Western Cape | Static snapshot | Open government data | Bundled in client | `CURRENT` |
| `DATA-012` | City of Cape Town | **DMS 2015 Scheme Text as Hardcoded in PermitWise** | `FEAT-PERM-001`, `FEAT-PERM-002`, `CAP-026`, `CAP-027` | **None — transcribed into TypeScript** | 12 zones of the scheme | **Unknown — no version or gazette date recorded** | **Unknown — not established** | Not established | `BLOCKED` |

---

## 2. Granular Dataset Audits & Invariants

### `DATA-001`: City of Cape Town Official Cadastre
- **Source & Host:** City of Cape Town Corporate GIS (`gis.capetown.gov.za`).
- **Identifier Model:** Surveyor-General 21-digit parcel key (`SG21` / `PRCL_KEY`) and Municipal Erf Number (`erfNumber`).
- **Coordinate Reference System:** Native in Lo19 (Hartebeesthoek94), transformed to WGS84 (`EPSG:4326`) for GeoJSON interchange and Web Mercator (`EPSG:3857`) for client tile rendering.
- **Licensing & Attribution:** Open Data Licence. Mandatory attribution statement: *"Cadastral boundaries provided by the City of Cape Town Open Data Portal under standard municipal terms."*
- **Caching & Storage Rights:** Permitted to cache locally in Vector Tiles (PMTiles) and IndexedDB for performance optimization.
- **Data Quality & Known Anomalies:** Split erven, undivided shares, and public road reserves occasionally lack clear parcel boundaries. Null Island coordinate rejections enforced (`[0,0]` coordinates dropped).

---

### `DATA-002`: City of Cape Town General Valuation Roll (GV2025)
- **Source & Host:** CoCT Property Management Directorate (`capetown.gov.za/propertyvaluations`).
- **Identifier Model:** Erf Number, Allotment Area, Property Category (Residential, Commercial, Industrial, Agricultural).
- **Statutory Authority:** Published under Section 49 of the Municipal Property Rates Act (Act 6 of 2004).
- **Licensing & Commercial Use:** Gazetted public record. May be redistributed as part of valuation analysis reports.
- **Mandatory Disclaimers:** Every report or UI screen displaying valuation data must carry the disclaimer: *"Statutory valuation is sourced from the City of Cape Town General Valuation Roll (GV2025). This information does not replace an official municipal rates clearance certificate or formal valuation certificate."*
- **Freshness & Update Cadence:** Fixed roll baseline with quarterly Supplementary Valuation Roll (SV) amendments.

---

### `DATA-004`: Deeds Office Registered Property Transfers
- **Source & Host:** South African Department of Agriculture, Land Reform and Rural Development (DALRRD) Deeds Registries. Commercial aggregator feeds (WinDeed, Lightstone, LexisNexis).
- **Identifier Model:** Title Deed Number (`T12345/2023`), Registration Date, Purchase Price (ZAR), Buyer/Seller Entity.
- **Licensing & Commercial Use:** Proprietary data. Commercial use requires a signed API reseller or end-user data contract.
- **POPIA Restrictions:** **CRITICAL:** Natural person names and identity numbers MUST NOT be stored in unencrypted client stores or displayed on public unauthenticated views. Only registered price, date, and corporate ownership may be rendered.
- **Cost Structure:** Batch feeds range from R15,000 to R45,000 per month; per-pull API queries cost R12–R35.
- **Fallback Strategy:** If live commercial deeds feeds are unavailable, fallback to municipal roll historical transfer records (`CAP-008`).

---

### `DATA-008`: Copernicus Sentinel-2 Multi-Spectral Imagery
- **Source & Host:** European Space Agency (ESA) via Microsoft Planetary Computer STAC API.
- **Bands Utilized:** Band 4 (Red, 665nm) and Band 8 (Near-Infrared NIR, 842nm) at 10m spatial resolution.
- **Licensing:** Free, full, and open data policy under European Union Copernicus Programme terms. Full commercial usage allowed with standard attribution.
- **Operational Logic:** `stacSentinelNdvi.ts` queries cloud-free STAC items over Cape Town (`[-34.5, 18.2, -33.5, 19.0]`), computes Normalized Difference Vegetation Index: `(NIR - Red) / (NIR + Red)`.
- **Quality Assurance:** Automated cloud-cover filtering drops any scene with >20% atmospheric obstruction.

---
*End of Document 08 — Data & Licensing Backlog*
