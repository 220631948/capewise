<!--
FILE: docs/specifications/09-COMMERCIAL-FEATURE-ROADMAP.md
PURPOSE: Verbatim-imported mirror of the CapeWise Commercial Feature Roadmap PDF — the citable
  source for commercial sequencing claims (phases, revenue tiers, REV-## features, prioritization
  matrix, ARR milestones) referenced by docs/planning/10-DELIVERY-WAVES.md.
LAST-VERIFIED: 2026-10-07
CHANGE NOTES:
  - Initial import from /home/mr/Downloads/CapeWise_Commercial_Feature_Roadmap.pdf (3 pages,
    created 2026-10-07 per PDF metadata). Stable RM-### IDs assigned at import; source REV-##
    tags preserved as printed.
  - No reconciliation with the Wave 0–7 model was performed here; the planning tree owns that.
-->

# 09 — Commercial Feature Roadmap (PDF Mirror)

## 1. Provenance and authority

| Field | Value |
|---|---|
| Source document | `/home/mr/Downloads/CapeWise_Commercial_Feature_Roadmap.pdf` |
| Source title (printed) | "CAPEWISE URBAN PROPERTY INTELLIGENCE — Commercial Product Roadmap / Commercial Feature Roadmap & Monetization Engine" |
| Source footer (every page) | "Confidential — City of Cape Town & Western Cape Spatial Strategy" |
| PDF metadata | 3 pages; Producer "ReportLab PDF Library"; CreationDate `D:20261007132714+00'00'`; Author/Title "(anonymous)" |
| Import date | 2026-10-07 |
| Authority | **COMMERCIAL ROADMAP — strategic sequencing only.** Every item herein is PLANNED at best, never CURRENT. Presence in this roadmap implies **no commitment** (financial, temporal, or contractual). Feature status is decided by code and `docs/planning/` gates, not by this file. |

## 2. Mirrored content (stable IDs `RM-###`)

Text in "Stated (verbatim)" blocks is quoted from the PDF; date, duration, price, and metric
strings are reproduced exactly as printed, including any internal inconsistencies (see §5).

### RM-001 — Section 1: Executive Summary & Market Whitespace

> Stated (verbatim): "South Africa's property technology ecosystem is structurally fragmented. Incumbent valuation monopolists (Lightstone) lock deeds data behind high-friction pay-per-pull PDF walls (R95–R350 per report) without spatial interactivity. Listing portals (Property24) focus strictly on consumer advertising with asking prices that deviate 15–30% from registered transfers. The City of Cape Town (CityMap) maintains authoritative cadastre data but lacks financial underwriting, mobile usability, and due diligence workflows. CapeWise establishes a new category: Evidence-Led Urban Property Intelligence, bridging spatial cadastre, statutory zoning bylaws (DMS 2015), and municipal property rates (GV2025). This roadmap targets high-yield commercial features that drive customer acquisition, ARR expansion, and defensible enterprise moats."

### RM-002 — Target Market Drivers & Customer Acquisition Tailwinds (Western Cape)

1. **Western Cape Semigration Wave:** "Over 25,000 corporate and high-net-worth families relocated to Cape Town between 2021–2026, creating unprecedented demand for rapid zoning and development feasibility."
2. **GV2025 General Valuation Rate Shock:** "The implementation of the 2025/2026 municipal valuation roll has increased rates liabilities, driving residential and commercial property owners to seek valuation appeal evidence."
3. **Densification Bylaw Incentives:** "Cape Town's Development Management Scheme (DMS 2015) permits secondary dwellings and extra bulk as of right, yet homeowners and small developers currently pay R10,000+ for town planning advice."

### RM-003 – RM-006 — Section 2: Monetization Architecture (4 subscription tiers, as printed)

Stated premise (verbatim): "To replace low-velocity transactional billing with high-margin recurring SaaS revenue, CapeWise deploys a 4-tiered commercial packaging model combined with high-intent instant report exports".

