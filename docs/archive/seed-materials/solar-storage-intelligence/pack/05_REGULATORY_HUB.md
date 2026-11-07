<!--
FILE: docs/archive/seed-materials/solar-storage-intelligence/pack/05_REGULATORY_HUB.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# 05 | Central policy, regulatory, tariff and tax knowledge base

## Product purpose

One location-aware **Solar Rules Navigator** answers: "For this property, installation type and date, which authorities and obligations appear relevant, what is confirmed, what is unknown, and where is the official evidence?" It must NEVER output legally binding approval, building compliance, grid hosting-capacity confirmation or tax eligibility without appropriate professional review.

## Authority resolution (do not assume!)

1. Input point/address + user-confirmed electricity account/supplier.
2. Identify municipality and available official electricity distribution licence area reference **only when licensed data may be used**; distribution service differs within metro limits.
3. If uncertain, return `PROVIDER_UNKNOWN` and request customer's municipal/Eskom bill; never infer supplier from city boundaries alone.
4. Determine use category (residential, C&I, utility), AC inverter capacity, PV DC capacity, battery configuration, off-grid/parallel connection/export, owner/tenant and heritage context.
5. Generate only rules with matching effective dates and predicates; no catch-all assumptions.

## Rules taxonomy

| Dimension | Authority | Data/document | Outcome type |
|---|---|---|---|
| Electrical supply and connection | CoCT Electricity or Eskom Distribution | SSEG authorization, standards, inverter certification, meter/excess export | Required steps + link to official application |
| Electrical installation safety | National electrical rules and qualified installers | CoC, SANS / applicable NRS compliance, connection studies | Professional verification required |
| Municipal planning | City of Cape Town | Municipal Planning By-law, Development Management Scheme, land use/zoning | Contextual warning / consent may be required |
| Heritage | CoCT planning / relevant heritage body | Heritage overlay and statutory approvals | Manual heritage review |
| Environmental | DFFE and relevant environmental authorities | NEMA EIA Screening Tool; solar/BESS exclusion norms where applicable | Confirm screening, suitability and exemption conditions |
| National electricity regulation | NERSA and applicable generation legislation | Licence/exemption/registration rules, codes | Regulatory counsel / distributor confirmation |
| Financial support | City/Eskom/treasury | Annual feed-in tariffs, SSEG incentive, AMI and fixed charges | Versioned economic facts |
| Tax | SARS | Valid tax periods and applicable provisions | Current rule, eligibility must be assessed by adviser |
| Rates/land | City/local government | Property rates, zoning rights, leases, servitudes, public land disposal | Site-specific confirmation required |

## High-value source-specific notes, 2026-10-20

### Cape Town

- City SSEG authorisation is required for roof solar in the **City electricity supply area**. The City states new PV and/or battery applications are treated as grid-tied since October 2023 and must use approved inverter, professional sign-off and authorization before energizing; historical or true stand-alone arrangements require reading the official guidance, not extrapolation.
- City 2026 consolidated Municipal Planning By-law exists. The City's planning page lists a **2026 amendment approved August 20, 2026**; check actual commencement/proclamation, not approval date alone.
- Heritage Protection Overlay (HPO) can affect roof alterations. A GIS hit is only a screening flag; listed or not-yet-mapped sites may need human assessment.
- CoCT 2026/27 electricity tariffs effective July 1, 2026; source-specific customer class, VAT, fixed services/capacity charges, AMI fees and feed-in conditions apply.
- 2026/27 draft/amended annexures are not necessarily the approved controlling documents. Require approved tariff annexure + effective date + reviewer on publication.

### Eskom

- Eskom SSEG registration is a distributor-specific pathway for directly Eskom-supplied property. The **2026-09-30 Eskom press release** says eligible customer-owned generation systems up to 50 kVA get registration-related fee waivers **until further notice**. Do not apply to municipal customers. Set watch for termination, not a fixed expiry.
- The current Eskom SSEG page has older fee-waiver dates in FAQ content; prefer the dated 30 September release for this particular claim and flag a source conflict.
- Don't infer eligibility solely from nameplate kWp; official capacity classification and conditions control.

### Environmental

