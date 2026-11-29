<!--
FILE: docs/planning/08-DATA-AND-LICENSING-BACKLOG.md
PURPOSE: Comprehensive data provider inventory, licensing terms, commercial redistribution rights, freshness, and fallback mechanisms.
LAST-VERIFIED: 2026-10-27 (FEAT-SOL-001 dataset registration; no licence clearance granted)
AUTHORITY: High (Data Governance & Legal Compliance)
CHANGE NOTES:
  - 2026-10-27 (FEAT-SOL-001): added `DATA-013`..`DATA-018` covering Open Buildings V3 and 2.5D Temporal, Global Solar Atlas, PVGIS v6, NASA POWER, and the **already-live** Google Solar API which had no register row despite production use. Every row is `REVIEW`: the licences are the seed pack's assertions, not verified findings. `DATA-009` (OSM/ODbL) already covers the OSM dependency and is unchanged.
  - 2026-10-16 (QDR-053): Synchronized actual buyer/continuation decisions and qualified historical claims; factual corrections only.
  - 2026-10-15 (PORTFOLIO-2026-10): Synchronized owner-approved R200 intent, evidence limits, portfolio ownership and conditional sequencing; no application dispatch approval.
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
| `DATA-001` | City of Cape Town | **Municipal cadastre layer (erven polygons)** | `CAP-001`, `CAP-003` | ArcGIS REST / Vector Tiles | Metropolitan CoCT | Release-specific effective date/cadence UNVERIFIED | City released-item policy basis; verify exact terms | Source/collection-specific terms require review | Reuse/attribution/privacy not blanket-cleared |
| `DATA-002` | City of Cape Town | **General Valuation Roll (GV2025)** | `CAP-004`, `FEAT-VAL-001` | CoCT Open Data Portal (CSV) | ~890,000 properties | Statutory 4-yr roll | Public statutory roll | Source/collection-specific terms require review | Reuse/attribution/privacy not blanket-cleared |
| `DATA-003` | City of Cape Town | **Zoning Overlay (DMS 2015)** | `CAP-005`, `FEAT-PLAN-001` | ArcGIS MapServer REST | Metropolitan CoCT | Release-specific effective date/cadence UNVERIFIED | City released-item policy basis; verify exact terms | Source/collection-specific terms require review | Reuse/attribution/privacy not blanket-cleared |
| `DATA-004` | National Deeds Office / Vendor | **Registered Property Transfers / Sectional Title Schemes** | `FEAT-PROP-001`, `FEAT-PROP-002`, `FEAT-VAL-002` | Commercial Feed / Batch | Western Cape (Cape Town metro focus) | Monthly batch / API | Requires Commercial License (RES-004 IN_PROGRESS) | Source/collection-specific terms require review; sectional title linkage under evaluation | Reuse/attribution/privacy not blanket-cleared; caching rights critical |
| `DATA-005` | Surveyor-General | **SG Cadastral Diagrams & Servitudes**| `FEAT-PROP-001`, `FEAT-SPAT-001` | SG Spatial Data Portal / TIFF | Western Cape | Static / On-demand | Public statutory records | Source/collection-specific terms require review | Reuse/attribution/privacy not blanket-cleared |
| `DATA-006` | Heritage Western Cape / CoCT | **Heritage Protection Overlays (HPOZ)**| `FEAT-PLAN-002` | CoCT GIS Open Data | Metropolitan CoCT | Release-specific effective date/cadence UNVERIFIED | Verify exact publisher/item terms | Source/collection-specific terms require review | Reuse/attribution/privacy not blanket-cleared |
| `DATA-007` | Dept of Water & Sanitation / CoCT| **Flood Risk Lines & Wetland Buffers** | `FEAT-SPAT-002` | WCG Spatial Data Directory | Western Cape rivers | Bi-annual update | Open government data | Source/collection-specific terms require review | Reuse/attribution/privacy not blanket-cleared |
| `DATA-008` | European Space Agency / MS | **Copernicus Sentinel-2 Multi-Spectral**| `CAP-012` | Planetary Computer STAC | Global / Western Cape | 5-day revisit | Copernicus collection/asset terms; hosted service separate | Source/collection-specific terms require review | Reuse/attribution/privacy not blanket-cleared |
| `DATA-009` | OpenStreetMap Contributors | **Base Roads, Amenities & Buildings** | `CAP-001` | Overpass API / Vector Tiles | Global / Western Cape | Real-time community | ODbL (Open Database License)| Source/collection-specific terms require review | Reuse/attribution/privacy not blanket-cleared |
| `DATA-010` | Algolia / Custom Index | **Geocoded Parcel & Address Index** | `CAP-002` | Algolia Search API | Metropolitan CoCT | Synced to cadastre | Proprietary SaaS | SaaS API quota | `CURRENT` |
| `DATA-011` | Western Cape Government (WCG) | **Provincial Cadastre Seed (Offline)** | `CAP-015`, `FEAT-DATA-001` | Bundled JSON / IndexedDB | Western Cape | Static snapshot | Open government data | Bundled in client | `CURRENT` |
| `DATA-012` | City of Cape Town | **DMS 2015 Scheme Text as Hardcoded in PermitWise** | `FEAT-PERM-001`, `FEAT-PERM-002`, `CAP-026`, `CAP-027` | **None — transcribed into TypeScript** | 12 zones of the scheme | **Unknown — no version or gazette date recorded** | **Unknown — not established** | Not established | `BLOCKED` |
| `DATA-013` | Google Research | **Open Buildings V3 building footprints** | `FEAT-SOL-001` (S1) | Downloadable dataset | Global incl. South Africa | Release-specific; detection vintage not yet recorded per extraction | Pack asserts dual **CC BY 4.0 / ODbL**; `CC-BY-4.0` selected by plan D-08 (attribution only) — **not independently verified** | Permitted under CC BY with attribution and change disclosure | `REVIEW` — licence proof URL and reviewer required before commercial use |
| `DATA-014` | Google Research | **Open Buildings 2.5D Temporal (2016–2023)** | `FEAT-SOL-001` (S4, deferred) | Downloadable dataset | Global incl. South Africa | 2016–2023 annual; ~4 m effective resolution | Same dual licence as `DATA-013`; **not independently verified** | Permitted under CC BY with attribution | `REVIEW` — and constrained to neighbourhood-obstacle context only, never a 3D roof mesh |
| `DATA-015` | World Bank / Global Solar Atlas | **PVOUT annual solar potential raster** | `FEAT-SOL-001` (S2 fallback context) | Dataset download | Global | Climatological, not site-specific | Pack asserts **CC BY 4.0**; **not independently verified** | Permitted with attribution | `REVIEW` — may only be presented as a regional climatological indicator |
| `DATA-016` | JRC PVGIS (European Commission) | **PVGIS v6 — TMY and PV performance** | `FEAT-SOL-001` (S2) | Public REST, no payment, no key | Global land plus 25 km sea | Time window 2014–2025 (verified 2026-10-27) | **Unresolved.** PVGIS-5 guidance states free/unrestricted results; v6 current ToS not confirmed for commercial redistribution | Caching permitted in practice; retention/redistribution terms unconfirmed | `REVIEW` — **verified breaking changes** 2026-07-23 (`snake_case`, no transition) and 2026-10-19 (POST params moved to `multipart/form-data`) |
| `DATA-017` | NASA POWER | **Historical hourly/daily meteorology** | `FEAT-SOL-001` (context only) | Public REST | Global | Daily/hourly reanalysis grids | Attribution and load rules to be confirmed | Not established | `REVIEW` — grid is far coarser than a building; climate context only |
| `DATA-018` | Google | **Solar API (existing production integration)** | `CW-ENV-004`, `FEAT-SOL-001` (segregated) | Server proxy `/api/maps/solar` | **Unverified for Cape Town** | Provider-managed | **Paid/licensed provider — classification not recorded anywhere before now** | Restricted to product output; not redistributable as data | `REVIEW` — retro-fitted into the licence gate (plan D-09, D-27); must never contribute to an open-data-only claim |
| `DATA-019` | City of Cape Town | **Street Address Numbers (verified address points)** | `FEAT-PERM-001`, `CAP-026`, `CAP-027` | ArcGIS FeatureServer `ODP_SPLIT_6/layer 1` (`esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/1`) | Metropolitan CoCT | Release-specific effective date/cadence UNVERIFIED | City released-item policy basis; verify exact terms | Source/collection-specific terms require review | `REVIEW` — **Verified live** 2026-11-28 (HTTP 200; 12 address fields incl. `ADR_NO`, `STR_NAME`, `FULL_ADR`, `OFC_SBRB_NAME`, `LU_ADR_STS_KEY`; sample query returned 5 live records). Connector query implemented 2026-11-29 as `queryCctStreetAddressNumbers` (provenance `cct-odp-street-address-numbers`, Null-Island/bounds rejection, graceful empty fallback) and covered by `scripts/cct-odp-address-points.test.ts`; no UI/search consumer yet. |

