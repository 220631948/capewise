/**
 * ============================================================
 * FILE: docs/competitive/competitive-research-ledger.md
 * PURPOSE:
 *   Authoritative, structured 22-column Competitive Research Ledger
 *   tracking South African PropTech, GIS, and real estate analytics
 *   competitors with quantitative scoring, timeboxes, and CapeWise counter-strategies.
 *
 * RESPONSIBILITIES:
 *   - Maintain strict 22-column competitive intelligence ledger across all market actors
 *   - Record Base Score, Cape Town Multiplier, Adjusted Score, Threat, and Opportunity scores
 *   - Document capabilities, strengths, weaknesses, and three-tier advantages (Data, GIS, UX)
 *   - Track verification dates, confidence ratings, and next review dates per cadence
 *
 * ARCHITECTURE ROLE:
 *   Strategic intelligence and audit ledger consumed by product management,
 *   feature development, investor diligence, and market positioning.
 *
 * KEY ELEMENTS:
 *   - 22-Column Master Competitor Ledger Table
 *   - Quantitative Scoring Methodology & Weighting Formulas
 *   - Granular Competitor Profiles across Tier-1, Tier-2, and Tier-3
 *
 * DEPENDENCIES:
 *   - docs/competitive/competitive-landscape.md
 *   - docs/competitive/competitive-matrix.md
 *   - docs/competitive/competitive-evidence.md
 *   - docs/competitive/competitive-watchlist.md
 *
 * CHANGE NOTES:
 *   - 2026-09-10: Upgraded schema to complete 22-column specification.
 *
 * AI AGENT NOTES:
 *   - All 22 columns must remain strictly populated without skipping or truncating.
 * ============================================================
 */

# CapeWise Competitive Research Ledger & Scoring Matrix

## 1. Methodology & Quantitative Scoring Formulas

The Competitive Research Ledger provides an exhaustive, multi-dimensional audit of all property intelligence platforms operating in South Africa, with specific emphasis on the City of Cape Town metropolitan region.

Scoring Mechanics:
- **Base Score (out of 48):** Derived from the 24-dimension capability grid in `docs/competitive/competitive-matrix.md` (`FULL` = 2, `PARTIAL` = 1, `NONE` = 0).
- **Cape Town Multiplier:** Weighting factor reflecting local data depth, municipal zoning integration, and Western Cape market focus:
  - `1.5x`: Dedicated City of Cape Town municipal spatial coverage.
  - `1.2x`: Substantial Cape Town transactional depth and banking coverage.
  - `1.1x`: National platform with active Western Cape inventory.
  - `1.0x`: Generic national platform without regional specialization.
  - `0.9x`: Non-localized or experimental platform.
- **Adjusted Score:** $\text{Base Score} \times \text{Cape Town Multiplier}$.
- **Threat Score (0–100):** Weighted combination of brand dominance, distribution, data exclusivity, and market share.
- **Feature Opportunity Score (0–100):** Market gap size and potential value CapeWise unlocks by building capabilities the competitor lacks.

---

## 2. Master 22-Column Competitive Research Ledger

The table below documents the 22 standardized columns across all monitored competitors:

| # | COMPETITOR | CATEGORY | PRIORITY | BASE SCORE | CAPE TOWN MULTIPLIER | ADJUSTED SCORE | THREAT SCORE | FEATURE OPPORTUNITY SCORE | RESEARCH LEVEL | TIMEBOX | TIME USED | LAST VERIFIED | KEY CAPABILITIES | KEY STRENGTHS | KEY WEAKNESSES | DATA ADVANTAGE | GIS ADVANTAGE | UX ADVANTAGE | CAPE TOWN RELEVANCE | CAPEWISE RESPONSE | CONFIDENCE | NEXT REVIEW DATE |
| :-: | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :---: | :---: |
| 1 | **Lightstone Property** | Data & Valuation Monopolist | **P0** | 16 / 48 | 1.2x | **19.2** | 82 / 100 | 88 / 100 | Deep-Dive Level 3 | 120 mins | 110 mins | 2026-09-09 | National deeds registry, automated valuation models (AVM), estate agent subscription portal, bank risk scoring | 30-year deeds archive, institutional banking trust, statutory title deed verification | Pay-per-pull paywall (R150-R350), 3-minute PDF delay, zero interactive WebGIS, no live zoning rules | Exclusive bank valuation & transfer data pipe | Static parcel outlines only; zero 3D or spatial analysis | Legacy enterprise forms; slow multi-step checkout | High (National deeds coverage includes all Cape Town transfers) | Free instant due diligence drawer, live 3D cadastre, automated FY2025 rates calculations | High (98%) | 2026-09-23 |
| 2 | **Property24 (Naspers)** | Advertising Listing Portal | **P0** | 9 / 48 | 1.1x | **9.9** | 75 / 100 | 85 / 100 | Deep-Dive Level 3 | 90 mins | 85 mins | 2026-11-10 | Residential sales/rentals listings, agent directory, suburb price trends, basic bond repayment calculator, suburb-specific property pages accessible via `/for-sale/cape-town/western-cape/<code>` and `/property-values/cape-town/western-cape/<code>` | Massive consumer brand traffic, ubiquitous listing inventory, polished responsive mobile app, suburb-level property pages accessible | Consumer focus only, zero municipal rates calculations, no zoning scheme checks | High consumer search volume and active asking prices | Google Maps pins only; zero cadastral parcels or spatial layers | Excellent consumer browsing UX, search alerts, saved properties | High (Cape Town is their premier high-value transaction market) | Evidence-grounded spatial intelligence; turn passive browsing into actionable deal underwriting | High (95%) | 2026-11-10 |
| 3 | **CCT CityMap Viewer** | Municipal Open GIS Portal | **P0** | 15 / 48 | 1.5x | **22.5** | 68 / 100 | 78 / 100 | Deep-Dive Level 3 | 90 mins | 80 mins | 2026-09-09 | 700k+ cadastral parcels, DMS 2015 zoning overlays, environmental overlays, stormwater catchments | 100% authoritative municipal source data, complete boundary rings, official zoning records | Archaic 2000s desktop GIS UI, zero financial calculations, no CMA, not mobile responsive | Direct primary municipal GIS and zoning data repository | Complete vector polygons; poor client-side render speed (8.4s) | Heavy, confusing desktop toolbar; unusable on mobile | Absolute (100% focused on City of Cape Town metropolitan boundary) | Sub-1.8s MapLibre GL rendering, automated rate calculations, modern analyst UX, mobile-first design | High (99%) | 2026-09-23 |
| 4 | **Propple** | BTL Financial Analytics | **P1** | 7 / 48 | 1.0x | **7.0** | 52 / 100 | 72 / 100 | Focused Level 2 | 60 mins | 55 mins | 2026-09-08 | Buy-to-let yield forecasting, SARS tax depreciation (Section 13sex), cashflow forecasting | Clean financial models, South African tax rule automation, investor-friendly metrics | Zero spatial GIS intelligence, entirely reliant on manual user input, no automated parcel lookup | Structured BTL investor cashflow parameters | Zero (no mapping engine or geospatial features) | Clean modern dashboard for spreadsheet replacement | Medium (Generic national tax calculations; no Cape Town rates) | Integrate automated spatial parcel attributes directly into financial underwriting deal pipeline | High (90%) | 2026-10-06 |
| 5 | **Property AI** | Predictive ML PropTech | **P1** | 5 / 48 | 0.9x | **4.5** | 48 / 100 | 70 / 100 | Focused Level 2 | 60 mins | 50 mins | 2026-09-08 | Automated property valuation algorithms, market trend prediction, basic suburb sentiment | Modern branding, AI-first marketing narrative, simple landing experience | Black-box hallucinations, lack of statutory grounding, unverified valuation figures | Proprietary machine learning regression models | Minimal (Static pin maps; no cadastral integration) | Sleek conversational interface | Medium-Low (General South African property markets) | Evidence-grounded AI agent (Decision D16/D17) with citations from verified municipal records | Medium (85%) | 2026-10-06 |
| 6 | **Proply** | CMA & Proposal Decks | **P1** | 6 / 48 | 0.9x | **5.4** | 40 / 100 | 65 / 100 | Focused Level 2 | 45 mins | 40 mins | 2026-09-07 | Agent digital listing presentations, comparative market analysis templates, client proposal tracking | High-quality visual presentation templates, agency branding, mobile client viewing | Pure presentation layer; zero computational depth, no zoning or planning checks | Agent-provided listing data and manual comps | Zero (Embedded static map snippets only) | Modern presentation deck builder for estate agents | Medium (Used by luxury agencies in Atlantic Seaboard) | 1-Click Due Diligence dossier generation combining statutory zoning, municipal rates, and CMA | High (90%) | 2026-10-06 |
| 7 | **DEEDSOnline / Lexis** | Deeds & Legal Conveyancing | **P2** | 6 / 48 | 1.0x | **6.0** | 38 / 100 | 60 / 100 | Recon Level 1 | 45 mins | 35 mins | 2026-09-06 | Direct Deeds Office electronic searches, title deed copies, bond registration lookups | Direct legal connection to national deeds offices, legal standing in court | High per-search cost, confusing legal document format, zero visualization or GIS | Direct Deeds Office record feed | Zero (Textual search query interface only) | Complex legal search forms; steep learning curve | High (National deeds coverage includes Cape Town Deeds Office) | Transparent automated erf cadastre with zero per-search fee for base due diligence | High (92%) | 2026-11-03 |
| 8 | **TPN Credit Bureau** | Rental & Tenant Vetting | **P2** | 5 / 48 | 1.0x | **5.0** | 35 / 100 | 55 / 100 | Recon Level 1 | 45 mins | 30 mins | 2026-09-06 | Tenant payment behavior index, lease agreement generation, rental delinquency tracking | Dominant tenant payment database in SA, legal residential leasing compliance | Strictly post-acquisition operational tool; zero acquisition or planning features | Proprietary national tenant payment performance records | Zero (Non-spatial database) | Agent-oriented credit vetting portal | Medium-High (High density of rental stock in Cape Town) | Focus on pre-acquisition due diligence, zoning suitability, and spatial yield optimization | High (90%) | 2026-11-03 |
| 9 | **DeedsWeb (DALRRD)** | Government Mainframe | **P3** | 4 / 48 | 1.0x | **4.0** | 20 / 100 | 50 / 100 | Recon Level 1 | 30 mins | 25 mins | 2026-09-05 | Official state ownership registry, bond tracking, surveyor-general erf matching | Ultimate statutory source of truth for South African property ownership | 1990s mainframe terminal UI, account deposits required, session timeouts | Authoritative state land registry database | Zero (Raw tabular outputs; no spatial coordinates) | Completely archaic government web interface | High (Statutory land registry for all Cape Town erven) | Ingest open municipal cadastre layers directly to deliver immediate visual ownership insights | High (95%) | 2026-12-01 |
| 10 | **AfriGIS** | Spatial Data & Routing | **P2** | 12 / 48 | 1.1x | **13.2** | 45 / 100 | 62 / 100 | Focused Level 2 | 60 mins | 45 mins | 2026-09-07 | Enterprise geocoding, street network routing, spatial boundaries, master address databases | High enterprise geospatial accuracy, postal code indexing, logistics routing | Closed B2B enterprise pricing, no out-of-the-box property analytics or rates calculators | Proprietary South African street and address databases | Enterprise GIS services and custom spatial solutions | API-centric; lacks intuitive end-user due diligence portal | High (Comprehensive spatial addressing across Cape Town) | Open-data-first architecture (OSM + CoCT REST) with specialized urban property intelligence | High (88%) | 2026-11-03 |
| 11 | **Cape Town Property Prices** | Municipal Valuation & PropTech | **P0** | 16 / 48 | 1.5x | **24.0** | 70 / 100 | 85 / 100 | Deep-Dive Level 3 | 90 mins | 85 mins | 2026-11-10 | GV2025 roll (925,531 properties, 727 suburbs), municipal map with ~25 layers, per-suburb directory (`/suburb/<name>`), AIT arithmetic tier (R500/month or R4,000/year), 5-month sales maturation curve, `/sales` page | Complete municipal roll coverage, editorial honesty (published error bars), free without account | No entitlement computation, no AVM, subscriber-gated CSV/PDF export, 5-month sales lag, parent-parcel-only coordinates for sectional titles | Official CoCT GV2025 roll, authoritative municipal values | 25 map layers including 3 AIT-badged planning layers, quantile colouring | Clean visitor experience, no account required, explicit limitations published | Absolute (100% focused on City of Cape Town municipal roll) | Compete on entitlement computation (what may be built), not price transparency; match provenance discipline | High (95%) | 2026-11-24 |

---

## 3. Key Findings & Strategic Takeaways

1. **The Spatial-Financial Void — Narrowed:**
   - CCT CityMap has accurate spatial data but **zero** financial insight.
   - Lightstone and Propple have financial calculations but **zero** spatial GIS capability.
   - Cape Town Property Prices binds municipal valuation rolls to spatial layers and publishes per-suburb financial statistics, but explicitly declines to model value or compute entitlement. Publishes suburb-level pages (`/suburb/<name>`) and a sales page (`/sales`).
   - **CapeWise remains the only platform combining spatial GIS, statutory financial calculus, *and* entitlement computation (what may lawfully be built) in one interactive surface.**

2. **The Pay-Per-Pull Vulnerability:**
   Incumbents (Lightstone, DEEDSOnline) are trapped in an outdated pay-per-pull transactional monetization model (R95–R350 per query). CapeWise's instant interactive model democratizes due diligence, reducing search friction to zero.

3. **Statutory Zoning as the Uncontested Moat:**
   While portals show photos and prices, property developers and investors urgently require development rights (DMS 2015, permissible height, floor factor, secondary dwelling allowances). CapeWise's Planning Intelligence Suite remains uncontested in the private software sector.