- DFFE provides public geospatial data and the national screening tool. The DFFE describes 2024 norms that can exclude specified solar PV or battery storage developments in confirmed low/medium sensitivity areas subject to conditions. **No blanket EIA exemption**: project-specific activity, location and conditions must be reviewed.

### Tax

- SARS confirms the **personal rooftop solar tax credit** for qualifying panels applied to 1 March 2023 through 29 February 2024, not automatically to a new 2026 installation.
- Business tax incentives and amortization must be separately verified for current tax year, taxpayer status, installation/in-service date and approved assets. Do not infer eligibility from marketing newsletters.

## Rule and evidence model

```json
{
  "rule_key":"cct_sseg_authorisation",
  "authority":"City of Cape Town",
  "jurisdiction":"CCT_ELECTRICITY_SUPPLY_AREA",
  "predicates":{"in_city_supply_area":true,"technology":["solar_pv","battery_with_inverter"]},
  "outcome":{"type":"AUTHORISATION_REQUIRED","official_application_url":"https://www.capetown.gov.za/city-connect/apply/municipal-services/electricity/apply-for-authorisation-to-install-an-embedded-generation-system/"},
  "effective_from":null,
  "effective_to":null,
  "official_source_url":"https://www.capetown.gov.za/family-and-home/greener-living/saving-electricity-at-home/going-solar/",
  "verification_date":"2026-10-20",
  "review_status":"HUMAN_REVIEW_REQUIRED_BEFORE_PRODUCTION"
}
```

Do **not** silently set `effective_from` to a date just because a page was crawled then. For the 2026 planning amendment, check promulgation/effective date in the primary gazette, not just the Council approval date.

## Customer UX: a contextual compliance journey

**Tabs**: `Overview`, `Municipal`, `Electricity`, `Heritage/Zoning`, `Environmental`, `National`, `Tax & Funding`, `Tariffs`, `Sources`.

**Regulation cards** display:
- Official title and jurisdiction; authority, start/end dates, document version, verified timestamp.
- What triggers relevance: e.g., Grid-tied rooftop PV, City-supplied connection, export-enabled inverter.
- `Applicable`, `Likely`, `Manual review`, `Not determined`, `Historically applicable` state; explained threshold.
- Official source URL and 1–3 sentence fair summary, affected workflow steps.
- Unknowns that must be checked with installer, electricity provider, planner or SARS tax adviser.

**Customer checklist** (generated from rules): verify ownership consent → tariff/meter/provider → permitted export or zero-export → City/Eskom authorisation → approved inverter and electrical sign-off → heritage/planning checks if flagged → environmental screening if required → procurement and financing → final engineering review.

## Change-monitoring workflow

Daily/weekly crawl only sites permitting automated access and within rate limits; process public RSS, notices and official source pages when available. When content hash changes: create candidate evidence → diff → assess which rules/tariffs and reports might be impacted → independent secondary official verification → human approval → publish new immutable version → mark old reports `REASSESSMENT_RECOMMENDED` when material. **No agent-issued binding interpretation or automatic customer notification of a disputed legal claim.**

## Source links

- https://www.capetown.gov.za/family-and-home/greener-living/saving-electricity-at-home/going-solar/
- https://www.capetown.gov.za/city-connect/apply/municipal-services/electricity/apply-for-authorisation-to-install-an-embedded-generation-system/
- https://www.capetown.gov.za/work-and-business/planning-portal/regulations-and-legislations/planning-by-law/
- https://www.capetown.gov.za/work-and-business/commercial-properties/build-or-renovate-your-property/your-heritage-site-or-building/
- https://www.capetown.gov.za/work-and-business/meet-the-city/the-city-budget/city-wide-tariffs/
- https://www.eskom.co.za/eskom-extends-assistance-to-customers-to-register-their-grid-tied-solar-installations-in-the-interests-of-safe-grid-integration-and-customer-value-in-line-with-international-best-practice/
- https://www.eskom.co.za/distribution/small-scale-embedded-generators/
- https://www.dffe.gov.za/index.php/egis
- https://www.dffe.gov.za/mediareleases/creecy_solarphotovoltaicbatteryexclusion_adoption
- https://www.sars.gov.za/types-of-tax/personal-income-tax/filing-season/solar-tax-rebate/
