<!--
FILE: docs/planning/03-FEATURE-PORTFOLIO.md
PURPOSE: Master product capability catalogue mapping all existing, partial, planned, and proposed CapeWise features across 13 product domains.
LAST-VERIFIED: 2026-10-16 (factual documentation and decision synchronization; no runtime acceptance)
AUTHORITY: High (Product Capability Taxonomy)
CHANGE NOTES:
  - 2026-10-16 (QDR-053): Synchronized actual buyer/continuation decisions and qualified historical claims; factual corrections only.
  - 2026-10-15 (PORTFOLIO-2026-10): Synchronized owner-approved R200 intent, evidence limits, portfolio ownership and conditional sequencing; no application dispatch approval.
  - 2026-10-14 (PRAR-X PermitWise Expansion Gate 1): Added Domain 13 (`PERM` - Permitting & Land Use Feasibility) with Level A specifications `FEAT-PERM-001` through `FEAT-PERM-004`; updated domain taxonomy matrix (total features 58 -> 62).
  - 2026-10-13 (QDR-025): linked canonical PBI-014 requirements/conditional plan, corrected its PRD trace, retained PARTIAL and exposed implementation gates.
  - 2026-10-12: Added `FEAT-ADM-002` (`Multi-Seat Tenant Organization Invitations`) under §13 Domain 12 (resolving `CONFLICT-010` item 7 in `13-TRACEABILITY-MATRIX.md:232`); synchronized statuses of Wave 1–2 features (`FEAT-COMM-001`, `FEAT-COMM-003`, `FEAT-VAL-001`, `FEAT-VAL-002`, `FEAT-PLAN-001`, `FEAT-SPAT-001`, `FEAT-REP-001`, `FEAT-REP-002`, `FEAT-DEV-001`) and `FEAT-ENT-001` audit path (`/tenants/{tenantId}/auditLogs`).
-->

# Document 03 — Master Feature Portfolio

> **Status:** ACTIVE & AUTHORITATIVE  
> **Master Index:** [00-PLANNING-INDEX.md](00-PLANNING-INDEX.md)  
> **Scope:** The authoritative catalogue of all product capabilities across CapeWise.

---

## Current reading and historical catalogue boundary

