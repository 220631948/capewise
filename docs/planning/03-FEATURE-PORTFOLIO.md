<!--
FILE: docs/planning/03-FEATURE-PORTFOLIO.md
PURPOSE: Master product capability catalogue mapping all existing, partial, planned, and proposed CapeWise features across 12 product domains.
LAST-VERIFIED: 2026-10-07
AUTHORITY: High (Product Capability Taxonomy)
-->

# Document 03 — Master Feature Portfolio

> **Status:** ACTIVE & AUTHORITATIVE  
> **Master Index:** [00-PLANNING-INDEX.md](00-PLANNING-INDEX.md)  
> **Scope:** The authoritative catalogue of all product capabilities across CapeWise.

---

## 1. Domain Taxonomy & Feature Distribution

| Domain Code | Product Domain | Total Features | CURRENT | PARTIAL | PLANNED | PROPOSED | RESEARCH | BLOCKED |
|---|---|---|---|---|---|---|---|---|
| `COMM` | Commercial & Monetization | 5 | 0 | 0 | 3 | 2 | 0 | 0 |
| `PROP` | Property Intelligence & Identity | 6 | 2 | 1 | 1 | 1 | 1 | 0 |
| `VAL` | Valuation & Rates Intelligence | 5 | 2 | 2 | 1 | 0 | 0 | 0 |
| `PLAN` | Town Planning & Zoning (DMS 2015) | 6 | 2 | 2 | 2 | 0 | 0 | 0 |
| `SPAT` | Spatial Analysis & GIS Geoprocessing | 5 | 2 | 1 | 1 | 1 | 0 | 0 |
| `REP` | Reports & Evidence Dossiers | 5 | 2 | 1 | 2 | 0 | 0 | 0 |
| `COLL` | Collaboration & Portfolio CRM | 5 | 2 | 1 | 1 | 1 | 0 | 0 |
| `DEV` | Developer Platform & MCP | 4 | 1 | 1 | 1 | 1 | 0 | 0 |
| `ENT` | Enterprise & Governance | 4 | 0 | 1 | 2 | 1 | 0 | 0 |
| `AI` | AI Agent & Spatial Intelligence | 4 | 1 | 1 | 1 | 1 | 0 | 0 |
| `DATA` | Data Platform & Cadastre Ingestion | 5 | 2 | 1 | 1 | 0 | 1 | 0 |
| `ADM` | Administration & Platform Security | 4 | 1 | 2 | 1 | 0 | 0 | 0 |
| **TOTAL** | **All 12 Product Domains** | **58** | **17** | **14** | **17** | **8** | **2** | **0** |

---

## 2. Domain 1: Commercial & Monetization (`FEAT-COMM`)

### `FEAT-COMM-001`: Commercial Subscription, Payment & Entitlement Gateway
- **Domain:** Commercial & Monetization (`COMM`)
- **Customer Problem:** CapeWise offers high-value property intelligence for free without usage caps or monetization, creating zero revenue and high server hosting liabilities.
- **Target User:** Commercial Property Developers, Estate Agents, Town Planners, Investors.
- **Business Outcome:** Unlocks paid ARR via Stripe / PayFast subscription billing (Free, Professional @ R850/mo, Team @ R2,450/mo, Enterprise).
- **Status:** `PLANNED` (Target Wave 1)
- **Sources:** `SRC-025`, `SRC-026`, `SRC-027`
- **Traceability:** `PRD-FR-035` · `FLOW-003` · Unlocks all commercial features · Relates to `CAP-021`, `CAP-022`
- **Commercial Value:** Critical (Direct monetization engine; unlocks R50k–R250k MRR).
- **Strategic Value:** Foundational (Enables product sustainability).
- **Implementation Summary:** Integrate Stripe / PayFast checkout, webhook receiver in Express, Firestore subscription collection, and server-side entitlement middleware (`requireEntitlement`).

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
- **Business Outcome:** Strong upgrade incentive for Professional to Team/Enterprise tier (R2,450/mo+).
- **Status:** `PROPOSED` (Target Wave 4)
- **Sources:** `SRC-026`
- **Traceability:** `PRD-FR-037` · `FLOW-010` · Relates to `CAP-010`
- **Commercial Value:** Medium (Drives tier expansion and enterprise lock-in).
- **Strategic Value:** High (Viral brand distribution through shared PDF dossiers).
- **Implementation Summary:** Tenant-level logo and disclaimer asset storage in Azure Blob; dynamically injected into PDF header/footer.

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
- **Business Outcome:** Generates high-velocity seasonal revenue spikes (R350–R750 per objection pack) during active municipal objection windows.
- **Status:** `PLANNED` (Target Wave 2)
- **Sources:** `SRC-002`, `SRC-025`, `SRC-027` (REV-01)
- **Traceability:** `PRD-FR-012` · `FLOW-007` · Relates to `CAP-004`, `CAP-008`
- **Commercial Value:** High Seasonal (High conversion velocity during municipal review cycles).
- **Strategic Value:** High (Mass market viral customer acquisition).
- **Implementation Summary:** Prefill CoCT Section 49 objection form with statutory rates differential, comparable transfers, and export to PDF.

