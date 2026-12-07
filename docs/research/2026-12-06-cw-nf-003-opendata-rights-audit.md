<!--
FILE: docs/research/2026-12-06-cw-nf-003-opendata-rights-audit.md
PURPOSE: CW-NF-003 research deliverable — City of Cape Town open-data inventory + data-rights audit, mapped to CapeWise's fail-closed layerDataRights model. Read-only research; verified against live endpoints 2026-12-06.
LAST-VERIFIED: 2026-12-06
CHANGE NOTES:
  - 2026-12-06: authored from read-only subagent recon (sa-2): 428 tagged AGOL items enumerated, 33 Feature-Services enriched, ToU + Open Data Policy 27781 re-fetched, capetown-opendata MCP service/layer info sampled.
-->

# CW-NF-003 — CoCT Open Data inventory & rights audit (2026-12-06)

Discovery hub: https://odp-cctegis.opendata.arcgis.com (org `nyYfO9SxHU2ChQd9`). Tag set per the CW-NF-003 brief (urban analysis, spatial planning, electricity, land administration, finance, water billing 2021–2026, electrical capacity/demand/load, fire, freehold, valuation rolls, prepaid, rates, SAPS, railway, aerial grid, approved budgets, monthly rainfall, municipal arrears, valuation suburbs 2012/2015/2018/2022, API).

## 1. Licence verdict (re-verified 2026-12-06)

