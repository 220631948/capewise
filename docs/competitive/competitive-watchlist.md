<!--
 * ============================================================
 * FILE: docs/competitive/competitive-watchlist.md
 * PURPOSE:
 *   Dynamic competitive intelligence watchlist, priority queue,
 *   review cadences, and automated trigger event response matrices
 *   for South African PropTech, GIS, and real estate analytics.
 *
 * RESPONSIBILITIES:
 *   - Categorize competitors into dynamic monitoring queues (NOW, NEXT, WATCH, DEFER, IGNORE)
 *   - Define strict review cadences based on competitive priority (P0 to P3)
 *   - Establish trigger event matrices and pre-planned CapeWise strategic responses
 *   - Monitor feature launches, pricing pivots, API changes, and M&A activities
 *
 * ARCHITECTURE ROLE:
 *   Operational intelligence playbook guiding product roadmap adjustments,
 *   counter-feature engineering, and strategic moat preservation.
 *
 * KEY ELEMENTS:
 *   - Dynamic Priority Queues (NOW, NEXT, WATCH, DEFER, IGNORE)
 *   - Priority-Driven Review Cadence Schedules (P0: 2-4 wks, P1: 4-8 wks, P2: 8-12 wks)
 *   - 6 Trigger Event Response Matrices
 *   - Market Intelligence Scanners and Early Warning Indicators
 *
 * DEPENDENCIES:
 *   - docs/competitive/competitive-landscape.md
 *   - docs/competitive/competitive-matrix.md
 *   - docs/competitive/competitive-evidence.md
 *
 * CHANGE NOTES:
 *   - 2026-09-10: Created for Antigravity Boost Product Evolution Campaign.
 *
 * AI AGENT NOTES:
 *   - Maintain realistic market observations without underestimating incumbents.
 * ============================================================
 -->

# CapeWise Dynamic Competitive Watchlist & Trigger Matrices

## 1. Dynamic Monitoring Queue

The competitive watchlist categorizes South African property technology actors into five operational buckets based on their immediate market threat, feature velocity, and overlap with CapeWise's core positioning:

```
+-----------------------------------------------------------------------------------------+
|                                    1. NOW QUEUE                                         |
|  High threat, active feature releases, core overlap. Review Cadence: Bi-Weekly (2-4 wks)|
|  - Lightstone Property (Valuation & Banking Data Monopolist)                            |
|  - Property24 (Dominant Consumer Portal & Traffic Monopolist)                           |
|  - City of Cape Town CityMap Viewer (Authoritative Municipal Open GIS)                 |
+-----------------------------------------------------------------------------------------+
                                             |
+-----------------------------------------------------------------------------------------+
|                                    2. NEXT QUEUE                                        |
|  Emerging threat, modern tech stack, niche overlap. Review Cadence: Monthly (4-8 wks)   |
|  - Propple (BTL Investment Cashflow & Tax Modeling)                                     |
|  - Property AI (Predictive ML & Automated Property Valuations)                          |
|  - Proply (Agent CMA & Digital Listing Proposals)                                       |
+-----------------------------------------------------------------------------------------+
                                             |
+-----------------------------------------------------------------------------------------+
|                                    3. WATCH QUEUE                                       |
|  Adjacent infrastructure, potential entrants. Review Cadence: Quarterly (8-12 wks)      |
|  - TPN Credit Bureau (Rental payment performance & tenant vetting)                      |
|  - DEEDSOnline / Lexis Convey (Deeds office batch searches & conveyancing)               |
|  - AfriGIS (Enterprise spatial routing & master address databases)                      |
|  - Esri South Africa (Enterprise municipal WebGIS vendor)                               |
+-----------------------------------------------------------------------------------------+
                                             |
+-----------------------------------------------------------------------------------------+
|                         4. DEFER QUEUE           |          5. IGNORE QUEUE             |
|  Niche agent tools, non-competing CRMs           |  Legacy mainframes & low-intent sites|
|  - Prop Data (Agent Website CMS)                 |  - DeedsWeb / Windeed Raw Telnet     |
|  - Flow Living (Social media ad automation)      |  - Gumtree / JunkMail Classifieds    |
|  - Stash Property (Australian model variant)     |  - Generic Global PropTech (Zillow)  |
+-----------------------------------------------------------------------------------------+
```

---

## 2. Review Cadence & Ownership Matrix

| Tier | Priority | Competitors Included | Review Cadence | Operational Owner | Core Monitoring Scope |
| :--- | :---: | :--- | :---: | :--- | :--- |
| **NOW** | **P0** | Lightstone, Property24, CCT CityMap | **Every 2–4 Weeks** | Product Lead + GIS Lead | API paywall changes, new valuation rolls, vector map features, tariff shifts. |
| **NEXT** | **P1** | Propple, Property AI, Proply | **Every 4–8 Weeks** | Strategy Lead | AI model updates, pricing tier pivots, BTL calculation changes, mobile app releases. |
| **WATCH** | **P2** | TPN, DEEDSOnline, AfriGIS, Esri SA | **Every 8–12 Weeks** | Engineering Lead | Enterprise contract tenders, municipal GIS procurement, deeds office data digitization. |
| **DEFER** | **P3** | Prop Data, Flow Living | **Annual / As Triggered** | Marketing Lead | Marketing messaging, agent partnership announcements. |
| **IGNORE**| **P4** | DeedsWeb, Gumtree | **Archived** | Automated Scanner | None unless major corporate acquisition or reboot occurs. |