| RM ID | Tier (exact name) | Target Customer Segment (verbatim) | Monthly / Annual Fee (verbatim) | Core Entitlements (verbatim) | Revenue Model (verbatim) |
|---|---|---|---|---|---|
| RM-003 | Free Explorer | "Casual buyers, residential homeowners, curiosity traffic" | "R0 / Free" | "Unlimited parcel search, basic Erf extent, base zoning code, and estimated municipal rates preview." | "Lead Generation / Top-of-Funnel Conversion" |
| RM-004 | Professional Analyst | "Estate agents, conveyancers, property valuers, consultants" | "R999 / mo (R9,990 / yr)" | "CMA sales finder, 500m catchment buffer scanner, 10 Due Diligence PDF dossiers/mo, GV2025 appeal data." | "Self-Serve Recurring SaaS (Credit Card)" |
| RM-005 | Developer & Syndicate | "Mid-tier developers, architects, town planners, acquisitions leads" | "R2,999 / mo (R29,990 / yr)" | "3D DMS 2015 Zoning Massing, Section 13 DAMS Pack, Site Assembly Studio, unlimited PDF dossiers, Deals CRM." | "High-ARPU Team Subscriptions (Multi-Seat)" |
| RM-006 | Enterprise & API | "Commercial REITs, banking risk desks, municipal contractors" | "R15,000+ / mo Custom SLA" | "Outbound Model Context Protocol (MCP) Server, Headless Spatial REST API, bulk deeds ingestion, dedicated support." | "Annual Master Service Agreements (MSA)" |

### RM-007 – RM-012 — Section 3: Priority Commercial Feature Specifications (REV-01…REV-06)

Premise (verbatim): "The following feature set represents the highest-leverage additions to CapeWise. Each feature addresses an active market deficit, eliminates high-friction manual professional costs, and directly generates revenue."

**RM-007 (`REV-01`): GV2025 Municipal Valuation Objection & Rates Appeal Dossier**
- Customer Problem (verbatim): "General Valuation 2025 revaluations create immediate rate shocks. Property owners pay valuation consultants R2,500–R15,000 to compile comparable sales evidence and lodge statutory objection forms under Section 49 of the MPRA."
- CapeWise Solution (verbatim): "A 1-click objection generator that compares the municipal valuation with registered deeds transfers within 500m, flags rateable variance, calculates projected monthly municipal rate savings, and produces an attested City-compliant appeal dossier."
- Monetization Vector (verbatim): "R499 (Residential) / R1,499 (Commercial) per generated appeal pack, or included in Professional Tier."

**RM-008 (`REV-02`): DMS 2015 3D Zoning Massing & Residual Land Value Engine**
- Customer Problem (verbatim): "Evaluating allowable development rights (coverage, floor factor, building envelope height, boundary setbacks) requires interpreting the 200+ page City of Cape Town Development Management Scheme (DMS 2015) or hiring town planners at R10,000+ per site."
- CapeWise Solution (verbatim): "Parametric 3D WebGL building envelope extruder rendering maximum permissible height (10m–12m), allowable Gross Leasable Area (GLA), secondary dwelling feasibility under MPBL §35, and residual land value calculations."
- Monetization Vector (verbatim): "Core anchor of the Developer Tier (R2,999/mo). Drives institutional acquisition of property developers."

**RM-009 (`REV-03`): Sectional Title Unit Disambiguation & Scheme Analytics**
- Customer Problem (verbatim): "Prime investment markets (Atlantic Seaboard, CBD, Claremont) are dominated by sectional title schemes. CapeWise currently resolves parent cadastral Erven only, missing unit numbers, door-level records, and participation quotas."
- CapeWise Solution (verbatim): "Ingest the Deeds Office Sectional Scheme Register, mapping parent parcels to door units, exclusive-use areas, and participation quotas (PQs) with unit-level valuation histories."
- Monetization Vector (verbatim): "Eliminates search dead-ends; dramatically increases agent and private investor subscription conversion."

**RM-010 (`REV-04`): Multi-Parcel Site Assembly & Consolidation Feasibility Studio**
- Customer Problem (verbatim): "Commercial developers assemble 2 to 5 contiguous Erven to unlock higher bulk and height under Section 42 of the MPBL, but have no tools to simulate consolidated rights without manual surveying and legal drafting."
- CapeWise Solution (verbatim): "Interactive multi-select spatial union tool (Turf.js) that dynamically merges adjacent parcel polygons, calculates combined site extent, re-indexes applicable bulk factors, and outputs development yield estimates."
- Monetization Vector (verbatim): "Enterprise Tier feature (R15,000+/year) targeted at commercial developers, REITs, and land funds."

