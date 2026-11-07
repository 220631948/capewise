<!--
FILE: docs/archive/seed-materials/solar-storage-intelligence/pack/02_DATA_AND_LICENSING.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# 02 | Data acquisition, permissions, provenance

**Core distinction:** `public_access=true` is not `commercial_redistribution_permitted=true`. A source available without login can still prohibit commercial copying, re-hosting, bulk retrieval or use outside a defined scope. CapeWise is commercial-facing, so data must pass the **commercial-compatible licence gate**, not just be OSINT.

## Source register: research status as of 2026-10-20

| Source | What it supplies | Access | Commercial use / gate | MVP decision |
|---|---|---|---|---|
| Google Research Open Buildings V3 polygons | Building footprints and detection confidence; coverage includes SA | Public downloadable; no paid subscription required for dataset | **CC BY 4.0 or ODbL 1.0** (choose and fulfil one; record provenance) | **ALLOW** with attribution, stale-geometry warning |
| Google Research Open Buildings 2.5D Temporal | Building presence, estimated height, count, annual 2016–2023; ~4 m effective resolution | Public/downloadable | **CC BY 4.0 or ODbL 1.0** | **ALLOW**, neighborhood obstacles only, not detailed 3D roof model |
| Global Solar Atlas PVOUT/GHI World Bank data | Annual irradiation/solar potential raster maps | Public/downloads | **CC BY 4.0** for catalogue datasets; check per-layer downloaded metadata | **ALLOW** for mapped regional indicators with attribution |
| PVGIS / EU JRC | Solar radiation/PV yield/time series/horizon tools | Public/no payment, public API | Older official guide states outputs free with no use restrictions; **re-confirm v6 current API ToS, attribution, limits** | **ALLOW after endpoint ToS validation**; cache responsibly |
| NASA POWER | Public historical hourly/daily/meteo data | Free public API | Confirm attribution, terms and API load rules | **ALLOW after terms check**; climate context not roof microclimate |
| OpenStreetMap | Building/roads/amenities if present | Public OSM and regional extracts | **ODbL** obligations including share-alike on derivative databases depending use | **ALLOW with ODbL compliance design** |
| Copernicus Sentinel data | Satellite reflectance/earth observation | Open/public | Check Copernicus notices + any processing provider terms | **ALLOW after notice review**, not rooftop-resolution truth |
| South Africa DFFE EGIS | Protected areas/environmental screening | Public viewer/downloads | Verify per-dataset licence and source terms | **CONDITIONAL**; overlay/cite or link, no assumptions |
| City of Cape Town Open Data Portal | Municipal GIS, budgets, planning, tenders, geographic datasets | Public | Data approval for public release does **not** give automatic licence for all layers | **REVIEW each layer** |
| CoCT 2D footprint low detail derived from 2023 LiDAR | Detailed building roof extents and mean heights | Public REST access | Source item metadata: *unrestricted non-commercial digital use, reproduction restricted without permission* | **BLOCK** for commercial ingestion/redistribution absent written licence |
| CoCT 2D footprints older service (coverage to mid-2015) | Older roof extents | Public REST | Copyright text present; iteminfo licence blank; NOT proof of permission | **BLOCK** commercial ingestion pending licence |
| CoCT tariff annexures + official tariff webpage | Current electricity and feed-in rates | Public | Facts/rates can be used with citations; check rights for wholesale text reproduction | **ALLOW factual tariff facts**, review original annexure/approval |
| CoCT SSEG/going-solar guides | Process and safety requirements | Public | Link & briefly paraphrase with citations; do not rehost protected publications | **ALLOW citation/link** |
| CoCT zoning/heritage/planning viewer | Zoning and heritage screening | Public viewer | Access does not imply commercial bulk copying | **LINK OUT / REVIEW layer reuse** |
| Western Cape open data portals | Provincial contextual layers | Often public | Per-item rights required; do not infer from domain | **REVIEW** |
| SAPVIA public installed-capacity dashboard | National totals and market segments | Public dashboard | Displayed summary facts with attribution; do not scrape restricted tables or republish product | **LINK/QUOTE narrowly**, no ingestion without permission |
| SAPVIA provincial installed-capacity series | Market segmentation by province | Members exclusively | Membership-restricted | **EXCLUDE** |
| GeoTerra Image / SAPVIA full solar spatial product | Installation geometry and market detail | Commercially distributed | Paid/licensed | **EXCLUDE** |
| SARS solar tax and business guidance | Official tax terms and effective dates | Public | Factual summaries and source links, no legal opinion | **ALLOW citations/link** |
| Eskom SSEG/fee-waiver pages | Eskom-direct registration procedure and waiver | Public | Factual summaries and references | **ALLOW citations/link** |

**No paid source is a prerequisite for the MVP.** Access limitations reflect rights, resolution and available time-series data, not necessarily money.