### `FEAT-VAL-002`: Automated Valuation Model (AVM) & Spatial Comparables Finder
- **Domain:** Valuation & Rates Intelligence (`VAL`)
- **Customer Problem:** Property owners and buyers lack objective, algorithmic property valuation estimates backed by recent spatial comparables.
- **Target User:** Real Estate Investors, Mortgage Brokers, Buyers.
- **Business Outcome:** Daily retention anchor for Professional tier subscribers.
- **Status:** `PARTIAL` (Target Wave 2)
- **Sources:** `SRC-023`, `SRC-025`
- **Traceability:** `PRD-FR-014` · `FLOW-008` · Relates to `CAP-008`
- **Commercial Value:** High (Core feature of Pro subscription).
- **Strategic Value:** High (Competitive differentiator against manual spreadsheets).
- **Implementation Summary:** Expand `ComparableSalesFinder.tsx` with time-adjusted regression and confidence scoring.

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
- **Business Outcome:** Strongest visual differentiator; primary conversion driver for Developer tier (R2,450/mo).
- **Status:** `PARTIAL` (Target Wave 2)
- **Sources:** `SRC-001`, `SRC-023`, `SRC-025`, `SRC-027` (REV-02)
- **Traceability:** `PRD-FR-018` · `FLOW-019` · Relates to `CAP-005`, `CAP-006`
- **Commercial Value:** Very High (Saves developers R10,000+ per preliminary site appraisal).
- **Strategic Value:** Dominant Moat (No competitor in South Africa offers browser-based DMS 2015 3D massing).
- **Implementation Summary:** Core engine active in `ZoningEnvelopeMassingService.ts` (1,272 lines); complete MapLibre 3D layer integration and export.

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
- **Business Outcome:** Unlocks high-ticket Developer and Enterprise subscriptions (R2,450/mo to R12,000/mo).
- **Status:** `PARTIAL` (Target Wave 2)
- **Sources:** `SRC-023`, `SRC-025`, `SRC-027` (REV-04)
- **Traceability:** `PRD-FR-022` · `FLOW-006` · Relates to `CAP-007`
- **Commercial Value:** Very High (Targeted at professional land acquisition teams).
- **Strategic Value:** High (Drives sticky, collaborative project workflows).
- **Implementation Summary:** Service implemented in `siteAssemblyService.ts` (374 lines); integrate Turf union UI with consolidated feasibility card.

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
- **Business Outcome:** **Primary year-round commercial revenue driver** (sold as single exports @ R350–R450 or included in Pro subscriptions).
- **Status:** `PARTIAL` (Target Wave 2)
- **Sources:** `SRC-025`, `SRC-026`
- **Traceability:** `PRD-FR-025` · `FLOW-010` · Relates to `CAP-010`, `CAP-023`
- **Commercial Value:** Critical (The core recurring product of CapeWise).
- **Strategic Value:** Critical (The definitive standard for Cape Town property dossiers).
- **Implementation Summary:** Modernize `dossierPdfService.ts` to include SHA-256 cryptographic hash seal, verification QR code, statutory disclaimer, and full municipal data summary.

### `FEAT-REP-002`: Cryptographic Report Verification Service
- **Domain:** Reports & Evidence Dossiers (`REP`)
- **Customer Problem:** PDF reports can be tampered with or edited to misrepresent property zoning or rates in bank loan or municipal submissions.
- **Target User:** Banks, Conveyancers, Municipal Officials.
- **Business Outcome:** Establishes institutional trust; creates viral inbound acquisition loops as third parties verify reports.
- **Status:** `PLANNED` (Target Wave 2)
- **Sources:** `SRC-025`, `SRC-026`
- **Traceability:** `PRD-NFR-008` · `FLOW-010` · Relates to `CAP-023`
- **Commercial Value:** High (Institutional trust anchor).
- **Strategic Value:** Very High (Public verification URL `/verify/:sealId` serves as marketing funnel).
- **Implementation Summary:** Compute SHA-256 digest of PDF data payload; store in Firestore `/report_seals`; serve read-only verification page.