The reviewed [28-owner cohort](#reviewed-canonical-feature-cohort-28-owners) below is the assessment of the canonical feature documents inspected by this task. The older catalogue covers a different 62-capability universe; its numerical maturity totals were not recalculated or runtime-verified. Neither catalogue size nor historical CURRENT labels establish production readiness. Current code/assurance corrections are in [Document 02](02-CURRENT-CAPABILITY-MATRIX.md).

The original domain taxonomy and entries are preserved verbatim as historical planning lineage. Their checkout/token, official-data, statutory, permanent-verification and completion claims are superseded where they conflict with the current evidence corrections and reviewed cohort. They are not current launch requirements or proof of implementation.

<details>
<summary>Historical catalogue and domain entries — superseded maturity claims</summary>

## 1. Domain Taxonomy & Feature Distribution

| Domain Code | Product Domain | Total Features | CURRENT | PARTIAL | PLANNED | PROPOSED | RESEARCH | BLOCKED |
|---|---|---|---|---|---|---|---|---|
| `COMM` | Commercial & Monetization | 5 | 2 | 0 | 2 | 1 | 0 | 0 |
| `PROP` | Property Intelligence & Identity | 6 | 2 | 1 | 1 | 1 | 1 | 0 |
| `VAL` | Valuation & Rates Intelligence | 5 | 4 | 0 | 1 | 0 | 0 | 0 |
| `PLAN` | Town Planning & Zoning (DMS 2015) | 6 | 3 | 1 | 2 | 0 | 0 | 0 |
| `SPAT` | Spatial Analysis & GIS Geoprocessing | 5 | 3 | 0 | 1 | 1 | 0 | 0 |
| `REP` | Reports & Evidence Dossiers | 5 | 4 | 0 | 1 | 0 | 0 | 0 |
| `COLL` | Collaboration & Portfolio CRM | 5 | 2 | 1 | 1 | 1 | 0 | 0 |
| `DEV` | Developer Platform & MCP | 4 | 2 | 0 | 1 | 1 | 0 | 0 |
| `ENT` | Enterprise & Governance | 4 | 0 | 1 | 2 | 1 | 0 | 0 |
| `AI` | AI Agent & Spatial Intelligence | 4 | 1 | 1 | 1 | 1 | 0 | 0 |
| `DATA` | Data Platform & Cadastre Ingestion | 5 | 2 | 1 | 1 | 0 | 1 | 0 |
| `ADM` | Administration & Platform Security | 4 | 1 | 2 | 1 | 0 | 0 | 0 |
| `PERM` | Permitting & Land Use Feasibility | 4 | 0 | 0 | 4 | 0 | 0 | 0 |
| **TOTAL** | **All 13 Product Domains** | **62** | **26** | **8** | **19** | **7** | **2** | **0** |

---

## 2. Domain 1: Commercial & Monetization (`FEAT-COMM`)

### `FEAT-COMM-001`: Commercial Subscription, Payment & Entitlement Gateway
- **Domain:** Commercial & Monetization (`COMM`)
- **Customer Problem:** CapeWise offers high-value property intelligence for free without usage caps or monetization, creating zero revenue and high server hosting liabilities.
- **Target User:** Commercial Property Developers, Estate Agents, Town Planners, Investors.
- **Business Outcome:** Unlocks paid ARR via provider-agnostic subscription billing (`RES-005` merchant choice open per `CONFLICT-011`).
- **Status:** `CURRENT` (Provider-agnostic checkout store & `requireEntitlement` middleware implemented in `021e03c` / `e1d02a6`, 22/22 contract tests; live PSP merchant selection gated on `RES-005`)
- **Sources:** `SRC-025`, `SRC-026`, `SRC-027`
- **Traceability:** `PRD-FR-035` · `FLOW-003` · Unlocks all commercial features · Relates to `CAP-021`, `CAP-022`
- **Commercial Value:** Critical (Direct monetization engine; unlocks R50k–R250k MRR `HYPOTHESIS`).
- **Strategic Value:** Foundational (Enables product sustainability).
- **Implementation Summary:** Provider-agnostic `PaymentGateway`, Firestore `/subscriptions` & `/transactions` store, and server-side `requireEntitlement` middleware active in `server.ts`.

### `FEAT-COMM-002`: Pay-Per-Export Transactional Checkout
- **Domain:** Commercial & Monetization (`COMM`)
- **Customer Problem:** Occasional property buyers, homeowners, or individual conveyancers need a single statutory dossier (R250–R450) without committing to an ongoing monthly subscription.
- **Target User:** Homeowners, Property Buyers, Small Conveyancing Practices.
- **Business Outcome:** Captures high-margin transactional revenue with low acquisition friction.
- **Status:** `PLANNED` (Target Wave 1)
- **Sources:** `SRC-025`, `SRC-026`
- **Traceability:** `PRD-FR-036` · `FLOW-010` · Relates to `CAP-010`, `CAP-021`
- **Commercial Value:** High (Expands TAM to one-off buyers).
- **Strategic Value:** High (Customer acquisition funnel to convert subscribers).
- **Implementation Summary:** One-click checkout returning a cryptographic download token valid for 24 hours.

### `FEAT-COMM-003`: White-Label & Branded Corporate Reports
- **Domain:** Commercial & Monetization (`COMM`)
- **Customer Problem:** Real estate agencies and planning consultancies present due diligence dossiers to clients but cannot display their corporate branding, logos, or disclaimers.
- **Target User:** Real Estate Agencies (Pam Golding, Rawson), Town Planning Consultancies.
- **Business Outcome:** Strong upgrade incentive for Professional to Team/Enterprise tier (R2,450/mo+ `HYPOTHESIS`).
- **Status:** `CURRENT` (Implemented on `683f431` / `PBI-017`, 3/3 contract tests passed)
- **Sources:** `SRC-026`
- **Traceability:** `PRD-FR-037` · `FLOW-010` · Relates to `CAP-010`
- **Commercial Value:** Medium (Drives tier expansion and enterprise lock-in).
- **Strategic Value:** High (Viral brand distribution through shared PDF dossiers).
- **Implementation Summary:** Tenant-level corporate branding (`agencyName`, `primaryColorHex`, `logoUrl`, `customDisclaimer`) injected into PDF header/footer (`dossierPdfService.ts`).

---

## 3. Domain 2: Property Intelligence & Identity (`FEAT-PROP`)

### `FEAT-PROP-001`: Sectional Title Unit Disambiguation & Scheme Register
- **Domain:** Property Intelligence & Identity (`PROP`)
- **Customer Problem:** Open municipal cadastre only maps parent erven; users cannot look up individual apartment unit door numbers, participation quotas (PQ), or section square meterage.
- **Target User:** Real Estate Agents, Conveyancers, Apartment Buyers.
- **Business Outcome:** Closes CapeWise’s largest functional blind spot compared to incumbent Lightstone reports.
- **Status:** `RESEARCH_REQUIRED` / `PLANNED` (Target Wave 3)
- **Sources:** `SRC-005`, `SRC-018`, `SRC-025`, `SRC-027` (REV-03)
- **Traceability:** `PRD-FR-008` · `FLOW-005` · Blocked on `DATA-004` · Relates to `CAP-003`, `CAP-025`
- **Commercial Value:** High (Essential for 40%+ of metropolitan Cape Town transactions).
- **Strategic Value:** Critical (Parity with national deeds aggregators).
- **Implementation Summary:** Establish data feed with Deeds Office Sectional Title registers; index scheme names (SS) and units to parent erf.

### `FEAT-PROP-002`: Registered Deeds Transfers & Price Velocity Tracker
- **Domain:** Property Intelligence & Identity (`PROP`)
- **Customer Problem:** Asking prices on Property24 deviate significantly from actual registered transfer prices; historical sales velocity is unavailable interactively.
- **Target User:** Property Valuers, Commercial Investors, Market Analysts.
- **Business Outcome:** Increases daily active user (DAU) retention and investor reliance on CapeWise.
- **Status:** `PARTIAL` (Target Wave 3)
- **Sources:** `SRC-004`, `SRC-025`, `SRC-027` (REV-05)
- **Traceability:** `PRD-FR-015` · `FLOW-008` · Relates to `CAP-008`, `CAP-024`
- **Commercial Value:** High (Primary data asset driving Professional subscriptions).
- **Strategic Value:** Critical (Builds defensible data moat).
- **Implementation Summary:** Ingest historical Cape Town deeds transfers (2018–2026); render suburb price/m² trends on MapPage.

### `FEAT-PROP-003`: POPIA-Compliant Natural Person Ownership Scrubbing
- **Domain:** Property Intelligence & Identity (`PROP`)
- **Customer Problem:** Exposing natural person title deed owner names, identity numbers, and contact details violates South African POPIA Act 4 of 2013, creating severe regulatory liability.
- **Target User:** All Users, Compliance Officer.
- **Business Outcome:** Legal immunity, ISO/POPIA compliance, and enterprise data procurement approval.
- **Status:** `CURRENT`
- **Sources:** `SRC-003`, `SRC-012`, `SRC-023`
- **Traceability:** `PRD-NFR-004` · `TRD-SEC-005` · Relates to `CAP-013`
- **Commercial Value:** Defensive (Avoids statutory fines up to R10M).
- **Strategic Value:** Non-negotiable (Statutory trust foundation).
- **Implementation Summary:** Implemented via `scrubParcelData` in Express server and Gemini prompt serialization.

---

## 4. Domain 3: Valuation & Rates Intelligence (`FEAT-VAL`)

### `FEAT-VAL-001`: Statutory Rates Revaluation & Objection Pack (GV2025)
- **Domain:** Valuation & Rates Intelligence (`VAL`)
- **Customer Problem:** City of Cape Town General Valuation Roll (GV2025) increases rates liabilities; property owners have 45–60 days to submit Section 49 objections with comparable sales evidence.
- **Target User:** Homeowners, Commercial Landlords, Property Managers.
- **Business Outcome:** Generates high-velocity seasonal revenue spikes (R350–R750 per objection pack `HYPOTHESIS`) during active municipal objection windows.
- **Status:** `CURRENT` (Implemented on `beac6c9` / `PBI-010`, 3/3 contract tests passed)
- **Sources:** `SRC-002`, `SRC-025`, `SRC-027` (REV-01)
- **Traceability:** `PRD-FR-012` · `FLOW-007` · Relates to `CAP-004`, `CAP-008`
- **Commercial Value:** High Seasonal (High conversion velocity during municipal review cycles).
- **Strategic Value:** High (Mass market viral customer acquisition).
- **Implementation Summary:** Prefills CoCT Section 49 objection packet with canonical `coctFY2025()` rates differential, comparable transfers, and PDF export.

### `FEAT-VAL-002`: Automated Valuation Model (AVM) & Spatial Comparables Finder
- **Domain:** Valuation & Rates Intelligence (`VAL`)
- **Customer Problem:** Property owners and buyers lack objective, algorithmic property valuation estimates backed by recent spatial comparables.
- **Target User:** Real Estate Investors, Mortgage Brokers, Buyers.
- **Business Outcome:** Daily retention anchor for Professional tier subscribers.
- **Status:** `CURRENT` (Spatial comparable matching algorithm implemented on `c7a3345` / `PBI-011`, 1/1 contract test passed; licensed live Deeds feed remains `DATA-004`)
- **Sources:** `SRC-023`, `SRC-025`
- **Traceability:** `PRD-FR-014` · `FLOW-008` · Relates to `CAP-008`
- **Commercial Value:** High (Core feature of Pro subscription).
- **Strategic Value:** High (Competitive differentiator against manual spreadsheets).
- **Implementation Summary:** Spatial comparable sales matching algorithm and similarity scoring wired in `ComparableSalesFinder.tsx` and valuation services.

### `FEAT-VAL-003`: Statutory Rates Matrix Calculator (`coctFY2025`)
- **Domain:** Valuation & Rates Intelligence (`VAL`)
- **Customer Problem:** Calculating monthly property rates across residential, commercial, and industrial zoning requires complex municipal tariff formulas and rebate tiers.
- **Target User:** All Users, Property Investors.
- **Business Outcome:** Public credibility, viral word-of-mouth, guest engagement.
- **Status:** `CURRENT`
- **Sources:** `SRC-001`, `SRC-002`, `SRC-023`
- **Traceability:** `PRD-FR-010` · `FLOW-007` · Relates to `CAP-004`
- **Commercial Value:** Acquisition Lead Magnet (Public-first map feature).
- **Strategic Value:** Critical (Single source of statutory mathematical truth).
- **Implementation Summary:** Implemented in `SpatialComputationService.coctFY2025()` with automated test verification.

---

## 5. Domain 4: Town Planning & Zoning (`FEAT-PLAN`)

### `FEAT-PLAN-001`: DMS 2015 3D Envelope & Massing Extrusion Engine
- **Domain:** Town Planning & Zoning (`PLAN`)
- **Customer Problem:** Architects, developers, and town planners spend days calculating permissible bulk, floor factor, setback envelopes, and height restrictions under DMS 2015.
- **Target User:** Property Developers, Architects, Town Planning Consultancies.
- **Business Outcome:** Strongest visual differentiator; primary conversion driver for Developer tier (R2,450/mo `HYPOTHESIS`).
- **Status:** `CURRENT` (3D envelope & massing UI polish implemented on `a1e4736` / `PBI-008`, 2/2 contract tests passed; steep-slope adaptation held at `RES-006`)
- **Sources:** `SRC-001`, `SRC-023`, `SRC-025`, `SRC-027` (REV-02)
- **Traceability:** `PRD-FR-018` · `FLOW-019` · Relates to `CAP-005`, `CAP-006`
- **Commercial Value:** Very High (Saves developers R10,000+ per preliminary site appraisal).
- **Strategic Value:** Dominant Moat (No competitor in South Africa offers browser-based DMS 2015 3D massing).
- **Implementation Summary:** Core engine active in `ZoningEnvelopeMassingService.ts` (1,272 lines) and `MassingSimulator.tsx`.

### `FEAT-PLAN-002`: Heritage Protection Overlay Zone (HPOZ) & Section 34 Screener
- **Domain:** Town Planning & Zoning (`PLAN`)
- **Customer Problem:** Renovating or demolishing properties older than 60 years or situated within Heritage Protection Overlays requires Heritage Western Cape (HWC) approval, causing severe project delays if discovered late.
- **Target User:** Developers, Architects, Property Buyers in historic Cape Town suburbs.
- **Business Outcome:** Eliminates unforeseen development risks; high-value due diligence feature.
- **Status:** `PLANNED` (Target Wave 3)
- **Sources:** `SRC-001`, `SRC-025`
- **Traceability:** `PRD-FR-020` · `FLOW-018` · Relates to `CAP-005`
- **Commercial Value:** Medium-High (Critical risk mitigation tool).
- **Strategic Value:** High (Establishes CapeWise as authoritative urban planning platform).
- **Implementation Summary:** Overlay CoCT HPOZ spatial layer and National Heritage Resources Act Section 60-year structure age filter.

---

## 6. Domain 5: Spatial Analysis & GIS (`FEAT-SPAT`)

### `FEAT-SPAT-001`: Multi-Parcel Site Assembly & Consolidation Studio
- **Domain:** Spatial Analysis & GIS (`SPAT`)
- **Customer Problem:** Urban infill developers evaluating contiguous land parcels must manually sum erfs, re-calculate combined zoning bulk, and estimate consolidated land cost.
- **Target User:** Commercial Property Developers, Land Acquisition Managers.
- **Business Outcome:** Unlocks high-ticket Developer and Enterprise subscriptions (R2,450/mo to R12,000/mo `HYPOTHESIS`).
- **Status:** `CURRENT` (Implemented on `85858a1` / `PBI-009`, 2/2 contract tests passed)
- **Sources:** `SRC-023`, `SRC-025`, `SRC-027` (REV-04)
- **Traceability:** `PRD-FR-022` · `FLOW-006` · Relates to `CAP-007`
- **Commercial Value:** Very High (Targeted at professional land acquisition teams).
- **Strategic Value:** High (Drives sticky, collaborative project workflows).
- **Implementation Summary:** Service implemented in `siteAssemblyService.ts` and `SiteAssemblyStudio.tsx` with Turf union and consolidated feasibility calculation.

### `FEAT-SPAT-002`: Environmental Hazard & Climate Screener (Floods & Coastal Setbacks)
- **Domain:** Spatial Analysis & GIS (`SPAT`)
- **Customer Problem:** Cape Town properties face severe climate risks (sea-level rise, 1:100 year flood lines, coastal setback erosion, wildfire buffer zones) that banks and insurers examine during underwriting.
- **Target User:** Insurers, Property Underwriters, Coastal Property Buyers.
- **Business Outcome:** Broadens commercial customer base to environmental consultants and mortgage risk teams.
- **Status:** `PLANNED` (Target Wave 3)
- **Sources:** `SRC-025`, `SRC-026`
- **Traceability:** `PRD-FR-024` · `FLOW-009` · Relates to `CAP-012`
- **Commercial Value:** Medium (Valuable risk section in Due Diligence Dossiers).
- **Strategic Value:** High (Positions CapeWise at intersection of PropTech and ClimateTech).
- **Implementation Summary:** Ingest provincial floodline vectors and CoCT coastal management setback lines; perform spatial intersection.

---

## 7. Domain 6: Reports & Evidence Dossiers (`FEAT-REP`)

### `FEAT-REP-001`: Evidence-Sealed Property Due Diligence Dossier
- **Domain:** Reports & Evidence Dossiers (`REP`)
- **Customer Problem:** Property buyers and conveyancers compile due diligence from 5 different uncoordinated sources (deeds, municipal rates, zoning certificates, environmental maps), taking hours of manual copy-pasting.
- **Target User:** Property Buyers, Commercial Brokers, Conveyancing Attorneys.
- **Business Outcome:** **Primary year-round commercial revenue driver** (sold as single exports or included in Pro subscriptions).
- **Status:** `CURRENT` (Implemented on `661db4a` / `PBI-007`, integrated with `requireEntitlement` & `ReportSealStore`)
- **Sources:** `SRC-025`, `SRC-026`
- **Traceability:** `PRD-FR-025` · `FLOW-010` · Relates to `CAP-010`, `CAP-023`
- **Commercial Value:** Critical (The core recurring product of CapeWise).
- **Strategic Value:** Critical (The definitive standard for Cape Town property dossiers).
- **Implementation Summary:** `dossierPdfService.ts` compiles SHA-256 cryptographic hash seal, verification URL, statutory disclaimer, and full municipal data summary.

### `FEAT-REP-002`: Cryptographic Report Verification Service
- **Domain:** Reports & Evidence Dossiers (`REP`)
- **Customer Problem:** PDF reports can be tampered with or edited to misrepresent property zoning or rates in bank loan or municipal submissions.
- **Target User:** Banks, Conveyancers, Municipal Officials.
- **Business Outcome:** Establishes institutional trust; creates viral inbound acquisition loops as third parties verify reports.
- **Status:** `CURRENT` (Implemented on `3d0bd5b` / `PBI-006`, 10/10 contract tests passed)
- **Sources:** `SRC-025`, `SRC-026`
- **Traceability:** `PRD-NFR-008` · `FLOW-010` · Relates to `CAP-023`
- **Commercial Value:** High (Institutional trust anchor).
- **Strategic Value:** Very High (Public verification URL `/api/reports/verify/:sealId` serves as verification anchor).
- **Implementation Summary:** Computes SHA-256 digest of PDF data payload, stores in Firestore `/report_seals` via `ReportSealStore`, and serves public verification endpoint.

---

## 8. Domain 7: Collaboration & Portfolio Management (`FEAT-COLL`)

### `FEAT-COLL-001`: Deals Pipeline & Institutional Investment CRM
- **Domain:** Collaboration & Portfolio Management (`COLL`)
- **Customer Problem:** Property acquisition teams track potential purchases in chaotic spreadsheets without spatial context or shared underwriting assumptions.
- **Target User:** Land Acquisition Teams, Commercial Broking Houses.
- **Business Outcome:** Drives multi-seat Team subscriptions (R2,450/mo to R5,000/mo `HYPOTHESIS`).
- **Status:** `PARTIAL` (Target Wave 3 — `PBI-014`; plan authored, implementation `BLOCKED`)
- **Sources:** `SRC-023`, `SRC-026`
- **Traceability:** `PRD-FR-012` · `FLOW-008` · `DB-ENT-016` · `IMP-016` · Relates to `CAP-009`. Previous PRD-FR-028 attribution referred to evidence provenance, not deals.
- **Commercial Value:** High (SaaS retention engine).
- **Strategic Value:** High (Creates network effects across real estate firms).
- **Implementation Summary:** Existing Kanban and direct-write hook do not establish server stage/checklist validation or atomic stage/value/assignee activity (`src/hooks/useDeals.ts:153-224`, inspected at 39a7878). No new runtime proof was executed.
- **Specification / Plan:** [canonical FEAT-COLL-001](../features/collaboration/FEAT-COLL-001-deals-pipeline-crm.md), [conditional PBI-014 plan](../plans/2026-10-13-pbi-014-deals-stage-validation-and-team-activity.md), [ADR-005](../decisions/ADR-005-deal-workflow-and-activity-atomicity.md) **Proposed**. Competing stage brief is re-minted to FEAT-COLL-002, preserved as history.
- **Execution gates:** ADR-005 acceptance/open field/lifecycle/membership/legacy/capacity decisions; retained IMP-012 disposition; commercial quota/availability and RES-013/RES-017/MS-08 disposition; separate implementation authorization. See [09](09-DEPENDENCY-MAP.md). User policies QDR-020..024 are approved; documentation approval is not architecture acceptance.

### `FEAT-COLL-002`: Deals Pipeline Stage Validation & Team Activity (Historical Brief)
- **Domain:** Collaboration & Portfolio Management (`COLL`)
- **Customer Problem:** Acquisition teams need server-side stage transition validation and auditable activity streams rather than raw client writes on the Kanban board.
- **Target User:** Deal Owners, Tenant Admins.
- **Status:** `SUPERSEDED` as an independent specification; re-minted from FEAT-COLL-001 collision to preserve forensic history. Points to canonical [FEAT-COLL-001](../features/collaboration/FEAT-COLL-001-deals-pipeline-crm.md).
- **Sources:** `SRC-023`, `SRC-026`
- **Traceability:** `PRD-FR-012` · `FLOW-008` · `DB-ENT-016` · `CAP-009` · `PBI-014`.
- **Specification / Plan:** [FEAT-COLL-002 historical brief](../features/collaboration/FEAT-COLL-002-deals-pipeline-stage-validation.md), [conditional PBI-014 plan](../plans/2026-10-13-pbi-014-deals-stage-validation-and-team-activity.md).

---

## 9. Domain 8: Developer Platform & APIs (`FEAT-DEV`)

### `FEAT-DEV-001`: Production Outbound Model Context Protocol (MCP) Server
- **Domain:** Developer Platform & APIs (`DEV`)
- **Customer Problem:** Developers and enterprise AI agents (Claude, Cursor, ChatGPT) cannot query Cape Town parcel cadastre, zoning, and valuation programmatically.
- **Target User:** AI Developers, PropTech Startups, Enterprise Data Teams.
- **Business Outcome:** Unlocks API and developer subscription plans (R1,500/mo+ `HYPOTHESIS`).
- **Status:** `CURRENT` (API key auth & 60 req/min rate limiter implemented on `7d2a0d1` / `PBI-012`, 88/88 contract tests passed)
- **Sources:** `SRC-023`, `SRC-027` (REV-06)
- **Traceability:** `PRD-FR-032` · `FLOW-014` · Relates to `CAP-014`
- **Commercial Value:** Medium (Developer tier ARR).
- **Strategic Value:** Dominant (Positions CapeWise as the spatial API standard for AI agents in Africa).
- **Implementation Summary:** Native MCP server built in `capewiseMcpServer.ts` (583 lines) with API key authentication and rate limiting.

---

## 10. Domain 9: Enterprise & Governance (`FEAT-ENT`)

### `FEAT-ENT-001`: Immutable Audit Logging & Tenancy Governance
- **Domain:** Enterprise & Governance (`ENT`)
- **Customer Problem:** Enterprise clients and government entities cannot procure software that lacks audit trails for property inquiries, report exports, and user impersonation.
- **Target User:** Enterprise Compliance Officers, Municipal Auditors, Tenant Administrators.
- **Business Outcome:** Mandatory prerequisite for Enterprise annual contracts (R50,000+ ARR `HYPOTHESIS`).
- **Status:** `PARTIAL` (Target Wave 4 — `PBI-018`, `ENAB-014`, `OBS-001`)
- **Sources:** `SRC-012`, `SRC-026`
- **Traceability:** `PRD-NFR-005` · `FLOW-015` · Relates to `CAP-018`
- **Commercial Value:** High (Prerequisite for enterprise sales).
- **Strategic Value:** High (Compliance barrier to entry for competitors).
- **Implementation Summary:** Implement append-only Firestore audit stream (`/tenants/{tenantId}/auditLogs/{logId}` and `/__platform__/superadmin/auditLogs/{logId}`), `GET /api/admin/audit-logs`, and `RBACDiagnosticView.tsx` wiring (`docs/plans/2026-10-12-pbi-001-sec-008-maps-session-auth-and-pbi-018-audit-logging.md`).

---

## 11. Domain 10: AI Agent & Spatial Intelligence (`FEAT-AI`)

### `FEAT-AI-001`: Autonomous Spatial Planner Agent (Gemini SSE)
- **Domain:** AI Agent & Spatial Intelligence (`AI`)
- **Customer Problem:** Non-technical property buyers cannot interpret zoning schemes, setbacks, and development rights from static tables.
- **Target User:** Property Buyers, Architects, Non-GIS Analysts.
- **Business Outcome:** "Magic" user experience driving conversion from visitor to registered user.
- **Status:** `CURRENT`
- **Sources:** `SRC-017`, `SRC-023`
- **Traceability:** `PRD-FR-030` · `FLOW-014` · Relates to `CAP-013`
- **Commercial Value:** High Engagement (High retention and user delight).
- **Strategic Value:** High (AI-first positioning).
- **Implementation Summary:** Active in `/api/agent/stream` with Gemini Flash, SSE markdown streaming, and tool execution.

---

## 12. Domain 11: Data Platform & Infrastructure (`FEAT-DATA`)

### `FEAT-DATA-001`: Offline Provincial Cadastre & Hydration Engine
- **Domain:** Data Platform & Infrastructure (`DATA`)
- **Customer Problem:** Property agents conducting site visits in areas with poor cellular coverage cannot inspect parcel boundaries or valuation data.
- **Target User:** Field Property Agents, Land Surveyors.
- **Business Outcome:** Distinctive mobile reliability moat.
- **Status:** `CURRENT`
- **Sources:** `SRC-023`
- **Traceability:** `PRD-FR-034` · `FLOW-017` · Relates to `CAP-015`
- **Commercial Value:** Medium (Field sales enablement).
- **Strategic Value:** High (Unrivaled field utility).
- **Implementation Summary:** Web Worker hydration and IndexedDB storage active in `offlineCadastreService.ts`.

---

## 13. Domain 12: Administration & Platform Security (`FEAT-ADM`)

### `FEAT-ADM-001`: Full RBAC & Route Authorization Parity
- **Domain:** Administration & Platform Security (`ADM`)
- **Customer Problem:** 76 Express endpoints previously lacked inline route guards; `/api/onboard` allowed unauthorized claim escalation, risking platform breach.
- **Target User:** Platform Administrator, Security Auditor.
- **Business Outcome:** Platform safety, zero data leaks, zero unauthorized API access.
- **Status:** `PARTIAL` (29/30 private endpoints guarded in `dd2553c` and `/api/onboard` rebind guard in `dea33ca`; residual `SEC-008` on `POST /api/maps/session` at `server.ts:3982`)
- **Sources:** `SRC-012`, `SRC-013`, `SRC-023`
- **Traceability:** `PRD-NFR-002` · `TRD-SEC-001` · Relates to `CAP-016`
- **Commercial Value:** Foundational (Prerequisite for any paid transactions).
- **Strategic Value:** Non-negotiable (Trust zero).
- **Implementation Summary:** Close `POST /api/maps/session` (`SEC-008`) in `server.ts:3982` and `scripts/route-auth-parity.test.ts` (`docs/plans/2026-10-12-pbi-001-sec-008-maps-session-auth-and-pbi-018-audit-logging.md`).

### `FEAT-ADM-002`: Multi-Seat Tenant Organization Invitations & Atomic Redemption
- **Domain:** Administration & Platform Security (`ADM`)
- **Customer Problem:** Tenant administrators need to invite colleagues with bounded single-use or multi-use invitation codes (`standard_user` or `tenant_admin`), but `server.ts:7418-7450` currently auto-seeds fallback codes (`PRO-CAPE-101`), performs non-transactional `usedCount` updates (`SEC-002`), and diverges from `functions/src/invite.ts`.
- **Target User:** Organization Tenant Administrators (`tenant_admin`), Team Members (`standard_user`), Platform Support Administrators (`super_admin`).
- **Business Outcome:** Enables secure multi-seat Team and Enterprise organization workspaces (`WAVE-4`).
- **Status:** `PARTIAL` (Target Wave 4 — `PBI-019`, `SEC-002`)
- **Sources:** `SRC-007`, `SRC-012`, `SRC-025` (`COM-06`), `SRC-026` (`CFR-007`), `ADR-001`
- **Traceability:** `PRD-FR-004` · `TRD-SEC-003` · `FLOW-012` · Relates to `CAP-016`, `CAP-017`
- **Commercial Value:** High (Unlocks multi-seat Team & Enterprise tier upgrades).
- **Strategic Value:** Critical (Prevents privilege escalation and cross-tenant hijacking).
- **Implementation Summary:** Remove fallback invite seeds, unify `/tenant_invites/{code}` inside `db.runTransaction` across `server.ts` and `functions/src/invite.ts`, add `POST/GET/DELETE /api/admin/invites`, and wire `AdminPage.tsx` (`docs/plans/2026-10-12-pbi-019-feat-adm-002-tenant-invite-workflow.md`).

---

## 14. Domain 13: Permitting & Land Use Feasibility (`FEAT-PERM`)

### [`FEAT-PERM-001`](../features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md): Land Use Permitting & Zoning Feasibility Screener
- **Domain:** Permitting & Land Use Feasibility (`PERM`)
- **Specification:** [`docs/features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md`](../features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md) (Level A)
- **Customer Problem:** Property buyers, architects, and conveyancers spend weeks waiting for municipal zoning certificates or manually analyzing the 300-page DMS 2015 by-law to determine if a commercial use or development concept is legally permissible on an erf.
- **Target User:** Commercial Developers, Conveyancers, Town Planners, Architects.
- **Business Outcome:** Provides automated, instantaneous primary right vs consent use determination with statutory references, eliminating pre-purchase planning uncertainty.
- **Status:** `PLANNED` (Target Wave 3 — Level A Specification Authored)
- **Sources:** `SRC-031`, `SRC-032`, `SRC-033`, `SRC-034`, CoCT DMS 2015
- **Related ADRs:** [`ADR-0017`](../decisions/ADR-0017-permitwise-modular-architecture.md), [`ADR-0024`](../decisions/ADR-0024-gis-data-provenance-and-spatial-compute.md)
- **Traceability:** Unlocks `PBI-026`, `PBI-027` · Relates to `CAP-004`, `CAP-005`
- **Commercial Value:** High (Core driver for professional subscription upgrades and R450 per-screener transactions).
- **Strategic Value:** Critical (Moat establishing CapeWise as the statutory authority for Cape Town land rights).
- **Implementation Summary:** Express endpoint `POST /api/permitwise/feasibility/screen` evaluating SG26 parcel geometry against DMS 2015 zoning matrix, primary permitted use rules, and mandatory consent triggers.

### [`FEAT-PERM-002`](../features/permitwise/FEAT-PERM-002-departure-risk-engine.md): Section 42 Departure Risk & Precedent Engine
- **Domain:** Permitting & Land Use Feasibility (`PERM`)
- **Specification:** [`docs/features/permitwise/FEAT-PERM-002-departure-risk-engine.md`](../features/permitwise/FEAT-PERM-002-departure-risk-engine.md) (Level A)
- **Customer Problem:** Developers designing projects requiring building envelope departures (height, setback, floor factor, parking) cannot predict approval likelihood or identify fatal statutory blockers before committing capital.
- **Target User:** Property Developers, Town Planning Consultancies, Financial Underwriters.
- **Business Outcome:** Deterministic departure scoring with non-negotiable hard regulatory blocker gate (caps overall score at <= 25/100 upon encountering HPOZ, coastal setback, or heritage restrictions).
- **Status:** `PLANNED` (Target Wave 3 — Level A Specification Authored)
- **Sources:** `SRC-031`, `SRC-033`, `SRC-035`, `SRC-036`, MPBL Section 42
- **Related ADRs:** [`ADR-0025`](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md)
- **Traceability:** Unlocks `PBI-028`, `PBI-029` · Relates to `CAP-005`, `CAP-009`
- **Commercial Value:** High (High willingness-to-pay among commercial developers risking millions on land acquisitions).
- **Strategic Value:** Critical (Differentiates CapeWise from basic property portals with explainable risk analytics).
- **Implementation Summary:** Express endpoint `POST /api/permitwise/departures/evaluate` evaluating proposed envelope against DMS thresholds, triggering hard blocker gates, and outputting risk indices.

### [`FEAT-PERM-003`](../features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md): Development Opportunity & Assembly Matrix
- **Domain:** Permitting & Land Use Feasibility (`PERM`)
- **Specification:** [`docs/features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md`](../features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md) (Level A)
- **Customer Problem:** Infill developers cannot easily calculate unutilized bulk across multi-parcel sites or identify contiguous under-developed erven suitable for consolidation.
- **Target User:** Infill Developers, Acquisition Scouts, Real Estate Investment Trusts.
- **Business Outcome:** Automated envelope modeling calculating maximum permissible floor area, current utilized bulk, and consolidation yield lift across adjacent parcels.
- **Status:** `PLANNED` (Target Wave 3 — Level A Specification Authored)
- **Sources:** `SRC-031`, `SRC-032`, `SRC-035`, `SRC-037`
- **Related ADRs:** [`ADR-0019`](../decisions/ADR-0019-property-identity-and-cadastral-lineage.md)
- **Traceability:** Unlocks `PBI-030`, `PBI-031` · Relates to `CAP-004`, `CAP-007`
- **Commercial Value:** High (Enables R1,250 comprehensive feasibility dossier unlocks and corporate deal-sourcing tiers).
- **Strategic Value:** High (Unlocks cadastral lineage DAG and multi-erf spatial assembly capabilities).
- **Implementation Summary:** Express endpoint `POST /api/permitwise/assembly/evaluate` running PostGIS ST_Union on adjacent parcels and calculating aggregate permissible bulk and consolidation yield.

### [`FEAT-PERM-004`](../features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md): Immutable Cryptographic Feasibility Dossier
- **Domain:** Permitting & Land Use Feasibility (`PERM`)
- **Specification:** [`docs/features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md`](../features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md) (Level A)
- **Customer Problem:** Feasibility assessments shared with investors, lenders, and municipal officials lack provenance, tamper verification, or statutory effective date pinning, leading to dispute and fraud risks.
- **Target User:** Commercial Lenders, Institutional Investors, Municipal Case Officers, Developers.
- **Business Outcome:** Archival-grade PDF due diligence dossiers stamped with SHA-256 cryptographic digest, statutory by-law edition timestamp, and permanent verification URL (`/verify/{hash}`).
- **Status:** `PLANNED` (Target Wave 4 — Level A Specification Authored)
- **Sources:** `SRC-031`, `SRC-033`, `SRC-038`, `SRC-039`
- **Related ADRs:** [`ADR-0018`](../decisions/ADR-0018-assessment-execution-orchestration.md), [`ADR-0021`](../decisions/ADR-0021-commercial-entitlement-report-lifecycle.md), [`ADR-0022`](../decisions/ADR-0022-regulatory-change-and-report-validity.md)
- **Traceability:** Unlocks `PBI-032`, `PBI-033` · Relates to `CAP-010`, `CAP-021`
- **Commercial Value:** Critical (High-margin transactional report sales R750–R1,250 and enterprise white-label add-ons).
- **Strategic Value:** Foundational (Builds institutional trust and legal defensibility).
- **Implementation Summary:** Two-phase reserve/compile/capture lifecycle, PDF generation via headless renderer, SHA-256 seal record stored in Firestore, and public verification endpoint `GET /api/reports/verify/:hash`.

---

</details>

## Portfolio reconciliation — 2026-10-15

The six-round interview (QDR-026–049) and exact Markdown authorization (QDR-050) govern this package, qualified by the current-task buyer answer QDR-060. Estate agents and registered planners/small consultancies remain research candidates; choose a first buyer only after discovery. QDR-060 supersedes QDR-059's separate-session selection for this documentation package; QDR-059 is retained as decision history. FEAT-COMM-002 owns the R200 total-payable source-brief hypothesis; its conditional plan remains preparation-only. Factual corrections and decision synchronization may proceed; new wedge features, expanded specifications and automation remain held until three genuine paid-and-delivered orders plus twelve logged conversations are evidenced. No current rates estimate, statutory clearance, certified valuation, mandatory MCP/AI, automatic subscription or public cryptographic promise. P0 trust/security retains precedence. Document 15 remains dispatch authority; no implementation, customer contact, operation or charging authority follows from documentation approval.

### Ownership/collision and gap register

| Item | Disposition | Remaining gate |
|---|---|---|
| FEAT-COLL-001 / FEAT-COLL-002 | De-duplicated: CRM Level A is canonical FEAT-COLL-001; stage-validation brief re-minted to FEAT-COLL-002 (superseded, history preserved) | ADR-005/IMP-012/RES-013/017 and separate execution authorization |
| COM-01 / REV-01 | Supporting sources; unique negative acceptance retained by reference in canonical COMM/REP specs | Do not create parallel billing/report backlog owners |
| REP-001 / REP-002 / PERM-004 | Artifact orchestration / integrity / PermitWise variant | Shared version/source/auth model; no independent seal engine |
| FEAT-VAL-003 | Registry-only calculator owner linked to PBI-003; no standalone spec in approved paths | Proposed spec/authoritative-year correction in Document 14; no new file silently added |
| Saved properties/client handoff | Reuse CW-PAR-005 and PBI-021/022/024; client handoff is an enrichment candidate | Repeat demand, permissions/expiry/revocation and source-age policy before implementation |
| PBI-R200 / RES-022 MCP | Historical alias → PBI-039; wrong-ID research draft → RES-026 | Older references outside scope remain proposed protected amendments |

### Ranked outcomes and deliberate deferrals

1. **strengthen-current:** P0 truth/security and report identity/source/access controls before any paid launch. Existing approved trust priorities are not displaced by first revenue.
2. **strengthen-current / research-validation:** PBI-039 R200 source-brief hypothesis for two unselected research segments, with actual founder review, private delivery, eligibility/refund/capacity and cost evidence. Product intent approved; operating prerequisites open.
3. **strengthen-current:** repeat agent work (saved property, dated evidence reuse, version history and private client handoff), using existing owners; expand only after repeat-use, stable QA and contribution evidence.
4. **consolidate / technical-enabler:** shared reporting/integrity and provider/entitlement plumbing; automate only a proven bottleneck after independent authorization.
5. **research-validation:** PermitWise source/legal/scoring/data gates, licensed sectional/deeds, heritage/hazard coverage and local mobile/spatial correctness. No default rights, predicted approvals or clearance from absent data.
6. **defer/reject:** broad MCP catalogue integration, unlimited AI/data, automatic upsell, enterprise SIEM, sub-meter surveillance, e-lodgement and synthetic underwriting. Reconsider only with named buyer, lawful inputs and measured operation evidence; avoid extra runtimes and spend before demand.

Near-term / mid-term / future sequencing is an outcome-based proposal, not dates or automatic queue promotion. Work to add entirely new features is deferred: the reviewed owners already cover the interview’s useful outcomes.

### Reviewed canonical feature cohort (28 owners)

| Canonical feature | Evidence classification | Outcome / readiness and adverse acceptance owner |
|---|---|---|
| [FEAT-ADM-001](../features/administration/FEAT-ADM-001-route-authorization-parity.md) | `partially-implemented-verified` | P0 foundation; no commercial launch waiver; feature disposition contains its required boundary and adverse case |
| [FEAT-ADM-002](../features/administration/FEAT-ADM-002-tenant-invite-workflow.md) | `partially-implemented-verified` | Retain existing PBI-019; no account requirement for the concierge enquiry; feature disposition contains its required boundary and adverse case |
| [FEAT-AI-001](../features/ai-agent/FEAT-AI-001-spatial-planner-agent.md) | `partially-implemented-verified` | Optional drafting; PBI-023 and ENAB-017 before wider automation; feature disposition contains its required boundary and adverse case |
| [FEAT-COLL-001](../features/collaboration/FEAT-COLL-001-deals-pipeline-crm.md) | `partially-implemented-verified` | NEXT repeat agent use through PBI-014/021/022; ADR-005 remains Proposed; feature disposition contains its required boundary and adverse case |
| [FEAT-COLL-002](../features/collaboration/FEAT-COLL-002-deals-pipeline-stage-validation.md) | `historical-superseded` | Historical stage validation brief; points to canonical FEAT-COLL-001 and conditional PBI-014 plan |
| [FEAT-COMM-001](../features/commercial/FEAT-COMM-001-subscription-entitlement-gateway.md) | `partially-implemented-verified` | Automated commerce deferred; RES-005 and separate payment activation approval; feature disposition contains its required boundary and adverse case |
| [FEAT-COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) | `approved-planned` | R200 total concierge hypothesis; buyer unselected; operation/implementation and expansion evidence gates open; feature disposition contains its required boundary and adverse case |
| [FEAT-COMM-003](../features/commercial/FEAT-COMM-003-white-label-branded-reports.md) | `partially-implemented-verified` | LATER; branding demand and repeat workflow evidence first; feature disposition contains its required boundary and adverse case |
| [FEAT-DATA-001](../features/data-platform/FEAT-DATA-001-offline-cadastre-vector-pipeline.md) | `partially-implemented-verified` | Later offline workflow; no offline freshness promise; feature disposition contains its required boundary and adverse case |
| [FEAT-DEV-001](../features/developer-platform/FEAT-DEV-001-outbound-mcp-server.md) | `partially-implemented-verified` | Defer outbound expansion; distinct from external MCP clients; feature disposition contains its required boundary and adverse case |
| [FEAT-ENT-001](../features/enterprise/FEAT-ENT-001-immutable-audit-logging.md) | `partially-implemented-verified` | Retain security baseline; defer enterprise SIEM packaging; feature disposition contains its required boundary and adverse case |
| [FEAT-PERM-001](../features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md) | `partially-implemented-verified` | Later PermitWise; PBI-026/038 and legal/source gates retained; feature disposition contains its required boundary and adverse case |
| [FEAT-PERM-002](../features/permitwise/FEAT-PERM-002-departure-risk-engine.md) | `partially-implemented-verified` | Later PermitWise; RES-021/022 and scoring decision unresolved; feature disposition contains its required boundary and adverse case |
| [FEAT-PERM-003](../features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md) | `partially-implemented-verified` | PBI-028 scenario-only PARTIAL/BLOCKED; no full acceptance; feature disposition contains its required boundary and adverse case |
| [FEAT-PERM-004](../features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md) | `proposed` | LATER; shared report lifecycle, legal sources and acceptance first; feature disposition contains its required boundary and adverse case |
| [FEAT-PLAN-001](../features/planning-zoning/FEAT-PLAN-001-dms2015-3d-massing-extrusion.md) | `partially-implemented-verified` | Later evidence-backed massing; RES-006/008 retained; feature disposition contains its required boundary and adverse case |
| [FEAT-PLAN-002](../features/planning-zoning/FEAT-PLAN-002-heritage-overlay-screener.md) | `documented-unverified` | RESEARCH FIRST; DATA-006 and RES-007; feature disposition contains its required boundary and adverse case |
| [FEAT-PROP-001](../features/property-intelligence/FEAT-PROP-001-sectional-title-disambiguation.md) | `documented-unverified` | RESEARCH FIRST; DATA-004/RES-004; feature disposition contains its required boundary and adverse case |
| [FEAT-PROP-002](../features/property-intelligence/FEAT-PROP-002-deeds-transfer-pipeline.md) | `documented-unverified` | RESEARCH FIRST; licensed feed, dates and reuse permission; feature disposition contains its required boundary and adverse case |
| [FEAT-REP-001](../features/reports-evidence/FEAT-REP-001-due-diligence-dossier.md) | `partially-implemented-verified` | Near-term R200 concierge pilot via COMM-002; full dossier deferred; feature disposition contains its required boundary and adverse case |
| [FEAT-REP-002](../features/reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md) | `partially-implemented-verified` | Integrity automation deferred; report ID/revision/private delivered copy now; feature disposition contains its required boundary and adverse case |
| [FEAT-RES-001](../features/future-research/FEAT-RES-001-sub-meter-satellite-change-detection.md) | `research-only` | DEFER; enterprise demand and licensed imagery first; feature disposition contains its required boundary and adverse case |
| [FEAT-RES-002](../features/future-research/FEAT-RES-002-deeds-office-e-lodgement-integration.md) | `research-only` | DEFER; official API/access and practitioner demand first; feature disposition contains its required boundary and adverse case |
| [FEAT-RES-003](../features/future-research/FEAT-RES-003-synthetic-property-yield-underwriting.md) | `research-only` | DEFER; verified rental inputs and institutional validation first; feature disposition contains its required boundary and adverse case |
| [FEAT-SPAT-001](../features/spatial-analysis/FEAT-SPAT-001-site-assembly-studio.md) | `partially-implemented-verified` | Later developer workflow; not pilot minimum; feature disposition contains its required boundary and adverse case |
| [FEAT-SPAT-002](../features/spatial-analysis/FEAT-SPAT-002-environmental-hazard-screening.md) | `documented-unverified` | RESEARCH FIRST; DATA-007 validity and source review; feature disposition contains its required boundary and adverse case |
| [FEAT-VAL-001](../features/valuation/FEAT-VAL-001-statutory-rates-objection-pack.md) | `partially-implemented-verified` | Deferred seasonal product; R200 excludes rates/objection promises; feature disposition contains its required boundary and adverse case |
| [FEAT-VAL-002](../features/valuation/FEAT-VAL-002-automated-valuation-cma.md) | `partially-implemented-verified` | Later CMA; DATA-004 and validation first; feature disposition contains its required boundary and adverse case |

*End of Document 03 — Master Feature Portfolio*