---

## 3. Trigger Event Response Matrices

### Trigger 1: Competitor Launches Interactive WebGIS Vector Mapping
- **Detection Signal:** A competitor (e.g., Lightstone or Property24) replaces static static map screenshots with MapLibre, Mapbox, or Leaflet vector tiles with selectable parcel boundaries.
- **Risk Level:** HIGH (Eats into CapeWise's primary visual differentiator).
- **Automated Verification:**
  - Measure initial tile load latency, FPS rendering performance, and bundle weight.
  - Test polygon selection responsiveness on mobile viewport.
- **CapeWise Counter-Measure:**
  1. Accelerate release of **3D Building Massing & Solar Contour Analysis** (which competitors cannot easily replicate without heavy WebGL engines).
  2. Highlight CapeWise's **500m Deterministic Catchment & Statutory Buffer Engine** (going beyond passive viewing into active spatial computation).
  3. Emphasize CapeWise sub-50ms offline cadastre index and zero-login interactive inspection drawer.

---

### Trigger 2: Competitor Adds Statutory Municipal Zoning & DMS Rules
- **Detection Signal:** A portal begins displaying CoCT Development Management Scheme (DMS 2015) codes, height limits, or floor factors on property listings.
- **Risk Level:** MEDIUM-HIGH (Encroaches on CapeWise's planning intelligence moat).
- **Automated Verification:**
  - Audit depth of coverage: Is it just a static label (e.g., "SR1") or an interactive scheme calculator (permissible coverage, setback rules, second dwelling allowances)?
- **CapeWise Counter-Measure:**
  1. Expose our **1-Click Planning Studio Workflow** (`/app/planning`), generating complete advisory zoning certificates and second dwelling feasibility reports.
  2. Release automated **CoCT Planning Application Tracker** showing historical rezoning approvals, departures, and active neighbor objections within 500m.

---

### Trigger 3: Competitor Introduces Free Tier or Lowers Paywall Costs
- **Detection Signal:** Lightstone or DEEDSOnline reduces per-report pricing below R50 or launches a free search tier to defend against churn.
- **Risk Level:** MEDIUM.
- **CapeWise Counter-Measure:**
  1. Retain CapeWise **Free Explorer Model** with unlimited parcel inspections and basic due diligence summaries.
  2. Shift marketing narrative to **Time-To-Insight**: "Why wait 3 minutes for a PDF when CapeWise gives you live 3D GIS in 1.2 seconds?"
  3. Expand **Deal Pipeline & Kanban CRM Integration** (`useDeals.ts`) to make CapeWise the sticky workflow tool for daily deal tracking, not just a one-off report generator.

---

### Trigger 4: City of Cape Town Releases General Valuation (GV2025) Roll
- **Detection Signal:** Official gazetting of GV2025 valuation roll by City Council; municipal notices sent to property owners.
- **Opportunity Level:** VERY HIGH (Massive surge in property owner queries and rate objection demand).
- **CapeWise Action Plan:**
  1. Ingest full GV2025 valuation roll data into Firestore cadastre within 48 hours of public gazette.
  2. Launch **CapeWise GV2025 Rates Comparison Tool**, calculating exact valuation delta (GV2022 vs GV2025) and tax impact using canonical `coctFY2025()`.
  3. Provide 1-click **Statutory Valuation Objection Dossier Generator**, arming owners with comparable sales evidence to dispute inflated municipal rates.

---

### Trigger 5: Deeds Office Digitization / Open Data Initiative
- **Detection Signal:** Department of Agriculture, Land Reform and Rural Development (DALRRD) exposes public REST APIs for deeds transfer records.
- **Opportunity Level:** HIGH (Bypasses legacy DeedsWeb and Lightstone data monopolies).
- **CapeWise Action Plan:**
  1. Immediately connect CapeWise Agent Core (`arcGisQuery.ts`) to the open deeds endpoints.
  2. Pass cost savings directly to users by providing real-time deeds ownership history at zero cost.

---

### Trigger 6: Emerging AI Competitor Launches "AI Property Valuer"
- **Detection Signal:** New PropTech startup launches generative AI property chatbot or valuation assistant.
- **Risk Level:** LOW-MEDIUM (Prone to hallucinations and regulatory backlash without evidence grounding).
- **CapeWise Counter-Measure:**
  1. Publicly audit competitor outputs for statutory compliance: Do they fabricate property rates? Do they hallucinate zoning rules?
  2. Reinforce CapeWise's **Evidence-Grounded AI Agent** protocol (Decision D16/D17, AGENTS.md §12): Every statement is strictly backed by Tier 0 (computed) or Tier 1 (statutory CoCT) evidence with transparent audit trails.