---

## 3. Display & Attribution Records (DAR)

**Status:** Required before any public deployment of derivative statistics (EXP-01 Suburb Development Headroom). Free public display constitutes redistribution under the CoCT Open Data Policy; item-level clearance must be recorded before launch.

Each DAR row records the exact attribution sentence to render, the policy/licence basis for *display* (not merely access), the intended reproduction scope, the named reviewer, and the date.

| Source Item | Publisher URL | Release / Version | Retrieval Date | Custodian | Policy / Licence Basis | Display Attribution Sentence | Intended Reproduction | Named Reviewer | Date |
|---|---|---|---|---|---|---|---|---|---|
| `DATA-001` | https://gis.capetown.gov.za | GV2025 roll, release date UNVERIFIED | 2026-11-10 | City of Cape Town Corporate GIS | CoCT Open Data Policy (public release); item-level terms UNPINNED | "Municipal cadastre data © City of Cape Town. Released under CoCT Open Data Policy." | Aggregate suburb statistics only; no parcel-level publication | Product Owner | 2026-11-10 |
| `DATA-002` | https://gis.capetown.gov.za | GV2025 General Valuation Roll | 2026-11-10 | City of Cape Town | CoCT Open Data Policy (public statutory roll); item-level terms UNPINNED | "General Valuation Roll 2025 © City of Cape Town. Published statutory roll." | Aggregate suburb statistics only; median municipal value per suburb | Product Owner | 2026-11-10 |
| `DATA-003` | https://gis.capetown.gov.za | DMS 2015 Zoning Scheme | 2026-11-10 | City of Cape Town | CoCT Open Data Policy (public overlay); item-level terms UNPINNED; scheme text BLOCKED (DATA-012) | "Development Management Scheme (DMS) 2015 zoning © City of Cape Town. Scheme text not publicly gazetted." | Aggregate headroom counts only (no per-parcel rule claims); parent-parcel level aggregation | Product Owner | 2026-11-10 |