## Required machine-enforced data licence workflow

Dataset registry fields:

```json
{
  "source_id": "google_open_buildings_temporal_v1",
  "publisher": "Google Research",
  "official_url": "https://sites.research.google/gr/open-buildings/temporal",
  "dataset_version": "v1 / 2016-2023",
  "retrieved_at": "2026-10-20T00:00:00+02:00",
  "licence": "CC-BY-4.0",
  "licence_proof_url": "https://sites.research.google/gr/open-buildings/temporal",
  "licence_reviewed_at": "2026-10-20",
  "commercial_derivatives_allowed": true,
  "redistribution_allowed": true,
  "attribution_required": true,
  "geometry_accuracy": "estimated: 4m effective resolution",
  "confidence_label": "MODELLED",
  "status": "APPROVED_WITH_ATTRIBUTION",
  "reviewer": "human required in repo audit"
}
```

System rules:

1. Dataset `UNKNOWN`, `NONCOMMERCIAL_ONLY`, `RESTRICTED`, `REVIEW_EXPIRED` => no commercial publishing/export/derived tiles; official link only.
2. Licence review must specify actual data layer/service item and version, not only portal T&Cs. Retain snapshots/hashes of licence text when permitted.
3. ODbL: isolate ODbL-based database outputs and review derivative database obligations before mixing datasets. Do not simply append OSM geometries into a differently-licensed redistributable layer.
4. CC BY: include dataset name/publisher, licence, change disclosure, relevant URL in output and attribution panel.
5. Restrict service request rates, cache only when permitted, respect robots/terms, do not bypass credentials/paywalls.
6. No use of noncommercial-only imagery or City 2023 high-detail rooftops to train a model for a commercial product without express permission.
7. Source effective period and geometry vintage appear in report, not buried in metadata.

## Source quality and precision caveats

- Open Buildings polygons are *building outlines*, not automatically solar-installable roofs. They may be outdated, missing, merged, over-segmented or contain false positives.
- 2.5D height raster estimates are **not** a high-resolution 3D terrain/building mesh; rooftop pitch, roof surface geometry, tree shade, chimneys and obstructions remain uncertain.
- NASA POWER weather grids are much coarser than a building. Use for context, not sub-meter rooftop shading.
- Global Solar Atlas PVOUT is climatological/regional. Never turn it into a precise rooftop production claim without physical/geometry corrections.
- Tariffs are **date- and customer-class-specific**: preserve `effective_from`, `effective_to`, supply authority, meter, VAT, energy and non-energy components.

## Recommended open-first ingestion implementation

1. Download geospatial data from official downloadable files, with source receipt and checksum. Do not scrape a viewer when files exist.
2. For polygon files, validate CRS (EPSG:4326 public API, EPSG:32734 Cape Town analysis), geometry validity, confidence threshold and area.
3. Create immutable `source_snapshot` with licence proof and digest. Reprocessing creates a new snapshot/version.
4. Partition source datasets from user-authored roof polygons and private load data.
5. Use a tiled/cached rendering layer only for approved licences and within provider terms.
6. Quarterly geometry freshness review and on-change official tariff/regulation review; use effective dates, not just website update dates.

## Provider references

- Google footprint polygons: https://sites.research.google/gr/open-buildings/
- Google temporal building heights: https://sites.research.google/gr/open-buildings/temporal
- Earth Engine dataset details: https://developers.google.com/earth-engine/datasets/catalog/GOOGLE_Research_open-buildings-temporal_v1
- World Bank solar dataset: https://datacatalog.worldbank.org/search/dataset/0038641/world-photovoltaic-power-potential-pvout-gis-data-global-solar-atlas
- PVGIS API changelog: https://photovoltaic-geographic-information-system.ec.europa.eu/api/release-notes
- PVGIS API v6: https://photovoltaic-geographic-information-system.ec.europa.eu/api/v6/docs
- NASA POWER: https://power.larc.nasa.gov/docs/services/api/
- Cape Town Open Data: https://www.capetown.gov.za/city-connect/all-city-online-services/open-data-portal/
- CoCT 2023 building licence: https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_12/MapServer/11/iteminfo
- Cape Town older 2D building footprints: https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/Open_Data_Service/FeatureServer/86
- DFFE EGIS: https://www.dffe.gov.za/index.php/egis
- SAPVIA data description: https://sapvia.co.za/dataportal/page-about
- SAPVIA access options: https://sapvia.co.za/dataportal/page-options

## Risks not solved by open data alone

Grid hosting capacity, private electricity consumption, roof structural load, fire separation, title/owner consent, utility account class, legal land rights, panel installation costs, true micro-shading and engineered PV string configurations usually require customer-provided documents, site surveys, professional judgement, or operator confirmation. A no-paid-data product can still be **useful and honest** by making these blockers explicit.