**RM-011 (`REV-05`): Real-Time Pending Conveyancing & Broker Deals Pipeline**
- Commercial Impact (verbatim): "Bridges the 3–8 week Deeds Office transfer delay by ingesting rates clearance applications and broker filings. Monetized as a R999/mo premium broker add-on for off-market deal sourcing."

**RM-012 (`REV-06`): Enterprise Outbound Model Context Protocol (MCP) Server**
- Commercial Impact (verbatim): "Exposes CapeWise spatial buffer, zoning, and valuation functions as an MCP server for desktop AI clients (Claude Desktop, Cursor), establishing CapeWise as the spatial data layer for corporate analysts. Monetized via API contracts."

### RM-013 — Section 4: Quantitative Feature Prioritization Matrix (as printed)

| Ref ID | Feature Name | User Demand | Competitor Gap | Tech Moat | Speed (Sprints) | Weighted CPS | Commercial Impact |
|---|---|---|---|---|---|---|---|
| REV-01 | GV2025 Rates Objection Dossier | 29 / 30 | 28 / 30 | 18 / 20 | 1 Sprint | 139.5 | Immediate B2C Cash Flow |
| REV-02 | 3D Zoning Massing (DMS 2015) | 29 / 30 | 29 / 30 | 19 / 20 | 2 Sprints | 141.0 | High Developer Retention |
| REV-03 | Sectional Title Disambiguation | 27 / 30 | 25 / 30 | 16 / 20 | 2 Sprints | 118.0 | Broadens TAM by 45% |
| REV-04 | Site Assembly & Consolidation | 23 / 30 | 27 / 30 | 17 / 20 | 2 Sprints | 102.7 | High-Ticket Enterprise Sales |
| REV-05 | Pending Conveyancing Pipeline | 27 / 30 | 18 / 30 | 15 / 20 | 3 Sprints | 98.8 | Sticky Broker Retention |
| REV-06 | Outbound MCP Server API | 19 / 30 | 28 / 30 | 18 / 20 | 1 Sprint | 88.0 | Enterprise API Licensing |

Note: the matrix's ordering (REV-02 tops Weighted CPS at 141.0) is **not** the implementation
ordering used in Section 6 (Phase 1 ships REV-01 + REV-06). Both are mirrored as printed.

### RM-014 – RM-016 — Section 5: Go-to-Market Strategy & Customer Acquisition Engine

Premise (verbatim): "To maximize customer velocity without heavy upfront marketing expenditure, CapeWise couples product-led growth (PLG) with targeted sales wedges".

- **RM-014 (Wedge 1):** "The 'GV2025 Rates Objection' Viral Wedge (Homeowners & Landlords): Launch a free municipal rates savings calculator. Users input their address, see whether their property was over-valued in the 2025 General Valuation Roll, and are offered a 1-click objection pack for R499. Captures thousands of qualified property owners."
- **RM-015 (Wedge 2):** "The 'DMS 2015 Zoning Right' Lead Magnet (Developers & Architects): Offer free interactive checks on whether an Erf qualifies for secondary dwelling development under SR1 bylaws. Convert users exploring high-value bulk into Developer subscriptions."
- **RM-016 (Wedge 3):** "Displacing Incumbent Enterprise Accounts: Target commercial estate agencies currently spending R15,000+/mo on Lightstone deeds tokens by providing CapeWise team seats with real-time vector WebGIS and live CMA at 50% lower cost."

### RM-017 – RM-019 — Section 6: Phased Engineering & Commercial Implementation Plan

Phase names and duration labels are **verbatim**, en-dashes included. The PDF labels phases only
"Phase 1/2/3" with week ranges; it uses no quarter names.

**RM-017 — `Phase 1 (Weeks 1–4)`**
- Technical Deliverables (verbatim): "GV2025 Rates Objection Generator (`REV-01`)"; "Outbound Model Context Protocol (MCP) Server (`REV-06`)"; "Search Autocomplete SG26 Badges (`IMP-001`)"
- Commercial Focus (verbatim): "Immediate viral launch of Rates Objection Pack; developer API trial."
- Target Milestone ARR (verbatim): "R250k ARR + R50k transactional"

**RM-018 — `Phase 2 (Weeks 5–8)`**
- Technical Deliverables (verbatim): "DMS 2015 3D Massing Extrusion (`REV-02`)"; "Sectional Title Scheme Ingestion (`REV-03`)"; "Section 13 DAMS Pack Assistant (`REV-06`)"
- Commercial Focus (verbatim): "Rollout of Developer Tier (R2,999/mo); agency pilot programs."
- Target Milestone ARR (verbatim): "R750k ARR + 150 Pro subscribers"

