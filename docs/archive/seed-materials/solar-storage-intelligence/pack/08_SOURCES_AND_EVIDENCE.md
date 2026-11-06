<!--
FILE: docs/archive/seed-materials/solar-storage-intelligence/pack/08_SOURCES_AND_EVIDENCE.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# 08 | Official-source evidence ledger and freshness rules

**Checked:** 2026-10-20, Africa/Johannesburg.  
**Caution:** This is a source discovery and product-planning register, not evidence that all URLs/data interfaces are stable, that usage licences will never change, or that published rules necessarily apply to a particular property. Re-evaluate effective dates and conditions before investment advice or production publication.

## Critical official primary evidence

| Ref | Publisher | What it supports / notable caveat | Link |
|---|---|---|---|
| S01 | Google Research | Open Buildings V3 footprints openly licensable CC BY 4.0 or ODbL | https://sites.research.google/gr/open-buildings/ |
| S02 | Google Research | Open Buildings 2.5D Temporal: 2016–2023, 4m effective data, estimated heights; dual CC BY/ODbL licence | https://sites.research.google/gr/open-buildings/temporal |
| S03 | Google Earth Engine docs | Data description, bands and access; Earth Engine platform itself may have distinct billing/account terms | https://developers.google.com/earth-engine/datasets/catalog/GOOGLE_Research_open-buildings-temporal_v1 |
| S04 | World Bank Open Data | PVOUT Global Solar Atlas GIS data public and CC BY 4.0 | https://datacatalog.worldbank.org/search/dataset/0038641/world-photovoltaic-power-potential-pvout-gis-data-global-solar-atlas |
| S05 | JRC PVGIS | **Breaking 2026-10-19** POST body parameters; 2025 data; **2026-07-23** snake_case keys | https://photovoltaic-geographic-information-system.ec.europa.eu/api/release-notes |
| S06 | JRC PVGIS | v6 API docs, schema and reference/licence endpoints. Some static UI text may lag the release notes. | https://photovoltaic-geographic-information-system.ec.europa.eu/api/v6/docs |
| S07 | EC Joint Research Centre | PVGIS 5 guide states free and unrestricted results; do not silently assume version 6 ToS identical | https://joint-research-centre.ec.europa.eu/photovoltaic-geographical-information-system-pvgis/using-pvgis-5/pvgis-5-user-manual_en |
| S08 | NASA POWER | Free worldwide climate data, API usage and coarse gridding limitations | https://power.larc.nasa.gov/docs/tutorials/service-data-request/api/ |
| S09 | City of Cape Town | Open Data Portal public access and policy; each GIS item terms still need review | https://www.capetown.gov.za/city-connect/all-city-online-services/open-data-portal/ |
| S10 | CoCT GIS | 2023 LiDAR building footprints licence **only unrestricted non-commercial** (commercial reproduction permission needed) | https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_12/MapServer/11/iteminfo |
| S11 | CoCT GIS | Older rooftop footprint service through 2015: copyright, no positive commercial licence in iteminfo | https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/Open_Data_Service/FeatureServer/86/iteminfo |
| S12 | SAPVIA | Public dashboard tracks national/segment capacity, member-only provincial data, GTI full spatial product | https://sapvia.co.za/dataportal/page-about |
| S13 | SAPVIA | Provincial datasets member-only; complete spatial data through GTI contact/purchase | https://sapvia.co.za/dataportal/page-options |
| S14 | City of Cape Town | 2026/27 electricity tariffs effective 2026-07-01; official approved annexure linked there | https://www.capetown.gov.za/work-and-business/meet-the-city/the-city-budget/city-wide-tariffs/ |
| S15 | City of Cape Town | Residential TOU optional, AMI required, fixed admin/capacity charges | https://www.capetown.gov.za/family-and-home/residential-utility-services/residential-electricity-services/the-cost-of-electricity/ |
| S16 | City of Cape Town | City SSEG authorisation/approved inverter and grid-tied policy | https://www.capetown.gov.za/family-and-home/greener-living/saving-electricity-at-home/going-solar/ |
| S17 | City of Cape Town | SSEG application categories and authority | https://www.capetown.gov.za/city-connect/apply/municipal-services/electricity/apply-for-authorisation-to-install-an-embedded-generation-system/ |
| S18 | City of Cape Town | 2026 municipal planning amendment and consolidated by-law; check commencement | https://www.capetown.gov.za/work-and-business/planning-portal/regulations-and-legislations/planning-by-law/ |
| S19 | City of Cape Town | Heritage overlays/property screening link | https://www.capetown.gov.za/work-and-business/commercial-properties/build-or-renovate-your-property/your-heritage-site-or-building/ |
| S20 | Eskom | 2026-09-30 extension of eligible small SSEG registration-fee waiver **until further notice** | https://www.eskom.co.za/eskom-extends-assistance-to-customers-to-register-their-grid-tied-solar-installations-in-the-interests-of-safe-grid-integration-and-customer-value-in-line-with-international-best-practice/ |
| S21 | Eskom | Eskom-direct SSEG registration process; older FAQ date may conflict with later waiver release | https://www.eskom.co.za/distribution/small-scale-embedded-generators/ |
| S22 | DFFE | Free downloadable environmental geodata + legally relevant screening portal | https://www.dffe.gov.za/index.php/egis |
| S23 | DFFE | 2024 low/medium-sensitivity solar/BESS environmental exclusion norms, conditional only | https://www.dffe.gov.za/mediareleases/creecy_solarphotovoltaicbatteryexclusion_adoption |
| S24 | SARS | Residential solar tax credit **expired** after 2023-03-01–2024-02-29 qualifying period | https://www.sars.gov.za/types-of-tax/personal-income-tax/filing-season/solar-tax-rebate/ |