---

## 8. Domain 7: Collaboration & Portfolio Management (`FEAT-COLL`)

### `FEAT-COLL-001`: Deals Pipeline & Institutional Investment CRM
- **Domain:** Collaboration & Portfolio Management (`COLL`)
- **Customer Problem:** Property acquisition teams track potential purchases in chaotic spreadsheets without spatial context or shared underwriting assumptions.
- **Target User:** Land Acquisition Teams, Commercial Broking Houses.
- **Business Outcome:** Drives multi-seat Team subscriptions (R2,450/mo to R5,000/mo).
- **Status:** `CURRENT` / `PARTIAL` (Target Wave 3)
- **Sources:** `SRC-023`, `SRC-026`
- **Traceability:** `PRD-FR-028` · `FLOW-008` · Relates to `CAP-009`
- **Commercial Value:** High (SaaS retention engine).
- **Strategic Value:** High (Creates network effects across real estate firms).
- **Implementation Summary:** Kanban pipeline exists in `DealsPage.tsx`; wire team activity stream and stage transition validation.

---

## 9. Domain 8: Developer Platform & APIs (`FEAT-DEV`)

### `FEAT-DEV-001`: Production Outbound Model Context Protocol (MCP) Server
- **Domain:** Developer Platform & APIs (`DEV`)
- **Customer Problem:** Developers and enterprise AI agents (Claude, Cursor, ChatGPT) cannot query Cape Town parcel cadastre, zoning, and valuation programmatically.
- **Target User:** AI Developers, PropTech Startups, Enterprise Data Teams.
- **Business Outcome:** Unlocks API and developer subscription plans (R1,500/mo+).
- **Status:** `PARTIAL` (Target Wave 3)
- **Sources:** `SRC-023`, `SRC-027` (REV-06)
- **Traceability:** `PRD-FR-032` · `FLOW-014` · Relates to `CAP-014`
- **Commercial Value:** Medium (Developer tier ARR).
- **Strategic Value:** Dominant (Positions CapeWise as the spatial API standard for AI agents in Africa).
- **Implementation Summary:** Native MCP server built in `capewiseMcpServer.ts` (583 lines); add API key authentication and rate limiting.

---

## 10. Domain 9: Enterprise & Governance (`FEAT-ENT`)

### `FEAT-ENT-001`: Immutable Audit Logging & Tenancy Governance
- **Domain:** Enterprise & Governance (`ENT`)
- **Customer Problem:** Enterprise clients and government entities cannot procure software that lacks audit trails for property inquiries, report exports, and user impersonation.
- **Target User:** Enterprise Compliance Officers, Municipal Auditors.
- **Business Outcome:** Mandatory prerequisite for Enterprise annual contracts (R50,000+ ARR).
- **Status:** `PARTIAL` (Target Wave 4)
- **Sources:** `SRC-012`, `SRC-026`
- **Traceability:** `PRD-NFR-005` · `FLOW-015` · Relates to `CAP-018`
- **Commercial Value:** High (Prerequisite for enterprise sales).
- **Strategic Value:** High (Compliance barrier to entry for competitors).
- **Implementation Summary:** Implement append-only Firestore audit stream (`/audit_logs`) and super-admin impersonation tracking.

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
- **Customer Problem:** 76 Express endpoints currently lack inline route guards; `/api/onboard` allows unauthorized claim escalation, risking platform breach.
- **Target User:** Platform Administrator, Security Auditor.
- **Business Outcome:** Platform safety, zero data leaks, zero unauthorized API access.
- **Status:** `PARTIAL` (Target Wave 0 — Top Priority)
- **Sources:** `SRC-012`, `SRC-013`, `SRC-023`
- **Traceability:** `PRD-NFR-002` · `TRD-SEC-001` · Relates to `CAP-016`
- **Commercial Value:** Foundational (Prerequisite for any paid transactions).
- **Strategic Value:** Non-negotiable (Trust zero).
- **Implementation Summary:** Fix `/api/onboard` escalation; apply `requireAuth` and role validation middleware across all Express endpoints (`IMP-001`).

---
*End of Document 03 — Master Feature Portfolio*