**Gate:** No public deployment of derivative statistics until all three DAR rows are signed by the Product Owner. The artefact serves as the display basis for `GET /api/suburbs/:slug/headroom` (EXP-01).

---

## 2. Granular Dataset Audits & Invariants

### `DATA-001`: City of Cape Town Municipal Cadastre
- **Source & Host:** City of Cape Town Corporate GIS (`gis.capetown.gov.za`).
- **Identifier Model:** Record the exact source item’s schema and parcel identifiers, including SG26 where that layer declares it. No fabricated or assumed SG21/SG26 conversion; municipal property IDs and parent/unit references require source-specific matching.
- **Coordinate Reference System:** Exact source/native CRS is UNVERIFIED until recorded from the selected layer. Use EPSG:4326 `[longitude, latitude]` at interchange; MapLibre projects for display. Measure with an appropriate geodesic or documented local projected method, preserving transformation and accuracy limits.
- **Licensing & Attribution:** The [City Open Data Policy](https://www.capetown.gov.za/media/vg2plaql/open_data_policy.pdf), approved 3 December 2020 and retrieved in the 16 October research, supports reuse/building on released open data, including business uses. Its terms/third-party exclusions remain relevant. Pin the actual released item and required publisher/copyright attribution; no named standard licence or mandatory attribution sentence was established for this exact layer. Do not conflate municipal cadastre with a Surveyor-General certified record.
- **Caching & Storage Rights:** Caching/redistribution permission must be established for the actual source release before packaging; technical feasibility is not clearance.
- **Data Quality & Known Anomalies:** Split erven, undivided shares, and public road reserves occasionally lack clear parcel boundaries. Null Island coordinate rejections enforced (`[0,0]` coordinates dropped).

---

### `DATA-002`: City of Cape Town General Valuation Roll (GV2025)
- **Source & Host:** CoCT Property Management Directorate (`capetown.gov.za/propertyvaluations`).
- **Identifier Model:** Erf Number, Allotment Area, Property Category (Residential, Commercial, Industrial, Agricultural).
- **Statutory Authority:** Published under Section 49 of the Municipal Property Rates Act (Act 6 of 2004).
- **Licensing & Commercial Use:** Public-record access does not by itself settle field-level redistribution, privacy or current roll coverage; record the actual terms and permitted scope.
- **Mandatory Disclaimers:** Every report or UI screen displaying valuation data must carry the disclaimer: *"Statutory valuation is sourced from the City of Cape Town General Valuation Roll (GV2025). This information does not replace an official municipal rates clearance certificate or formal valuation certificate."*
- **Freshness & Update Cadence:** Fixed roll baseline with quarterly Supplementary Valuation Roll (SV) amendments.

---

### `DATA-004`: Deeds Office Registered Property Transfers
- **Source & Host:** South African Department of Agriculture, Land Reform and Rural Development (DALRRD) Deeds Registries. Commercial aggregator feeds (WinDeed, Lightstone, LexisNexis).
- **Identifier Model:** Title Deed Number (`T12345/2023`), Registration Date, Purchase Price (ZAR), Buyer/Seller Entity.
- **Licensing & Commercial Use:** Proprietary data. Commercial use requires a signed API reseller or end-user data contract.
- **POPIA Restrictions:** **CRITICAL:** Natural person names and identity numbers MUST NOT be stored in unencrypted client stores or displayed on public unauthenticated views. Only registered price, date, and corporate ownership may be rendered.
- **Cost Structure:** Batch feeds range from R15,000 to R45,000 per month; per-pull API queries cost R12–R35.
- **Fallback Strategy:** Missing licensed transfers cannot be replaced by synthetic fixtures or relabelled roll valuations. A distinct lawful historical source may be shown only with its own provenance and limitations.

---

### `DATA-008`: Copernicus Sentinel-2 Multi-Spectral Imagery
- **Source & Host:** European Space Agency (ESA) via Microsoft Planetary Computer STAC API.
- **Bands Utilized:** Band 4 (Red, 665nm) and Band 8 (Near-Infrared NIR, 842nm) at 10m spatial resolution.
- **Licensing:** Verify the exact Copernicus collection/asset terms and each catalogue/hosting service separately. The previous generic CC BY-SA label was not established for these inputs.
- **Operational Logic (source inspected 16 October 2026):** `src/agent-core/tools/stacSentinelNdvi.ts:118–167` searches Element84 Earth Search with the supplied `[minLongitude, minLatitude, maxLongitude, maxLatitude]` bbox and scene cloud cover `<25`; it estimates a mean index from solar elevation/cloud cover instead of reading B08/B04 pixels. `sentinelStacService.ts:111–113` also defaults absent NDVI and derives NDWI. These are not measured spectral vegetation/moisture observations.
- **Quality Assurance:** Scene cloud metadata filtering is not pixel cloud masking or measured NDVI validation. Keep this surface PARTIAL and exclude its heuristic values from factual satellite evidence until separately authorized remediation and source/fixture acceptance. Source/header corrections are proposed only; runtime files remain unchanged.

---

## Portfolio reconciliation — 2026-10-15

The six-round interview (QDR-026–049) and exact Markdown authorization (QDR-050) govern this package, qualified by the current-task buyer answer QDR-060. Estate agents and registered planners/small consultancies remain research candidates; choose a first buyer only after discovery. QDR-060 supersedes QDR-059's separate-session selection for this documentation package; QDR-059 is retained as decision history. FEAT-COMM-002 owns the R200 total-payable source-brief hypothesis; its conditional plan remains preparation-only. Factual corrections and decision synchronization may proceed; new wedge features, expanded specifications and automation remain held until three genuine paid-and-delivered orders plus twelve logged conversations are evidenced. No current rates estimate, statutory clearance, certified valuation, mandatory MCP/AI, automatic subscription or public cryptographic promise. P0 trust/security retains precedence. Document 15 remains dispatch authority; no implementation, customer contact, operation or charging authority follows from documentation approval.

### Source-specific pilot release audit

The [City viewer conditions](https://www.capetown.gov.za/work-and-business/planning-portal/Online-planning-and-building-resources/Online-zoning-viewer) separately require written permission to reproduce/transmit its data map. A viewer screenshot is not cleared by the open-data policy; an original composite map needs each dataset/basemap/imagery component’s terms. Chief Surveyor-General cadastral records and NGI topographic/imagery products have different custodians and permissions. The complete identity/map/dated-fact bundle remains unverified for a specific property. This qualifies unsupported blanket resale/agreement assertions; it does not grant paid-delivery permission.

| Input | Evidence required before inclusion | Failure / exclusion rule |
|---|---|---|
| Address and parcel identity | Exact source record/key, candidate match rationale; parent vs sectional unit explicit | AMBIGUOUS holds minimum eligibility; no inferred unit identity |
| Map / extent | Source-linked geometry/extent, CRS/scale/date/accuracy and reproduction rights/attribution | No map availability or poor fit is not a survey/verified boundary; unknown rights hold reproduction |
| Useful municipal fact | Matched record, publisher/link, retrieval **and** publication/effective date or explicit unknown, question relevance | Stale unsuitable evidence blocks agreed purpose; fetching today does not establish current data |
| Dated municipal valuation (optional) | Exact matched roll/version/base date and category as observed | Not a current bill/rates estimate or market/certified valuation; omit if unmatched |
| Zoning/overlays (optional) | Named layer/extract, source date/version/coverage and interpretation boundary | Viewer/intersection is not official clearance; absent/outside coverage is UNKNOWN/UNAVAILABLE |
| Deeds / sectional / private owner fields | License/consent/need and lawful disclosure scope | No paid feed assumed; omit unnecessary owner PII; sample fixtures never factual sales |
| MCP / Overture / weather / imagery | RES-026 software + data + service + cost + local quality disposition | Optional and deferred, no “free commercial” blanket permission or evidence-tier promotion |

Earlier table cadence/permission/CC-license phrases are provisional catalog labels, not field-level reuse clearance. Before paid delivery, record actual terms rather than assume all public records are reusable or any disclaimer cures rights. In particular DATA-008 needs collection-specific Sentinel/asset/service terms; generic CC BY-SA is not established here. DATA-004 fee ranges are historical hypotheses, not current vendor quotes. DATA-005 statutory record access does not prove redistribution; DATA-006/007 coverage and official legal interpretation remain gates. DATA-011 seed release/attribution/freshness must be recorded before offline packaging claims.

*End of Document 08 — Data & Licensing Backlog*