## Source conflicts and resolution policy

### CoCT residential winter peak: VAT arithmetic discrepancy
- City residential TOU webpage lists **781.07 c/kWh excl. VAT** and **893.23 c/kWh incl. VAT** for high-demand peak.
- At 15% VAT, 781.07 × 1.15 = **898.2305 c/kWh**; figure differs by 5.00 c/kWh from page.
- Actions: read City **approved 2026/27 Annexure 6** and page source date; note invoice/VAT applicability; ask official confirmation for any remaining discrepancy; version confirmed numbers in production. Never automatically "repair" an authority's published number without logging evidence and review.

### Eskom waiver duration
- Some 2026 Eskom FAQ material still mentions older **2026-09-30** deadline.
- Dated Eskom 2026-09-30 news announcement extends waiver **until further notice** for eligible up-to-50-kVA customer systems. Applies to Eskom-direct, not municipal, connections.
- Actions: follow newest primary dated release, keep older conflicting text in evidence register and watch for new official change.

### PVGIS API schema freshness
- v6 Swagger/Redoc introductory copy may continue to display pre-2026-10-19 coverage period while release notes announce 2025 data/global land coverage.
- Actions: use changelog + live OpenAPI endpoint tests as current contract, keep source conflict marker rather than assuming either descriptive page completely up-to-date.

### CoCT planning amendment effective date
- City states 2026 planning amendment **approved 2026-08-20**, with 2026 consolidated document posted **2026-10-09**. Approval is not identical to commencement; read proclamation to set applicable effective period.

## Scheduled re-verification (once built)

- **Daily/weekly** official regulation, tariff and API release-note diffs if source permits; send to human reviewer only.
- **At municipal tariff effective transition**, recheck all current tariff plans and assumptions; automatically mark simulations stale when effective period changes.
- **Quarterly** licences, API ToS, dataset availability and geometries; when licence becomes more restrictive, immediately halt affected new outputs and evaluate recall/reassessment.
- **Per report** persist source URL, publisher, checksum/ETag if available, source snapshot, licence, effective date, extraction/verification dates, confidence and decision-maker.

## What is not established by this research

- Commercial permission for rehosting all CoCT, WCG, municipal or third-party map services.
- Exact citywide rooftop buildable area, present rooftop roof slope, site grid capacity, title/servitudes or permitted installation capacity.
- Binding interpretation of current generation-licensing exemptions, SANS/NRS requirements, environmental approvals or municipal rates for a given property.
- Current SAPVIA membership dues or third-party commercial contract values, not needed to build MVP.
- A production PVGIS v6 request/response schema verified end-to-end over network: perform in next agent integration phase.