**RM-019 — `Phase 3 (Weeks 9–12)`**
- Technical Deliverables (verbatim): "Multi-Parcel Site Assembly Feasibility (`REV-04`)"; "Pending Conveyancing Pipeline (`REV-05`)"; "C3 Infrastructure Risk Overlay (`REV-08`)"
- Commercial Focus (verbatim): "Enterprise contracts with commercial REITs, banks, and funds."
- Target Milestone ARR (verbatim): "R2.2M+ ARR Institutional Scale"

### RM-020 — Section 7: Immediate Commercial Next Step

> Immediate Priority (verbatim): "Ship the GV2025 Rates Objection Pack (`REV-01`) and Autocomplete SG26 Badges (`IMP-001`). This execution sequence establishes immediate trust with property owners, provides immediate transactional revenue, and builds the verified email/user subscriber base required to upsell CapeWise Professional and Developer tiers."

## 3. Sequence as stated

| Order | Phase (verbatim label) | Items (source refs) | Stated dependencies | Stated exit criteria |
|---|---|---|---|---|
| 1 | `Phase 1 (Weeks 1–4)` | REV-01, REV-06 (MCP Server), IMP-001 (Search Autocomplete SG26 Badges) | None stated. RM-020 states REV-01+IMP-001 must precede upsell: it "builds the verified email/user subscriber base required to upsell CapeWise Professional and Developer tiers." | TBD (not stated in source) — only "Target Milestone ARR: R250k ARR + R50k transactional" |
| 2 | `Phase 2 (Weeks 5–8)` | REV-02, REV-03, "Section 13 DAMS Pack Assistant (`REV-06`)" (as printed; see §5) | None stated beyond sequence position. | TBD (not stated in source) — only "R750k ARR + 150 Pro subscribers" |
| 3 | `Phase 3 (Weeks 9–12)` | REV-04, REV-05, "C3 Infrastructure Risk Overlay (`REV-08`)" (undefined in source; see §5) | None stated beyond sequence position. | TBD (not stated in source) — only "R2.2M+ ARR Institutional Scale" |

Dependency notes stated elsewhere in the PDF: REV-04's problem statement implies survey/legal
workflow independence; no cross-feature technical dependencies are stated anywhere.

## 4. TBD (not stated in source)

- Exit criteria per phase (only ARR milestones given).
- Entry criteria per phase; whether phases may overlap.
- Definition/length of a "Sprint" in the Speed (Sprints) column — matrix sprint counts
  (REV-05: 3 Sprints) are not reconcilable with the 4-week phase windows as printed.
- `IMP-001` as used in RM-017/RM-020 is not defined in this PDF's Section 3 feature list.
- `REV-07` — no such item appears; `REV-08` ("C3 Infrastructure Risk Overlay") appears only in
  Phase 3 with no specification anywhere in the PDF.
- "Section 13 DAMS Pack Assistant" is tagged `REV-06` in Phase 2 although Section 3 defines
  REV-06 as the Outbound MCP Server; the PDF does not resolve this collision.
- Owner/team assignments, engineering effort estimates, infrastructure costs, pricing validation.
- Any date/quarter labels beyond the "Weeks 1–12" ranges (the PDF contains no calendar dates).

## 5. Extraction completeness

- Pages read: **3 of 3** (complete document; footers print "Page 1 of 3" … "Page 3 of 3").
- Method: `pypdf` text extraction (Read-tool page rendering unavailable — poppler-utils not
  installed on this host). All text extracted cleanly; tables reconstructed from reading order.
- Unreadable content: none. Non-text content: no images/diagrams detected in extraction output.
- Assigned stable IDs: **RM-001 … RM-020 (20 IDs)**: RM-001–002 sections 1 drivers; RM-003–006
  tiers; RM-007–012 features REV-01–REV-06; RM-013 prioritization matrix; RM-014–016 GTM wedges;
  RM-017–019 phases; RM-020 next step.
- Source-owned identifiers mirrored verbatim: `REV-01`–`REV-06` (6 defined), `REV-08` (1 cited,
  undefined), `IMP-001` (1 cited, undefined in this PDF).