- **CoCT Open Data Terms of Use** (https://capetown.gov.za/General/Terms-of-use-open-data): access "without any remuneration", data supplied "as is", warranties disclaimed. NO "all rights reserved", NO commercial-prohibition, NO prior-written-permission clause. Unilateral amendment right; Esri Master Agreement incorporated; acceptance by use.
- **Open Data Policy 27781 v3 (2020-12-03)** (capetown.gov.za/media/vg2plaql/open_data_policy.pdf): open data = "freely used, shared and built-on by anyone, anywhere, for any purpose"; free by default; machine-readable; open-by-default with POPIA/confidentiality exclusions; aggregation where needed (7.1.3); ToU must conform with open-data principles (7.6); free access, no registration (7.7).
- **Item-level scan**: of 428 tagged AGOL items, 416 link the CoCT Open Data ToU ("Custom License"); outliers are the same as-is disclaimer variants; 1 PDF guide carries "Copyright of City of Cape Town"; 8 have none. **No restrictive licence found.**
- **Caveats**: portal states spatial layers are served live from internal systems and an item's "Last Updated"/"Publish Date" refers to metadata only — verify data currency per-service, not per-item. CoCT map-data reproduction outside the open-data terms remains restricted (Development Management permission) — this is why `zoning_dms` is `restricted`.

## 2. CapeWise rights model mapping

`mapLayerRegistry.ts` `layerDataRights()` returns `layer?.rights ?? 'unverified'` — **fail-closed**: only `approved` layers get configurable symbology / production ingestion. Trunk (ec7f2449): 65 layers = 3 approved (`erf_boundaries` = ODP_SPLIT_4/0, `split_zoning` = ODP_SPLIT_4/1, `sectional_units`), 1 restricted (`zoning_dms` = ODP_SPLIT_5/0), 61 unverified. **Every new municipal layer below is therefore `unverified` until a per-layer rights audit + licence-registry entry marks it** — even though the CoCT licence posture is open. The audit trail (this doc + registry entry) is what unlocks it.

## 3. Candidate inventory (verified live 2026-12-06 via ArcGIS REST + capetown-opendata MCP)

Service URL patterns: `https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/<name>/FeatureServer` and `https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_<n>/FeatureServer/<layer>`; item pages `https://www.arcgis.com/home/item.html?id=<id>`.

| # | Dataset | IDs (item / service.layer) | Grain & geometry | Rows / freshness | Rights class | Workstream | Usable now? |
|---|---|---|---|---|---|---|---|
| 1 | Land Parcels | ODP_SPLIT_4/0 | ~900k erf polygons; SG26_CODE, PRTY_NMBR, OFC_SBRB_NAME, WARD_NAME, LU_LGL_STS_DSCR, ZONING, Shape__Area | live | **approved** (`erf_boundaries`) | HEL-29/27 | **Yes** |
| 2 | Split Zoning | ODP_SPLIT_4/1 | erf-fragment polygons; INT_ZONE_CODE/DESC | live | **approved** (`split_zoning`) | HEL-30/29 | **Yes** |
| 3 | Zoning (DMS) | ODP_SPLIT_5/0 | parcel polygons; INT_ZONE_* | live | **restricted** (`zoning_dms`, view-only) | HEL-30 | Restricted only |
| 4 | Building Plan Approvals 2014–2026 | `a9a32e2ecc074b318ee0ad136fb7e2af` / BUILDING_PLANS/0 | table; erf+suburb+ward+FY, case type, units, area, value, dates | 247,845; 2007-03-06→2026-06-23 | unverified | HEL-29/30 | No — audit first |
| 5 | Submitted BDM / Land Use Cases | ODP_SPLIT_11/1, /2 | points keyed to parcel SL_LAND_PRCL_SG_KEY | live | unverified | HEL-30/29 | No |
| 6 | Official Suburb + Ward | ODP_SPLIT_5/3, /6 | suburb polygons (OS key); 118 wards | live | unverified | HEL-28 | No |
| 7 | Population Estimates 2025 (suburb) | `61bd1a6c374d44a093862784b79f6c23` / POPULATION_ESTIMATES/0 | table, 190 suburbs | modified 2026-11-10 | unverified | HEL-28 | No |
| 8 | 2024 Household Survey | `75ebd83593e24f1390cceb07ab234bb6` | table, 8,318 household records; consent field — POPIA microdata | 2026-11-10 | unverified + privacy review | HEL-28/34 | No |
| 9 | Suburb Water Billing 2021–Sep 2026 | `a3e3fda17c1e4ab8b94fa8cf3d2e2328` | table; suburb × billing class × month | 219,184; to Sep 2026 | unverified | HEL-31/28 | No |
| 10 | Suburb Electricity Billing 2021–Sep 2026 | `f764cc3a7371414a914be4f64699618e` | same grain | 102,809; to Sep 2026 | unverified | HEL-31/28 | No |
| 11 | Prepaid Electricity by Suburb & Tariff (+ Sites `fc45656d…` 42; Vendors `e2793990…` 2,629) | `2fc8869202a749ab9c65bd40d124253a` | table; suburb × tariff × month | 301,523; to Nov 2026 | unverified | HEL-31 | No |
| 12 | Municipal Arrears (suburb×service `fa66ed0f…` 91,067; subcouncil `76095d36…` 1,550) | — | table; ageing buckets; only 2 portal items tagged "API" (both arrears) | to Sep 2026 | unverified | HEL-31/28/34 | No |
| 13 | Valuations Suburbs 2022&2025 `a4c2a0c4…` (659); 2018&2022 `3f104d23…`; 2012&2015 `19409212…` | — | table; suburb medians, freehold residential only | GV2025 roll | unverified | HEL-29/28 | No |
| 14 | Service Requests Jan 2023–present, Spatial | `6e8f77f27ea84763abbc11023561a406` / SERVICE_REQUESTS_SPATIAL/0 (+ table `da3b6d46…` 4,622,191) | 3,340,095 points; suburb_clean, ward, C3_Complaint_Type, work center, created/changed/completed | live: 2022-12-31→2026-12-03 | unverified | HEL-33/34/31 | No |
| 15 | Electricity Transmission & Distribution Capacity | ODP_SPLIT_12/36, /37 (+ load profiles `5b8b8998…` 52,608 half-hourly MVA, `bebf20c2…`, busbar `6850ab74…`) | 132kV availability polygons, substation footprints & 11kV intake; Instld/Firm MVA | live | unverified | HEL-31 | No |

Additional candidates (all unverified, audit-first): Fire Stations ODP_SPLIT_5/7; Fire Incidence Combined 2017–Jul 2022 `470616ab…` 55,338 rows (ends Jul 2022) + 2009–2016 `2f539420…` 116,840; Loadshedding Blocks ODP_SPLIT_7/13 + Schedule `803dc834…` (ends 2025); Rainfall from 2000 `c4cfd133…` 14,071 daily rows to Jan 2026 + gauge table ODP_SPLIT_13/14; Dam Levels `cd9c6624…` to Jan 2026; Inland Water Quality ODP_SPLIT_12/12; Heritage Inventory ODP_SPLIT_3/2 (NHRA/City grading); Local Area Overlay Zones ODP_SPLIT_12/3; 2D Building Footprints ODP_SPLIT_6/2; Aerial Photography Grids ODP_SPLIT_10/8–10 ("not being updated"); Railway ODP_SPLIT_12/5,6; Public Lighting ODP_SPLIT_1/1; Crash Data 2019–2024 `00ce8759…` 377,996 rows (SAPS-tagged); Property Disposals Jan 2025–Sep 2026 `0ca31b7d…` 130 rows; Tender Awards `e16b5588…` 17,967 / RFQs `2422d0a1…` 92,013; Sectional Title Scheme ODP_SPLIT_3/6; UDZ ODP_SPLIT_6/4; Industrial Survey 2016 (10,160 pts, stale); Street People Survey 2015 (5,844 pts, stale + sensitive). **Deprecated — do not use:** Service Requests snapshot ending 2026-10-06 `90711027…` (5.37M rows).

MCP-enumerated registry services: 13 ODP_SPLIT_* + SERVICE_REQUESTS(_SPATIAL), BUILDING_PLANS, POPULATION_ESTIMATES, TAXI_FARES. Data ranges verified via layer_info: SERVICE_REQUESTS 2022-12-31..2026-12-03; BUILDING_PLANS 2007-03-06..2026-06-23. Raw evidence retained in the research run: items_raw.json (428 items), candidates_services6.json (33 services).

## 4. Rights classification for CapeWise use

| Class | Meaning | Candidates |
|---|---|---|
| licence posture OPEN (CoCT ToU / Policy 27781) | may be used, incl. commercially, "as is", no warranty | all 428 scanned items except the 1 copyrighted PDF guide |
| registry class `approved` | usable in production ingestion + symbology today | erf_boundaries, split_zoning, sectional_units only |
| registry class `restricted` | DM-Department permission required for reproduction | zoning_dms |
| registry class `unverified` (fail-closed) | NOT usable in production until per-layer audit + licence-registry entry | all other 61 registry layers + every new candidate above |

## 5. Workstream mapping & usable-now

| Candidate group | CW-NF workstream | Usable now? |
|---|---|---|
| Service requests (spatial), building plans, crash data | HEL-31 utilities / HEL-33 temporal / HEL-28 suburb | research yes; production NO until per-layer audit |
| Water/electricity billing, arrears, prepaid, substation loads | HEL-31 (CW-NF-007) | same |
| Valuation suburbs 2012–2025, population estimates, household survey | HEL-28 suburb 360 / HEL-29 erf dossier | same (note: suburb-level aggregates avoid POPIA issues; parcel-level needs care) |
| Fire incidence, rainfall, dam levels, water quality | HEL-33 (CW-NF-009) environmental | same |
| Tenders/RFQ/property disposals | HEL-32 acquisition intelligence | same |

## 6. Gaps

- Metadata dates ≠ data dates (portal caveat) — per-service currency must be verified at integration time.
- No parcel-level open deeds feed (RES-004 licensing gates real deeds data; open data is suburb/aggregate level).
- zoning_dms + suburb_boundaries remain restricted/unverified — DM Department enquiry required (HEL-28 blocker).
- Some items are stale (Fire Incidence combined layer has 0 layers; inland water quality ends 2022; loadshedding schedule ends 2025).
- Valuation rolls are suburb-level aggregates on the portal; the parcel-level GV2025 roll used by CapeWise comes from another path — confirm its rights separately.
