<!--
FILE: docs/planning/04-COMMERCIAL-FEATURE-PORTFOLIO.md
PURPOSE: Comprehensive commercial feature evaluation, monetization mechanics, buyer personas, willing-to-pay hypotheses, and packaging models.
LAST-VERIFIED: 2026-10-16 (factual documentation and decision synchronization; no runtime acceptance)
AUTHORITY: High (Commercial Product Strategy)
CHANGE NOTES:
  - 2026-10-16 (QDR-053): Synchronized actual buyer/continuation decisions and qualified historical claims; factual corrections only.
  - 2026-10-15 (PORTFOLIO-2026-10): Synchronized owner-approved R200 intent, evidence limits, portfolio ownership and conditional sequencing; no application dispatch approval.
  - 2026-10-14 (PRAR-X PermitWise Expansion Gate 1): Added §5 detailing PermitWise commercial packaging, entitlement tiers, and transactional pricing profiles (`FEAT-PERM-001`..`004`), with all price and TAM numbers strictly marked `HYPOTHESIS`.
  - 2026-10-08 (Task #27): §3 now carries an explicit HYPOTHESIS warning — none of its ZAR figures is a
    CapeWise price, they appear in NO commercial mirror, and the mirrors print a different price regime
    (recorded as CONFLICT-010 items 1 and 6, not reconciled here). §4 added: the `RET-01`…`RET-06`
    retention set promoted out of SRC-025 into owned `PBI-` IDs (PBI-021…PBI-024 new; RET-01→PBI-014 and
    RET-04→PBI-017 mapped to existing rows), with every revenue effect quoted verbatim under its source
    HYPOTHESIS label and the mirror's "CURRENT" claims explicitly NOT adopted. Identifier collision
    disambiguated: this document's §2 "Commercial Code" `COM-0n` labels are LOCAL role labels and are NOT
    the SRC-025 `COM-##` family. Existing §1–§3 prose was not rewritten.
-->

# Document 04 — Commercial Feature Portfolio

> **Status:** ACTIVE & AUTHORITATIVE  
> **Master Index:** [00-PLANNING-INDEX.md](00-PLANNING-INDEX.md)  
> **Methodology:** Reconciles the prior Commercial Roadmap (`REV-01`..`REV-06`) against the Commercial Blueprint (`SRC-025`) and fresh codebase forensics.

---

## Current commercial reading

The [current reconciliation](#portfolio-reconciliation--2026-10-15) records the actual offer hypothesis, unselected research segments, economics and authority limits. The inherited strategy, profiles, pricing ladders, conversion/workload assumptions and competitor/statutory descriptions below are preserved as historical hypotheses. No certification, statutory timing, measured demand, savings or competitor capability claim in that historical body is current evidence or an approved customer promise.

<details>
<summary>Inherited commercial strategy and profiles — historical hypotheses, not current commitments</summary>

## 1. Commercial Strategy & Reconciliation

### The Strategic Synthesis: Shifting from Seasonal Spikes to a Year-Round Decision Engine

The prior Commercial Roadmap (`REV-01` to `REV-06`) anchored its monetization on the municipal rates objection dossier (`REV-01`). While lucrative during a general valuation year, statutory valuation objections under the Municipal Property Rates Act (MPRA Section 49) are subject to a strict **45–60 day municipal inspection window** that occurs only once every four years. Relying on rates appeals as the sole customer acquisition engine creates extreme revenue seasonality.

The **Commercial Blueprint (`SRC-025`)** resolves this dilemma by shifting the year-round commercial anchor to the **Evidence-Sealed Property Due Diligence Dossier (`FEAT-REP-001`)**, surrounded by four synergistic commercial tiers:

```
┌────────────────────────────────────────────────────────┐
│     TIER 1: Public Lead Magnet (Free Guest Access)     │
│     Search · Parcel Boundary · coctFY2025() Rates      │
└───────────────────────────┬────────────────────────────┘
                            │ (Drives 85% of traffic)
┌───────────────────────────▼────────────────────────────┐
│   TIER 2: High-Intent Transactional Exports (Pay-As-You-Go)  │
│   Due Diligence Dossier (R350) · GV2025 Objection Pack (R450)│
└───────────────────────────┬────────────────────────────┘
                            │ (Converts active buyers)
┌───────────────────────────▼────────────────────────────┐
│      TIER 3: Professional Subscription (R850/month)    │
│      Unlimited Dossiers · DMS 2015 3D Massing · Comps   │
└───────────────────────────┬────────────────────────────┘
                            │ (Retention & daily workflow)
┌───────────────────────────▼────────────────────────────┐
│    TIER 4: Developer & Team Workspace (R2,450/month)   │
│    Multi-Parcel Assembly · Deals CRM · Team Seats · API│
└────────────────────────────────────────────────────────┘
```

---

## 2. In-Depth Commercial Feature Profiles

### Commercial Feature 01: Evidence-Sealed Property Due Diligence Dossier (`FEAT-REP-001`)
- **Commercial Code:** `COM-01` (Core Anchor)
- **Target Customer:** Commercial property buyers, conveyancing attorneys, real estate brokers, private wealth managers.
- **Problem Solved:** Compiling property due diligence currently requires searching five disconnected portals (CityMap for zoning, DeedsOffice for title, Municipal roll for rates, environmental GIS for flood risk), taking 2–4 hours of manual labor.
- **Willingness-to-Pay Hypothesis:** `HYPOTHESIS`: High. Buyers and conveyancers will pay **R350–R450 per report** for a single-click, certified due diligence document that saves 3 hours of paralegal time.
- **Acquisition Effect:** High viral acquisition: each report shared with clients, banks, or sellers carries CapeWise branding and verification links.
- **Conversion Effect:** Primary conversion trigger from free guest users encountering paywalled in-depth property tabs.
- **Retention Effect:** Generates monthly repeat purchases from active conveyancers and brokers.
- **Expansion / ARPU Effect:** Natural stepping stone to convert repeat buyers into the Professional subscription tier (R850/mo).
- **Possible Revenue Model:** Transactional (R350/export) or bundled (5 exports included in Pro tier).
- **Data & Licensing Dependencies:** CoCT Erf cadastre, CoCT GV2025 roll, DMS 2015 zoning tables (`DATA-001`, `DATA-002`, `DATA-003`).
- **Technical Dependencies:** `ENAB-004` (Payment Gateway), `ENAB-009` (PDF Watermarking & SHA-256 Seal Engine).
- **Trust & Legal Risk:** Misstating statutory parameters creates liability; requires unambiguous disclaimer that document is an intelligence report, not an official municipal zoning certificate.
- **Competitor Alternatives:** Lightstone Property Report (R120–R250, deeds-focused, zero zoning or 3D bulk intelligence), manual town planner inquiry (R2,500+).
- **CapeWise Differentiation:** Spatial map visualization, canonical `coctFY2025()` rates math, permissible DMS 2015 building bulk, and cryptographic tamper-evident seal.
- **Proof Required Before Launch:** Customer willingness test on 20 conveyancing attorneys; verified PDF layout formatting.
- **Status:** `PARTIAL` (Report components exist; billing & cryptographic seal missing).

---

### Commercial Feature 02: GV2025 Statutory Rates Revaluation & Objection Pack (`FEAT-VAL-001` / `REV-01`)
- **Commercial Code:** `COM-02` (High-Yield Seasonal)
- **Target Customer:** Residential homeowners in high-value suburbs (Atlantic Seaboard, Constantia), commercial property landlords.
- **Problem Solved:** CoCT General Valuation Roll (GV2025) results in sharp property rates increases; property owners who believe their valuation is overstated must lodge formal Section 49 objections with comparable sales evidence within a 45–60 day statutory window.
- **Willingness-to-Pay Hypothesis:** `HYPOTHESIS`: Very High during active roll windows. Owners facing a R2,000/mo rates increase will readily pay **R450–R750** for a turn-key evidence dossier supporting their objection.
- **Acquisition Effect:** Extreme top-of-funnel PR and social acquisition tailwind during municipal valuation release dates.
- **Conversion Effect:** Immediate impulse purchase driven by statutory deadlines.
- **Retention Effect:** Low outside of valuation roll years; serves primarily as an acquisition on-ramp.
- **Expansion / ARPU Effect:** Captures customer contact details for ongoing property monitoring and annual rates tracking.
- **Possible Revenue Model:** Transactional one-off purchase (R450) or Free with Pro subscription.
- **Data & Licensing Dependencies:** CoCT GV2025 roll, historical registered transfers in same allotment area (`DATA-002`, `DATA-004`).
- **Technical Dependencies:** `FEAT-VAL-002` (Comparable Sales Finder), `ENAB-004` (Payment Gateway).
- **Trust & Legal Risk:** Valuation objections can be rejected by the municipal valuer; marketing must emphasize "evidence preparation", not a guaranteed reduction.
- **Competitor Alternatives:** Professional property valuers charging R5,000–R15,000 to submit an objection.
- **CapeWise Differentiation:** 100% automated comparable sales matching within 500m radius, statutory rates reduction calculator, pre-filled CoCT Section 49 form.
- **Proof Required Before Launch:** Review of objection dossier template by registered professional valuer.
- **Status:** `PLANNED` (UI studio partially prototyped in `ValuationAppealStudioDrawer.tsx`).

---

### Commercial Feature 03: DMS 2015 3D Envelope & Massing Extrusion (`FEAT-PLAN-001` / `REV-02`)
- **Commercial Code:** `COM-03` (High-Value Visual Moat)
- **Target Customer:** Property developers, architects, urban planners, high-density residential investors.
- **Problem Solved:** Determining permissible development volume, boundary setbacks, and maximum floor space for an erf under DMS 2015 requires tedious manual calculations and CAD modeling.
- **Willingness-to-Pay Hypothesis:** `HYPOTHESIS`: Strong. Developers readily pay **R2,450/month** for a tool that instantly renders 3D building envelopes across all candidate development parcels.
- **Acquisition Effect:** Viral visual demonstration: 3D interactive models generate high engagement in presentations, pitches, and investor demos.
- **Conversion Effect:** Primary conversion trigger from Professional to Developer/Team tier.
- **Retention Effect:** Becomes an embedded part of the developer’s initial site screening workflow.
- **Expansion / ARPU Effect:** Unlocks Developer team seats and multi-user licensing.
- **Possible Revenue Model:** Included exclusively in Developer/Team tier (R2,450/mo) and Enterprise plans.
- **Data & Licensing Dependencies:** CoCT DMS 2015 zoning tables, erf cadastre geometry (`DATA-001`, `DATA-003`).
- **Technical Dependencies:** WebGL / Three.js performance optimization (`ENAB-015`), client-side geometric clipping.
- **Trust & Legal Risk:** Envelopes represent theoretical maximum bulk; site-specific servitudes or title deed restrictions may limit actual construction. Clear "conceptual zoning envelope" disclaimer required.
- **Competitor Alternatives:** Zero direct automated competitors in South Africa; manual architectural massing studies cost R10,000+.
- **CapeWise Differentiation:** Browser-based 3D extrusion directly integrated with statutory DMS 2015 floor factors and setbacks.
- **Proof Required Before Launch:** Topographic slope validation and performance benchmarking on mobile/laptop GPUs.
- **Status:** `PARTIAL` (1,272 lines implemented in `ZoningEnvelopeMassingService.ts` and `MassingSimulator.tsx`).

---

### Commercial Feature 04: Multi-Parcel Site Assembly & Consolidation Studio (`FEAT-SPAT-001` / `REV-04`)
- **Commercial Code:** `COM-04` (Institutional Deal Tool)
- **Target Customer:** Urban infill property developers, institutional investment funds, commercial land brokers.
- **Problem Solved:** Evaluating contiguous land parcels for urban consolidation requires manually summing individual erf sizes, recalculating combined floor space under zoning rules, and projecting aggregate purchase costs.
- **Willingness-to-Pay Hypothesis:** `HYPOTHESIS`: Very High. A development team evaluating a R50M land assembly will view a **R2,450–R5,000/mo** subscription as negligible overhead.
- **Acquisition Effect:** Targeted account-based marketing to Western Cape property development firms.
- **Conversion Effect:** High-intent demonstration tool during enterprise sales calls.
- **Retention Effect:** High switching costs once active development pipeline portfolios are saved inside CapeWise.
- **Expansion / ARPU Effect:** Drives custom enterprise onboarding and dedicated organization workspaces.
- **Possible Revenue Model:** Developer / Enterprise subscription tier.
- **Data & Licensing Dependencies:** Contiguous erf vector geometries, zoning layers (`DATA-001`, `DATA-003`).
- **Technical Dependencies:** Turf.js spatial union algorithm, multi-erf state store.
- **Trust & Legal Risk:** Spatial union does not guarantee municipal consolidation approval; subject to municipal planning tribunal consent.
- **Competitor Alternatives:** GIS software (QGIS/ArcGIS) operated by expensive in-house GIS technicians.
- **CapeWise Differentiation:** Instant browser-based selection, real-time bulk recalculation, one-click PDF Investment Memo.
- **Proof Required Before Launch:** Spatial union stress-testing on complex non-convex parcel geometries.
- **Status:** `PARTIAL` (Implemented in `siteAssemblyService.ts` and `SiteAssemblyStudio.tsx`).

---

### Commercial Feature 05: Sectional Title Unit Disambiguation & Scheme Register (`FEAT-PROP-001` / `REV-03`)
- **Commercial Code:** `COM-05` (Market Coverage Parity)
- **Target Customer:** Residential estate agents, mortgage originators, sectional title unit buyers.
- **Problem Solved:** 40%+ of residential transactions in metropolitan Cape Town are sectional title apartments; existing open municipal maps only identify the parent erf, failing to show individual unit door numbers, participation quotas, or unit floor areas.
- **Willingness-to-Pay Hypothesis:** `HYPOTHESIS`: Moderate-to-High. Essential for residential estate agents to adopt CapeWise over Lightstone.
- **Acquisition Effect:** Opens the mass-market residential agent segment (thousands of active agents in Western Cape).
- **Conversion Effect:** Removes the #1 reason prospective users abandon CapeWise during trial.
- **Retention Effect:** Critical everyday utility for urban residential real estate agents.
- **Expansion / ARPU Effect:** Broadens addressable subscriber base by 300%.
- **Possible Revenue Model:** Included in Professional and Team subscriptions.
- **Data & Licensing Dependencies:** Licensed Deeds Office Sectional Title database or Surveyor-General sectional plan feed (`DATA-004`).
- **Technical Dependencies:** Sectional title schema normalization in Firestore/Postgres (`DB-ENT-008`).
- **Trust & Legal Risk:** Unit numbers vs section numbers discrepancy (door number vs legal section number); requires clear mapping disclaimer.
- **Competitor Alternatives:** Lightstone Property, WinDeed, LexisNexis Property.
- **CapeWise Differentiation:** Integrated spatial visualization showing the parent building footprint, surrounding zoning, and street context.
- **Proof Required Before Launch:** Data supplier licensing agreement (`DATA-004`) and unit door mapping accuracy audit.
- **Status:** `RESEARCH_REQUIRED` / `PLANNED` (Target Wave 3).

---

### Commercial Feature 06: Production Outbound MCP Property Server (`FEAT-DEV-001` / `REV-06`)
- **Commercial Code:** `COM-06` (AI Ecosystem Moat)
- **Target Customer:** AI application developers, enterprise property data teams, autonomous workflow builders.
- **Problem Solved:** External AI agents (Claude Code, Cursor, ChatGPT, enterprise LLMs) cannot access structured South African property, zoning, and rates intelligence via standard APIs.
- **Willingness-to-Pay Hypothesis:** `HYPOTHESIS`: Moderate. Developers pay **R1,500–R5,000/month** for dedicated MCP access and API quotas.
- **Acquisition Effect:** Viral distribution within developer, tech, and AI communities.
- **Conversion Effect:** Developer self-serve onboarding.
- **Retention Effect:** High architectural lock-in once integrated into customer agent pipelines.
- **Expansion / ARPU Effect:** Metered API usage beyond plan quotas.
- **Possible Revenue Model:** Developer Subscription (R1,500/mo) + metered usage per 1,000 tool queries.
- **Data & Licensing Dependencies:** Cadastre, zoning, and valuation query APIs (`CAP-002`, `CAP-004`, `CAP-005`).
- **Technical Dependencies:** Token authentication, rate limiting, SSE streaming transport (`ENAB-001`, `ENAB-016`).
- **Trust & Legal Risk:** AI agents acting on automated data may hallucinate advice; responses must return strict data provenance tiers.
- **Competitor Alternatives:** Zero competitors in Africa offering Model Context Protocol spatial property intelligence.
- **CapeWise Differentiation:** First-mover advantage as Africa's premier urban property MCP server.
- **Proof Required Before Launch:** End-to-end integration test with Claude Desktop and Cursor; API key authentication guard.
- **Status:** `PARTIAL` (Engine exists in `capewiseMcpServer.ts`; auth & billing middleware missing).

---

## 3. Commercial Packaging & Pricing Matrix

> [!WARNING]
> **Every figure in this table is a `HYPOTHESIS (unvalidated)` — none is a CapeWise price, offer, or commitment.**
> No customer, pilot, or transaction evidence exists in this repository for any of them (`CONFLICT-002`,
> `10-DELIVERY-WAVES.md` gap G-3, and `SRC-026`: "No customer interviews or willingness-to-pay study was
> available." `docs/specifications/08-COMMERCIAL-FEATURE-REPORT-2026-10-07.md:909`).
> **This table additionally disagrees with all three commercial mirrors, and no side arbitrates it**
> (`CONFLICT-010` items 1 and 6, `01-EVIDENCE-AND-SOURCE-REGISTER.md`): the mirrors print R0 / R999 / R2,999 /
> R15,000+ (`09-COMMERCIAL-FEATURE-ROADMAP.md:46-51`), a per-dossier test price of R249 with an R499 enhanced-case
> test (`08-…:651`, `08-…:663`), and R149–R499 / R499 / R999–R1,499 / R2,999 monetisation cells
> (`07-…:753-755`). The R350 / R450 / R850 / R2,450 / R6,500 values below appear in **no mirror** (verified by
> `grep` for `R350`, `R450`, `R850`, `R2,450`, `R6,500` across mirrors 07–09, 2026-10-08 — only the unrelated
> competitor range "R95–R350 per report" at `09:34` and a per-pull cost line at `08:676` matched). Reconciling
> them into one tested offer is `RES-011` + `RES-012`, an owner decision gated behind `RES-005`. Payment-provider
> names in the "Commercial Mechanism" column are **not decided** — see `CONFLICT-011`.

| Commercial Tier | Target Audience | Target Price (ZAR) | Included Capabilities & Entitlements | Commercial Mechanism |
|---|---|---|---|---|
| **Public Guest** | Casual visitors, first-time homeowners | Free / R0 | Public Map canvas, Algolia search, basic parcel boundary, public `coctFY2025()` rates scorecard. | Lead magnet; watermarked previews. |
| **Pay-Per-Export** | One-off buyers, occasional conveyancers | R350 / export | Full single-parcel Due Diligence Dossier with cryptographic SHA-256 seal, zero watermark, 24-hr download link. | One-time credit card checkout (Stripe / PayFast). |
| **Professional** | Independent brokers, town planners, valuers | R850 / month | 25 full Dossier exports/mo, Comparable Sales Finder, Rezoning Wizard, Bookmarks & Saved Maps, Priority support. | Monthly recurring SaaS subscription. |
| **Developer / Team** | Property developers, land acquisition, small firms | R2,450 / month | Unlimited Dossiers, DMS 2015 3D Massing Extrusion, Site Assembly Studio, Deals CRM, 3 team seats. | Monthly / Annual SaaS subscription. |
| **Enterprise / API** | Broking houses, financial institutions, proptechs | Custom (R6,500+/mo) | Unlimited seats, Outbound MCP Server, Custom Data Ingestion, Dedicated Account Manager, SLA, White-label branding. | Annual commercial contract. |

---

## 4. Retention & Workflow Feature Set (`RET-01`…`RET-06`, promoted 2026-10-08)

Reconciled out of `SRC-025` (`docs/specifications/07-COMMERCIAL-FEATURE-BLUEPRINT.md:353-360`) to close gap
**G-4** and make `MS-08` executable (`10-DELIVERY-WAVES.md` §4). Source IDs are cited for provenance only and
are **not** planning IDs (`CONFLICT-008`). Acceptance criteria live in `05-PRODUCT-BACKLOG.md` §4.

> [!IMPORTANT]
> **Identifier disambiguation.** The "Commercial Code" labels used in §2 (`COM-01`…`COM-06`) are **local role
> labels inside this document** and do NOT reference the `SRC-025` `COM-##` family, where `COM-01` is Billing
> and `COM-02` is entitlements/metering (`07:197-198`, `07:618-619`). The collision is recorded as
> `CONFLICT-010` item 5. The pre-existing labels were not renamed, because a rename would silently rewrite
> this document's history without an owner decision.

| Source ID (mirror 07) | Feature as printed | Planning IDs | In-Repo Anchor | Status | Revenue Effect — **HYPOTHESIS, verbatim from source** |
|---|---|---|---|---|---|
| `RET-01` | Deals pipeline / acquisitions CRM | `PBI-014` (existing) + `FEAT-COLL-001` | `CAP-009` deals board | `PARTIAL` | "Team retention and seat expansion" |
| `RET-02` | Project workspaces + evidence timeline | **`PBI-021`** (new) | `FEAT-COLL-001`, `ENAB-003` | `PROPOSED` | "Makes switching cost about workflow history, not lock-in" |
| `RET-03` | Reusable analysis templates | **`PBI-022`** (new) | saved maps/presets surface | `PROPOSED` | "Speed + consistency; valuable for teams" |
| `RET-04` | Branded / white-label client outputs | `PBI-017` (existing) + `FEAT-COMM-003` | `ENAB-006`, `ENAB-009` | `PROPOSED` | "Table-stakes for professional adoption; Lightstone already supports branding" |
| `RET-05` | AI evidence copilot & report drafting | **`PBI-023`** (new) | `FEAT-AI-001`, `CAP-013` | `PROPOSED` | "Retention and productivity; not a standalone moat" |
| `RET-06` | Change log and report versioning | **`PBI-024`** (new) | `FEAT-REP-002`, `ENAB-007`, `ENAB-014` | `PROPOSED` | "Auditability supports enterprise renewal" |

**What is NOT claimed here:** the "CURRENT" / "CURRENT surface" statuses in mirror 07's own table
(`07:355-359`) are **PDF-claimed statuses and were not adopted**, because the mirror carries "ZERO authority
for implementation state" (`07:32`). Every row above therefore starts at `PROPOSED`, except `RET-01`/`RET-04`
which inherit the `PARTIAL`/`PROPOSED` status already recorded for `PBI-014`/`PBI-017` in the §2 table of
`05-PRODUCT-BACKLOG.md`. The retention set is also gated by `RES-013` (repeat-demand evidence) and
`RES-017` (funnel instrumentation): with no product analytics in-repo, none of these revenue effects can be
measured, so none may be presented as a projected retention gain.

---

## 5. PermitWise Commercial Packaging & Entitlement Profile (`FEAT-PERM-001`…`FEAT-PERM-004`)

PermitWise expands CapeWise into the high-value statutory land use and development feasibility market. Its commercial architecture is designed around two monetization paths: high-margin **transactional single-dossier sales** and recurring **professional tier upgrades**.

> [!WARNING]
> **Commercial Hypotheses Only:**  
> All pricing figures, conversion rates, and revenue projections below are `HYPOTHESIS (unvalidated)` planning assumptions derived from seed documents (`SRC-031`, `SRC-032`). They do not represent active production prices and are subject to empirical willingness-to-pay validation under research spike `RES-023`.

### 5.1 Packaging Tiers & Entitlements

| Packaging Tier | Target Customer | Pricing Structure (`HYPOTHESIS`) | Included Feasibility Entitlements | Commercial Role |
|---|---|---|---|---|
| **Pay-Per-Screener (Self-Service)** | Occasional buyers, architects, private owners | **R450 per erf** (Single Transaction) | 1x Statutory Permitted Use Screener (`FEAT-PERM-001`), primary vs consent use classification, statutory by-law citations, PDF download. | Low-friction acquisition entry point; converts ad-hoc buyers. |
| **Comprehensive Feasibility Dossier** | Commercial developers, town planners, conveyancers | **R1,250 per assessment** (Single Transaction) | Full Feasibility Dossier (`FEAT-PERM-004`), Section 42 Departure Risk scoring (`FEAT-PERM-002`), Multi-parcel assembly lift (`FEAT-PERM-003`), SHA-256 seal. | High-margin due diligence export; replaces R5k–R15k town planning desktop review. |
| **Professional Subscription Add-on** | Independent town planners, architectural firms, boutique brokerages | **+R650 / month** on top of Pro (or R1,500/mo bundled) | 10x Permitted Use Screeners/mo, 2x Comprehensive Dossiers/mo, unutilized bulk calculator, priority municipal layer updates. | Increases Professional ARPU; embeds into daily consulting workflow. |
| **Developer / Enterprise Workspace** | Mid-to-large residential & commercial developers, REITs | Included in **R2,450 / month** Developer Tier | Unlimited Permitted Use Screeners, 10x Comprehensive Dossiers/mo, Cadastral Lineage Graph, 3D Envelope Extrusion, Multi-seat sharing. | Primary driver for team seat upgrades and annual developer commitments. |

### 5.2 Unit Economics & Lifecycle Rationale

- **Economics hypothesis, unvalidated:** The inherited planner-price/time comparisons and R1,250 automated dossier proposition are not established market or delivery evidence. Willingness to pay, turnaround, operating cost and professional review must be measured; no certification, margin or percentage saving is promised. This is separate from the R200 concierge experiment.
- **Proposed automated lifecycle (Candidate [`ADR-0021`](../decisions/ADR-0021-commercial-entitlement-report-lifecycle.md)):** Reserve/compile/capture is a candidate architecture, not the existing payment flow or an accepted ADR amendment. Provider fulfillment, failure/refund and artifact-access acceptance remain gates.
- **Historical versions and retention (Candidate [`ADR-0022`](../decisions/ADR-0022-regulatory-change-and-report-validity.md)):** Preserve delivered content and source/effective dates under an approved privacy/retention policy; historical reproducibility does not confer permanent legal or factual validity. Amendment notices, reassessment offers/tokens and retention architecture remain proposals. Source/professional acceptance and formal ADR decisions are still required.

---

</details>

## Portfolio reconciliation — 2026-10-15

The six-round interview (QDR-026–049) and exact Markdown authorization (QDR-050) govern this package, qualified by the current-task buyer answer QDR-060. Estate agents and registered planners/small consultancies remain research candidates; choose a first buyer only after discovery. QDR-060 supersedes QDR-059's separate-session selection for this documentation package; QDR-059 is retained as decision history. FEAT-COMM-002 owns the R200 total-payable source-brief hypothesis; its conditional plan remains preparation-only. Factual corrections and decision synchronization may proceed; new wedge features, expanded specifications and automation remain held until three genuine paid-and-delivered orders plus twelve logged conversations are evidenced. No current rates estimate, statutory clearance, certified valuation, mandatory MCP/AI, automatic subscription or public cryptographic promise. P0 trust/security retains precedence. Document 15 remains dispatch authority; no implementation, customer contact, operation or charging authority follows from documentation approval.

### R200 offer, buyer and honest economics

The candidate experiment is a readable Cape Town source brief. Estate-agent listing/mandate work and registered-planner source gathering remain two research hypotheses under QDR-051; neither buyer is selected. Test useful identity matching, dated context and clear gaps against existing alternatives before asserting differentiation. Eligible property minimum and refund requirements remain COMM-002 R200-AC-01/02/04/07. Named-property sharing is limited to the agreed buyer/recipient scope; public samples require redaction and source-specific permission.

The exact price is R200 total payable for agreed standard scope, not R199 or an open R195–R250 range. Two business days is a proposed standard only after eligibility/scope/payment and actual capacity; each order’s deadline is agreed. No automatic subscription, current rates or compulsory upsell. Existing tier/price/revenue figures elsewhere remain historical/unvalidated hypotheses, not the pilot’s contract.

Record gross receipt, provider/tax/other cash costs, refunds and net cash contribution separately from founder acquisition/research/draft/QA/delivery/support/rework time. Labour-cost ceiling is selected after actual orders. Warm contact count, demand, conversion, repeat use, service capacity and profitability are UNKNOWN. First-customer milestone requires a legitimate independent buyer, confirmed payment, promised delivery, feedback and costs. New wedge features, expanded specifications and automation additionally require three genuine paid-and-delivered orders plus twelve logged conversations under QDR-052/053; repeat-use, stable QA and contribution evidence remain expansion requirements.

Reuse COM-01 as support and COMM-001 for later payment infrastructure. A separately approved low-cost manual method can validate demand without completed subscription automation; required security/privacy/source assurance is not waived. No contact or payment has been made by this task.

*End of Document 04 — Commercial Feature Portfolio*
