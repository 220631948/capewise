<!--
FILE: docs/planning/07-RESEARCH-VALIDATION-BACKLOG.md
PURPOSE: Inventory of critical legal, statutory, data licensing, customer demand, and technical research spikes required before committing engineering resources.
LAST-VERIFIED: 2026-10-15 (portfolio reconciliation; source inspection only unless separately stated)
AUTHORITY: High (Research & Discovery Spikes)
CHANGE NOTES:
  - 2026-10-16 (QDR-060 legal/data scope correction): RES-027 records unresolved reserved-work classification, not a finding that factual compilation is prohibited; RES-028 records exact source/item/map rights still to be checked. City policy supports business reuse of released portal data, but not blanket clearance. No legal opinion or exact dataset clearance is asserted. RES-026 keeps the Open-Meteo free hosted API non-commercial-only.
  - 2026-10-15 (PORTFOLIO-2026-10): Synchronized owner-approved R200 intent, evidence limits, portfolio ownership and conditional sequencing; no application dispatch approval.
  - 2026-10-14 (PERMITWISE-DOC-AUDIT): added `RES-025` (gazette authority and licensing verification for the two divergent CoCT DMS 2015 schedules — `CONFLICT-019`). **Clarification, not a downgrade:** the `RATIFIED` status on `RES-021`..`024` records that a Gate-3 grilling session ratified the *decision to run those spikes*; it is not evidence that the statutory, legal or market research was **performed** — no permitwise module carries a licence, gazette version, or retrieval date (`PW-10`, `DATA-012`). The rows are left untouched so the decision record survives; readers must not treat `RATIFIED` as `VERIFIED`.
  - 2026-10-14 (PERMITWISE-RATIFIED): recorded ratified architectural decisions for `RES-021`..`024` confirmed in Gate 3 grilling session.
  - 2026-10-14 (PRAR-X PermitWise Expansion Gate 1): Added research spikes `RES-021` (MPT Decision Open Data & Legal Precedent Extraction), `RES-022` (Statutory Departure Liability & Disclaimers), `RES-023` (Willingness-to-Pay for Permitting Dossiers), and `RES-024` (Historical Cadastral Lineage Sources).
  - 2026-10-08 (Task #27): opened `RES-011`…`RES-020` (specifications in new §3) for every imported
    commercial item whose acceptance depends on an unverified business assumption — one-off price points,
    tier-regime reconciliation, repeat demand, referral-fee legality, residual-value cost inputs,
    pending-conveyancing data, funnel instrumentation, amendment-change monitoring, connector demand, and
    enterprise procurement evidence. `RES-005` remains OPEN and untouched; it still gates
    `MS-03 → MS-04 → MS-05`. Recorded the pre-existing dangling `FEAT-PLAN-003` / `FEAT-RES-001` citations.
    No mirror figure was adopted as fact; each is quoted verbatim with its HYPOTHESIS label.
-->

# Document 07 — Research & Validation Backlog

> **Status:** ACTIVE & AUTHORITATIVE  
> **Master Index:** [00-PLANNING-INDEX.md](00-PLANNING-INDEX.md)  
> **Directive:** No engineering code should be written for capabilities with unresolved high-risk research questions. Validate before building.

---

## 1. Master Research Spike Registry

| Research ID | Title | Category | Affected Features | Priority | Status | Target Wave | Owner Role |
|---|---|---|---|---|---|---|---|
| `RES-001` | **Municipal Open Data Commercial Redistribution Rights** | `LEGAL` | `FEAT-COMM-001`, `FEAT-VAL-001` | `P0` | `PLANNED` | `WAVE-0` | Legal Counsel |
| `RES-002` | **POPIA Compliance on Deeds Transfers & PII Scrubbing** | `STATUTORY` | `FEAT-PROP-002`, `FEAT-VAL-002` | `P0` | `CURRENT` | `WAVE-0` | Compliance Officer |
| `RES-003` | **Conveyancer & Broker Willingness-to-Pay Price Elasticity** | `CUSTOMER` | `FEAT-COMM-001`, `FEAT-REP-001` | `P1` | `PLANNED` | `WAVE-1` | Product Manager |
| `RES-004` | **Sectional Title Schemes Data Licensing & Feed Pricing** | `DATA` | `FEAT-PROP-001` | `P1` | `PLANNED` | `WAVE-2` | Data Acquisition Lead |
| `RES-005` | **PayFast vs Stripe vs Peach Payments SA Merchant Evaluation** | `COMMERCIAL`| `FEAT-COMM-001`, `FEAT-COMM-002` | `P1` | `PLANNED` | `WAVE-1` | FinOps Engineer |
| `RES-006` | **DMS 2015 3D Topographic Slope & Elevation Adjustment** | `GIS` | `FEAT-PLAN-001` | `P2` | `PLANNED` | `WAVE-2` | Senior GIS Architect |
| `RES-007` | **Heritage Western Cape (HWC) HPOZ & 60-Year Layer Access** | `STATUTORY` | `FEAT-PLAN-002` | `P2` | `PLANNED` | `WAVE-3` | Town Planning Lead |
| `RES-008` | **Mobile WebGL 3D Massing Battery & Memory Benchmark** | `PERFORMANCE`| `FEAT-PLAN-001` | `P2` | `PLANNED` | `WAVE-2` | Web Performance Eng |
| `RES-009` | **Commercial Sub-Meter Satellite Imagery Pricing & Feeds** | `LICENSING` | `FEAT-RES-001` | `P4` | `PROPOSED` | `WAVE-6` | GIS Strategist |
| `RES-010` | **Municipal Planning Tribunal (MPT) Decisions Scrape Feasibility**| `DATA` | `FEAT-PLAN-003` | `P3` | `PROPOSED` | `WAVE-4` | Data Engineer |
| `RES-011` | **One-Off Report Price-Point Willingness-to-Pay Test** | `CUSTOMER` | `FEAT-REP-001`, `FEAT-COMM-002`, `FEAT-VAL-001` | `P1` | `PROPOSED` | `WAVE-1` | Product Manager |
| `RES-012` | **Subscription Packaging & Tier-Regime Reconciliation** | `COMMERCIAL` | `FEAT-COMM-001`, `FEAT-COMM-002`, `FEAT-COMM-003` | `P1` | `PROPOSED` | `WAVE-1` | PO/GTM |
| `RES-013` | **Repeat-Demand & Retention Evidence for Episodic Professional Use** | `CUSTOMER` | `FEAT-COLL-001`, `PBI-021`…`PBI-024` | `P1` | `PROPOSED` | `WAVE-3` | PO/GTM |
| `RES-014` | **Professional-Review Handoff: Legality, Panel & Fee Disclosure** | `LEGAL` | `FEAT-REP-001`, `FEAT-VAL-001` | `P3` | `PROPOSED` | `WAVE-4` | Legal Counsel |
| `RES-015` | **Residual-Value & Feasibility Cost-Input Sources** | `COMMERCIAL` | `FEAT-PLAN-001`, `FEAT-SPAT-001` | `P2` | `PROPOSED` | `WAVE-3` | Product Manager |
| `RES-016` | **Pending-Conveyancing / Rates-Clearance Data Availability, Consent & Lag** | `DATA` | `FEAT-PROP-002`, `FEAT-COLL-001` | `P3` | `PROPOSED` | `WAVE-4` | Data Acquisition Lead |
| `RES-017` | **Commercial Funnel Event Taxonomy & Baseline Instrumentation** | `ANALYTICS` | `FEAT-COMM-001`, `FEAT-REP-001`, `ENAB-018` | `P0` | `PROPOSED` | `WAVE-1` | Web Performance Eng |
| `RES-018` | **Planning-Amendment / Change-Monitor Source Feasibility** | `DATA` | `FEAT-PLAN-001`, `FEAT-PROP-002` | `P2` | `PROPOSED` | `WAVE-4` | Data Engineer |
| `RES-019` | **CRM / Office Connector Demand Evidence (single connector, not a catalogue)** | `CUSTOMER` | `FEAT-COLL-001`, `FEAT-DEV-001` | `P3` | `PROPOSED` | `WAVE-4` | Product Manager |
| `RES-020` | **Enterprise Procurement Evidence Pack (restore drill, audit access, SLA basis)** | `COMMERCIAL` | `FEAT-ENT-001`, `ENAB-014` | `P2` | `PROPOSED` | `WAVE-5` | Security Eng |
| `RES-021` | **Municipal Planning Tribunal (MPT) Decisions Open Data & Legal Precedent Extraction** | `DATA` | `FEAT-PERM-002` | `P2` | `RESEARCH_REQUIRED` (prior intent retained; outcome evidence open) | `WAVE-4` | Data Engineer |
| `RES-022` | **Statutory Land Use Departure Liability & Legal Disclaimer Framework** | `LEGAL` | `FEAT-PERM-001`, `FEAT-PERM-002` | `P1` | `RESEARCH_REQUIRED` (prior intent retained; outcome evidence open) | `WAVE-3` | Legal Counsel |
| `RES-023` | **Willingness-to-Pay for Automated Permitting Feasibility Dossiers** | `CUSTOMER` | `FEAT-PERM-001`, `FEAT-PERM-004` | `P1` | `RESEARCH_REQUIRED` (prior intent retained; outcome evidence open) | `WAVE-3` | Product Manager |
| `RES-024` | **Historical Cadastral Lineage & Deed Consolidation Records Access** | `GIS` | `FEAT-PERM-003` | `P2` | `RESEARCH_REQUIRED` (prior intent retained; outcome evidence open) | `WAVE-3` | Senior GIS Architect |
| `RES-025` | **CoCT DMS 2015 Schedule Divergence: Gazette Authority & Licensing Verification** | `LEGAL` / `DATA` | `FEAT-PERM-001`, `FEAT-PERM-002`, `FEAT-PLAN-001` | `P1` | `PLANNED` | `WAVE-3` | Legal Counsel / GIS Architect |
| `RES-026` | **Open GIS MCP software/data/hosted-service suitability** | `TECHNICAL` / `DATA` | Future QA/developer research; not pilot prerequisite | `P2` | `RESEARCH_REQUIRED` (source survey done; local/runtime clearance open) | Later, conditional | GIS / Platform |
| RES-027 | Planning Profession Act 36 of 2002 — scope review for paid source brief | LEGAL | FEAT-COMM-002 (PBI-039), FEAT-REP-001 | P1 | RESEARCH_REQUIRED (scope classification unresolved; review before professional/statutory conclusions) | Before such claims or service scope is offered | Legal Counsel |
| `RES-028` | **Cadastral & municipal reuse rights for a compiled paid artifact** (SG/NGI redistribution terms + written CoCT open-data permission) | `DATA` / `LEGAL` | `FEAT-DATA-001`, `FEAT-REP-001`, `PBI-039` | `P1` | `RESEARCH_REQUIRED` (primary licence text not obtained) | Before any charge | Data Lead / Legal Counsel |

> **`RES-011`…`RES-020` opened 2026-10-08 by Task #27** when the three commercial PDF mirrors (`SRC-025`,
> `SRC-026`, `SRC-027`) were reconciled into this tree. **None is a decision.** They exist because the acceptance
> criteria of the imported items depend on business assumptions with zero evidence in-repo, and `AGENTS.md`
> §18.5/§18.6 forbids promoting such an item into engineering work as though the assumption were settled.
> Item-level provenance: `13-TRACEABILITY-MATRIX.md` §3–§6. `RES-005` remains **OPEN** and is not touched by this
> addition; it continues to gate `MS-03 → MS-04 → MS-05` (`10-DELIVERY-WAVES.md` §4 row `MS-03`, `:235`).

---

## 2. Granular Research Spike Specifications

### `RES-001`: Municipal Open Data Commercial Redistribution Rights
- **Question:** Does the City of Cape Town Open Data License permit CapeWise to package municipal cadastre, zoning layers, and GV2025 roll data into paid commercial PDF dossiers and subscription APIs?
- **Why It Matters:** If CoCT terms restrict commercial redistribution, CapeWise could face legal cease-and-desist orders or intellectual property revocation.
- **Affected Features:** `FEAT-COMM-001`, `FEAT-REP-001`, `FEAT-VAL-001`.
- **Hypothesis:** `HYPOTHESIS`: CoCT Open Data is released under standard Open Government Licence terms allowing commercial use provided source attribution is prominently cited and raw databases are not resold verbatim without value addition.
- **Research Methodology:** Review City of Cape Town Open Data Portal Terms of Use; consult South African municipal administrative IP counsel.
- **Success Criteria:** Formal written legal memorandum confirming permissible commercial value-add bundling.

---

### `RES-002`: POPIA Compliance on Deeds Transfers & PII Scrubbing
- **Question:** What specific deeds transfer attributes must be redacted under POPIA Act 4 of 2013 when displaying registered transactions on public and commercial maps?
- **Why It Matters:** Displaying natural person full names, ID numbers, or bond registration details risks severe fines up to R10,000,000 from the Information Regulator.
- **Affected Features:** `FEAT-PROP-002`, `FEAT-VAL-002`, `FEAT-REP-001`.
- **Hypothesis:** Registered transfer date, purchase price in ZAR, erf number, and property type are public record; natural person owner names and identity numbers must be anonymized or aggregated. Corporate entity names (PTY LTD / CC / Trust) may be shown.
- **Research Methodology:** Audit POPIA Section 18 public register exemptions; verify deeds search aggregator standard industry practices (WinDeed / Lightstone).
- **Success Criteria:** Standard operating procedure embedded into `scrubParcelData` filter with automated unit tests.

---

### `RES-003`: Conveyancer & Broker Willingness-to-Pay Price Elasticity
- **Question:** What is the optimal price point for a single Evidence-Sealed Property Due Diligence Dossier (R250 vs R350 vs R500) and a monthly Professional subscription (R490 vs R850 vs R1,250)?
- **Why It Matters:** Pricing too low destroys unit economics and brand prestige; pricing too high deters volume trial among cost-sensitive independent brokers.
- **Affected Features:** `FEAT-COMM-001`, `FEAT-COMM-002`.
- **Hypothesis:** `HYPOTHESIS`: R350 per one-off export matches the exact expense threshold conveyancers bill directly to client disbursements. R850/mo represents an impulse corporate card expense requiring no partner sign-off.
- **Research Methodology:** Conduct structured interviews with 15 Western Cape conveyancing attorneys and 15 commercial property brokers; test pricing landing pages with fake-door click tracking.
- **Success Criteria:** 60%+ positive intent-to-buy signal at R350/export and R850/mo.

---

### `RES-004`: Sectional Title Schemes Data Licensing & Feed Pricing
- **Question:** Which commercial data vendor (LexisNexis WinDeed, Lightstone, or Deeds Office direct) offers the most cost-effective bulk sectional title scheme database linking door numbers and participation quotas (PQ) to parent erf boundaries?
- **Why It Matters:** Sectional title property accounts for over 40% of Cape Town metropolitan sales; without it, CapeWise cannot achieve mass-market residential adoption.
- **Affected Features:** `FEAT-PROP-001`.
- **Hypothesis:** Direct deeds office batch files are technically fragmented; commercial API aggregators charge R15–R35 per title pull, requiring a hybrid cached database model to remain profitable.
- **Research Methodology:** Issue vendor RFIs to LexisNexis, Lightstone, and SearchWorks for bulk API pricing in the Western Cape.
- **Success Criteria:** Signed data license with per-query cost under R8.00 or monthly flat rate under R15,000.

---

### `RES-006`: DMS 2015 3D Topographic Slope & Elevation Adjustment
- **Question:** How does steep terrain along the Atlantic Seaboard (Camps Bay, Clifton, Bantry Bay) affect the statutory base level calculation for DMS 2015 height ceilings (e.g. 10m or 11m to top of roof)?
- **Why It Matters:** In mountainous topography, calculating height from a flat plane creates severely inaccurate massing envelopes that misrepresent view-shed obstructions and maximum bulk.
- **Affected Features:** `FEAT-PLAN-001`.
- **Hypothesis:** DMS 2015 defines base level as existing ground level or mean level of finished ground level; incorporating 2m contours or SRTM digital elevation models (DEM) is required to ground the 3D polygon.
- **Research Methodology:** Consult senior Cape Town town planner; benchmark MapLibre 3D terrain elevation clipping against surveyor-general contour data.
- **Success Criteria:** Algorithmic slope adaptation equation validated against 5 steep-slope test cases in Camps Bay and Tamboerskloof.

---

## 3. Import-Promoted Research Spikes (`RES-011`…`RES-020`) — Specifications

Each spike below is the *smallest* question that unblocks an imported commercial item. Quoted mirror strings are
verbatim and retain the source's own **HYPOTHESIS** label; none is a CapeWise figure.

### `RES-011`: One-Off Report Price-Point Willingness-to-Pay Test
- **Question:** At which price (if any) does a firm or occasional buyer actually purchase a single evidence
  dossier, and does an "enhanced case" output carry distinct value worth a second price point?
- **Why It Matters:** four incompatible figures are live. `04` §3 prints **R350/export**, a value that appears in
  **no mirror** (`grep` for R350/R450/R850/R2,450/R6,500 across mirrors 07–09 run 2026-10-08: the only hits were
  the competitor range "R95–R350 per report" at `09-COMMERCIAL-FEATURE-ROADMAP.md:34` and a per-pull cost line at
  `08-COMMERCIAL-FEATURE-REPORT-2026-10-07.md:676`). The report instead prints "Test R249 per standard dossier"
  (`08:265`) and an "Enhanced case / R499 test" whose **column attribution the mirror itself flags ambiguous**
  (`08:651`). The blueprint prints "R149-R499 basic dossier" (`07:753`) and "R499 residential / R999-R1,499
  commercial **working hypothesis**" (`07:754`). `ASM-002` is still `UNVALIDATED`.
- **Affected Features:** `FEAT-REP-001`, `FEAT-COMM-002`, `FEAT-VAL-001`, `PBI-007`, `PBI-010`.
- **Research Methodology:** willingness-to-pay interviews plus a live one-off purchase with real money, run only
  after `RES-005` (merchant) and `RES-017` (measurement) close. The report's pilot thresholds ("ten paid dossiers",
  "five firms pay") are **its own proposed decision rules, explicitly "not industry benchmarks"** (`08:632`) and
  must not be restated as targets.
- **Success Criteria:** one tested price with measured conversion, or a documented `DEC-` decision not to sell
  one-offs. **Unblocks:** `04` §2/§3 price cells, `SPEC-UPDATE-002`, `CDG-02`, `CFR-P02`/`P14`/`P17`.

### `RES-012`: Subscription Packaging & Tier-Regime Reconciliation
- **Question:** Which single tier regime becomes CapeWise's tested offer, given that the sources themselves
  describe the existing set as "incompatible price points"?
- **Why It Matters:** the report lists R299/mo (C2), R1,190/R3,950 (C1) and R999/R2,999 (S7) side by side and
  instructs "Publish one tested, consistent offer after confirming its costs" (`08:449`, `08:659`); the roadmap
  prints R0/R999/R2,999/R15,000+ (`09:46-51`); the blueprint keeps those as hypotheses against competitor pricing
  of R770/mo and R1,995/mo (`07:752`); `04` §3 prints a fourth regime (R0/R350/R850/R2,450/R6,500+). `CDG-02`'s
  "≥8 paying Pro accounts" (`10-DELIVERY-WAVES.md` §5 `CDG-02`) is undefined until one tier exists.
- **Affected Features:** `FEAT-COMM-001`, `FEAT-COMM-002`, `FEAT-COMM-003`.
- **Research Methodology:** cost-first packaging review — per-delivered-output cost from `RES-011`/`RES-015` and
  `ENAB-017`, then seat/credit boundaries, then a tested price. **Do not adopt the report's "at least 70%
  contribution" guardrail as a planning figure:** it is labelled by the mirror as a proposed target whose scope is
  unresolved, and the same page yields 34.9% under the licensed-data column (`08:677`, `08:743-748`).
- **Success Criteria:** one published offer with costs confirmed, or `DEFERRED` with a `DEC-` record.
  **Unblocks:** `MS-04`/`MS-05` commercial targets, `CFR-P01`–`P05`, `P07`, `P08`, `P10`.

### `RES-013`: Repeat-Demand & Retention Evidence for Episodic Professional Use
- **Question:** Does the work actually recur — do paying firms bring a second client case, and within what window?
- **Why It Matters:** the whole promoted retention set (`PBI-021`…`PBI-024`) and `MS-08`'s "30-day retention ≥80 %"
  rest on unmeasured retention claims. The report lists "Insufficient repeat demand" as a risk **and records that
  it is the only risk row printed with no evidence bracket** (`08:548`, `08:737-739`); gap G-3 states that no
  revenue, customer or usage baseline exists (`10-DELIVERY-WAVES.md` §4.1 gap **G-3**). A retention target with no baseline can
  be neither met nor missed.
- **Affected Features:** `FEAT-COLL-001`, `PBI-014`, `PBI-021`–`PBI-024`, `MS-08`.
- **Research Methodology:** cohort observation after `MS-05` ships real money — second-case rate within 30 days,
  seat growth, cancellation and refund reasons, each reported with sample size, per the report's own discipline
  "Report active paid accounts, collected revenue and delivered work separately" (`08:602`).
- **Success Criteria:** an observed repeat rate, or evidence that one-off sales are the correct model.
  **Unblocks:** `MS-08` acceptance, `CDG-02`, `CDG-03`, and whether the retention PBIs earn a wave at all.

### `RES-014`: Professional-Review Handoff — Legality, Panel & Fee Disclosure
- **Question:** May CapeWise route a generated pack to a vetted professional for a disclosed referral or
  coordination fee in South Africa, and under what professional-conduct constraints?
- **Why It Matters:** the item presumes a fee model whose legality the source itself leaves open ("where
  permitted"; "review of professional/consumer obligations", `08:401`), and the mirror records the fee row as
  HYPOTHESIS with **no amount printed** (`08:671`). Its evidence base is the weakest in the report: the source
  line carries an unterminated citation bracket and an unverifiable `PP-8` locator (`08:403-404`, `08:733-735`).
  POPIA s.69 marketing constraints also bear on it (`08:906`).
- **Affected Features:** `FEAT-REP-001`, `FEAT-VAL-001`, `OQ-002`.
- **Research Methodology:** legal opinion on referral/coordination fees for valuation and planning advice; check
  whether any professional-body rule bars referral commission; manual concierge test with two verified partners
  only after the opinion exists.
- **Success Criteria:** written clearance plus two verified partners. **Unblocks:** whether a `CF-16` equivalent
  may enter the backlog at all — it is deliberately **not promoted to a `PBI-`** for this reason.

### `RES-015`: Residual-Value & Feasibility Cost-Input Sources
- **Question:** Where do construction cost, rent, interest and contingency assumptions come from, and who reviews
  them, before any scenario output is sold?
- **Why It Matters:** `FEAT-PLAN-001` models physical bulk, not economics. Both mirrors warn against exactly the
  failure mode that selling would create: "Municipal valuation is not residual land value. Avoid a single
  confident investment score or hidden default rent, construction cost or interest rate." (`08:352`) and "No single
  guaranteed yield or value." (`08:547`), against the report's top-ranked risk "False statutory certainty"
  (`08:543`).
- **Affected Features:** `FEAT-PLAN-001`, `FEAT-SPAT-001`, `MS-11`.
- **Research Methodology:** named cost sources with effective dates; independent spreadsheet reconciliation on a
  test set; quantity-surveyor/planner review; a user-input-only mode until reviewed.
- **Success Criteria:** reconciliation within a stated tolerance plus a named reviewer. **Unblocks:** any
  residual-value or development-yield claim, and `CFR-P18`.

### `RES-016`: Pending-Conveyancing / Rates-Clearance Data Availability, Consent & Lag
- **Question:** Can CapeWise lawfully obtain rates-clearance and pending-transfer signals at useful latency, from
  whom, and at what cost?
- **Why It Matters:** the two Tier 4 sources independently reject the Tier 5 roadmap's `Old REV-05` as a build
  item: "Defer as a data-partner experiment. **No verified rates-clearance or broker feed was supplied**; access,
  consent, timeliness and redistribution must be resolved before delivery promises." (`08:149`), and "Competitors
  already market pending/Deeds tracking; data sourcing may be difficult" (`07:555`, `07:686`). Meanwhile mirror 09
  prints it as a "R999/mo premium broker add-on" with no dependency stated (`09:78`). The mirrors disagree; the
  two Tier 4 sources outweigh the Tier 5 one on feasibility, and the item is **held deferred, with no `PBI-`**.
- **Affected Features:** `FEAT-PROP-002`, `FEAT-COLL-001`; `DATA-004`.
- **Research Methodology:** vendor RFI (overlaps `RES-004`), POPIA lawful-basis review, latency and coverage
  measurement, redistribution terms.
- **Success Criteria:** a signed data agreement with measured latency and consent basis.

### `RES-017`: Commercial Funnel Event Taxonomy & Baseline Instrumentation
- **Question:** Which events define activation, preview, purchase, repeat use and churn — and what is today's
  baseline for each?
- **Why It Matters:** gap G-1 states that no product-analytics funnel exists and "Every conversion/retention figure
  in §4 is unmeasurable today; the targets cannot be met *or missed*" (`10-DELIVERY-WAVES.md` §4.1 gap **G-1**). GA4 is
  consent-gated and denied by default (`AGENTS.md` §6). Until this closes, no `MS-` commercial target, `CDG-02`
  threshold or mirror-sourced conversion percentage can be reported at all.
- **Affected Features:** every monetizing item; `ENAB-018`, `MS-04`, `MS-06`, `CDG-03`.
- **Research Methodology:** write the taxonomy before instrumenting; separate essential order records from
  consent-dependent marketing analytics, as the report itself requires (`08:440`); publish definitions with named
  owners. Mirror 07's 11-area metric table (`07:571-583`) is a usable **draft input only** — the mirror flags that
  it "prints no target value, threshold, baseline or measurement owner" for any metric (`07:591`) — so it cannot be
  adopted as the taxonomy.
- **Success Criteria:** an event spec with owners and a first measured baseline. **Unblocks:** `MS-04`/`MS-06`
  acceptance, `CDG-03`, `RES-011`, `RES-013`.

### `RES-018`: Planning-Amendment / Change-Monitor Source Feasibility
- **Question:** Is there a machine-consumable, attributable source of CoCT scheme amendments and zoning changes
  that supports a recurring "what changed" product?
- **Why It Matters:** `MOAT-01` is the only mirror-07 ID that exists **exclusively inside its own prioritisation
  matrix** — no specification section, no dependencies, no buyer, and it is absent from the document's own master
  catalogue (`07:457-475`, `07:664`). As printed it is not buildable. It overlaps but is not identical to `RES-010`
  (MPT decisions) or the alerts family.
- **Affected Features:** `FEAT-PLAN-001`, `FEAT-PROP-002`; `DATA-003`.
- **Research Methodology:** enumerate candidate feeds (CoCT planning-notice pages, Provincial Gazette, ArcGIS
  service versioning); test whether change deltas are actually exposed; check `DATA-003` licence conditions.
- **Success Criteria:** a feed that yields dated deltas with attribution, or a documented rejection. **Unblocks:**
  whether a moat-class monitoring product exists, and how it differs from `GROW-05`.

### `RES-019`: CRM / Office Connector Demand Evidence (single connector, not a catalogue)
- **Question:** Which one connector do paying firms actually request?
- **Why It Matters:** the source's own release gate is "**Three paying firms request the same connector**"
  (`08:383`) and it warns against "launching many integrations and their maintenance burden"; it further notes
  that bidirectional sync is only *mentioned* in an older Notion QA page the report itself marks unverified and "is
  not proven" (`08:382`, `08:897`). Promoting a connector now would build on an unverified prior claim.
- **Affected Features:** `FEAT-COLL-001`, `FEAT-DEV-001`.
- **Research Methodology:** ask during the `RES-011`/`RES-013` interviews; count named paying requests; select one.
- **Success Criteria:** three named paying requests for the same target system.

### `RES-020`: Enterprise Procurement Evidence Pack
- **Question:** What security, retention, backup/restore and support evidence can CapeWise actually produce today,
  and at what measured service capacity?
- **Why It Matters:** `04` §3 and `10` §2 assert an Enterprise/SLA motion while `15-NEXT-WORK-QUEUE.md` §5 already
  defers SSO/SOC2 for want of any accounts, and the report warns "enterprise pricing alone does not create
  readiness" and "Do not advertise certification, live database RLS or availability promises without proof"
  (`08:412-413`). Its solo-capacity risk (`08:552`) is an operator-capacity assumption this repository cannot
  verify.
- **Affected Features:** `FEAT-ENT-001`, `ENAB-014`, `PBI-018`.
- **Research Methodology:** run a restore drill; produce the audit-access test matrix; document the support and
  incident process with measured response windows; trigger SSO only from a named prospect requirement.
- **Success Criteria:** a completed evidence pack accepted by one pilot buyer. **Unblocks:** `WAVE-5` entry,
  `ENT-05`, `CF-17`.

### `RES-021`: Municipal Planning Tribunal (MPT) Decisions Open Data & Legal Precedent Extraction
- **Question:** Can past City of Cape Town Municipal Planning Tribunal (MPT) decision PDFs be reliably ingested, parsed, and geolocated to establish statistical precedent likelihood for Section 42 departures?
- **Why It Matters:** Founder briefs (`SRC-031`, `SRC-035`) propose an AI precedent model predicting departure approvals. If MPT decisions are scanned PDFs without structured geospatial tags or inconsistent case reporting, training or rules extraction will require high manual curation costs (`CONFLICT-015`).
- **Affected Features:** [`FEAT-PERM-002`](../features/permitwise/FEAT-PERM-002-departure-risk-engine.md), `PBI-028`.
- **Research Methodology:** Audit City of Cape Town council portal for MPT agendas/minutes (2020–2025); test OCR and regex parsing of 50 case reports for erf numbers, departure types (height/setbacks), and outcome (approved/refused/amended).
- **Success Criteria:** Verified pipeline extracting structured departure outcomes with >90% precision across a 50-case benchmark, or a formal recommendation to use deterministic DMS by-law scoring until open data improves.
- **Ratified Resolution (2026-10-14, Gate 3 Grilling):** Adopt a **Batch Offline Ingestion Pipeline**. A standalone worker script (`scripts/data/ingest-mpt-decisions.ts`) downloads and processes council PDF meeting packets into a structured PostgreSQL `mpt_case_precedents` table (`erf_number`, `case_id`, `departure_type`, `verdict`, `meeting_date`), enabling sub-millisecond query responses during departure delta calculations without runtime scraping lag.

### `RES-022`: Statutory Land Use Departure Liability & Legal Disclaimer Framework
- **Question:** What statutory disclaimers, terms of use, and professional liability safeguards are required under South African law when presenting automated permitted use and departure likelihood intelligence to property buyers and developers?
- **Why It Matters:** Town planning decisions are statutory administrative actions governed by the City of Cape Town Municipal Planning By-Law (MPBL 2015) and Promotion of Administrative Justice Act (PAJA). Providing inaccurate departure probabilities could lead to developer lawsuits if an acquisition fails approval.
- **Affected Features:** [`FEAT-PERM-001`](../features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md), [`FEAT-PERM-002`](../features/permitwise/FEAT-PERM-002-departure-risk-engine.md), [`FEAT-PERM-004`](../features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md).
- **Research Methodology:** Town planning legal counsel review of platform disclaimers; audit standard SACPLAN (South African Council for Planners) consulting disclaimers; formulate mandatory prominent advisory statements.
- **Success Criteria:** Approved legal disclaimer text embedded in UI modals and PDF dossier headers stating: "CapeWise Feasibility Dossiers provide indicative statutory intelligence based on the CoCT Development Management Scheme (DMS 2015) and do not constitute formal municipal zoning certificates or town planning consulting advice."
- **Ratified Resolution (2026-10-14, Gate 3 Grilling):** 
  1. *Enforcement:* Adopt a **Hybrid Enforcement Model**: persistent advisory badges across all interactive screens, plus a mandatory click-wrap legal acknowledgment recorded in `/tenants/{tenantId}/auditLogs` prior to unlocking or exporting any paid Feasibility Dossier.
  2. *Title Deed Conditions:* Adopt a **Two-Tier Deeds Architecture**: free interactive screeners rely on municipal cadastre with an explicit disclaimer; paid Feasibility Dossiers trigger an asynchronous paid Deeds-Web query, passing the API cost to the transaction and running OCR extraction on the retrieved title deed.

### `RES-023`: Willingness-to-Pay for Automated Permitting Feasibility Dossiers
- **Question:** What is the actual price elasticity and conversion rate for self-service R450 Permitted Use Screeners vs R1,250 Comprehensive Feasibility Dossiers among property buyers and commercial developers?
- **Why It Matters:** Seed documents hypothesize R450–R1,250 pricing, but actual willingness to pay in the Western Cape commercial market requires empirical validation against incumbent alternatives (e.g. R3,500 manual town planner letter).
- **Affected Features:** [`FEAT-PERM-001`](../features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md), [`FEAT-PERM-004`](../features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md), `FEAT-COMM-002`.
- **Research Methodology:** 15 customer discovery interviews with property developers (Cape Town CBD, Claremont, Century City, Paarl/Stellenbosch) and conveyancing attorneys presenting sample dossiers with alternative price points (R350, R650, R1,250).
- **Success Criteria:** Minimum 10 of 15 confirmed intent-to-purchase signals with clear price tolerance range established.
- **Ratified Resolution (2026-10-14, Gate 3 Grilling):** Adopt a **PermitWise Specialized Add-On Tier (+R950/mo)** granting unlimited statutory screeners and volume PDF dossier discounts for town planning and architectural practices, alongside pay-per-report checkout for episodic property buyers.

### `RES-024`: Historical Cadastral Lineage & Deed Consolidation Records Access
- **Question:** How accessible and structured are Surveyor-General consolidation diagrams, parent-erf lineage records, and unregistered draft subdivision boundaries in the Western Cape?
- **Why It Matters:** Multi-parcel assembly (`FEAT-PERM-003`) requires understanding whether adjacent erven were historically subdivided or have restrictive title deed conditions preventing consolidation.
- **Affected Features:** [`FEAT-PERM-003`](../features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md), `ENAB-020`, `PBI-030`.
- **Research Methodology:** Evaluate Chief Surveyor-General (CSG) spatial data feeds, Aktex/Deeds-Web APIs, and examine the frequency of restrictive conditions in standard Title Deeds.
- **Success Criteria:** Documented feasibility matrix for automated cadastral lineage DAG and identification of manual title deed verification boundaries.
- **Ratified Resolution (2026-10-14, Gate 3 Grilling):** Adopt a **Geometric & Zoning Contiguity First** approach: evaluate physical contiguity via PostGIS `ST_Touches` (with 0.1m snap tolerance in EPSG:32734), zoning scheme compatibility, and combined bulk yield uplift; flag formal CSG consolidation diagram filing as a downstream statutory step.

> **Note on a pre-existing dangling citation found while writing this section:** `RES-010` above points at
> `FEAT-PLAN-003`, which has no definition in `03-FEATURE-PORTFOLIO.md` (Domain 4 defines only `FEAT-PLAN-001`
> `03` §5 and `FEAT-PLAN-002` `03` §5). `FEAT-RES-001`, cited by `RES-009` and by `PBI-020`, is likewise
> undefined there. Recorded as `CONFLICT-010` item 7; **not fixed in this pass**, because retro-fitting a `FEAT-`
> row to repair a citation would invent a product commitment no source asks for.


## Portfolio reconciliation — 2026-10-15

The actual six-round interview (QDR-026–049) and exact Markdown authorization (QDR-050) govern this amendment. [FEAT-COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) owns the R200 **total payable** standard agent planning/source brief; [conditional plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) is preparation-only. No current rates estimate, statutory clearance, certified valuation, mandatory MCP/AI, automatic subscription or public cryptographic promise. P0 trust/security retains precedence. [Document 15](15-NEXT-WORK-QUEUE.md) remains dispatch authority; documentation approval does not grant implementation or charging authority.

### RES-026 — Open GIS MCP and service suitability

**Owner:** GIS/platform research; **Status:** RESEARCH_REQUIRED (primary-source survey completed, runtime/local/data clearance open); **Priority:** P2 research only, no score assigned; **parent:** future developer/data/report QA. [Research report](../research/RES-026-open-free-geo-mcp-evaluation.md) records 16 exact candidate repositories, source/runtime/license declarations, data and hosted-service distinctions, unresolved conflicts and local coverage UNKNOWN.

Outcome: no pilot MCP dependency; optional research shortlist local gdal-mcp/gis-mcp QA and one PlaceRoot context experiment, only after separate scope authorization. Reject Open-Meteo free-hosted API for paid reports; defer MapSmith deployment/AGPL, STAC/Planetary license conflicts, public routing/demo reliance and DB/desktop bridges until justified.

Promotion requires pinned license/package identity, exact data/service permission, measured Cape Town quality, least-privilege tools, bounded resources and useful advantage over current tools. No source integration or installation performed.

### RES-027 — Planning Profession Act 36 of 2002 scope for a paid source brief

**Owner:** Legal Counsel; **Status:** RESEARCH_REQUIRED — scope review required before offering professional or statutory conclusions; **Priority:** P1; **parent:** PBI-039 wording and service boundary.

Primary-source review on 2026-10-16 establishes the statutory question, not its application to CapeWise. The Planning Profession Act 36 of 2002 makes registration restrictions depend on reserved work (sections 13(2), 16); payment is not the decisive distinction where work is reserved. We have not established that a named-source municipal/cadastral factual compilation falls within an operative reserved category. Do not treat a draft identification schedule as enacted law, or treat the March 2026 Maleta judgment as general permission. The six labels sometimes listed in earlier product drafts are not statutory registration categories; the Act lists candidate, technical and professional planner categories.

The operative reserved-work list, any later gazetting, relevant municipal rules and application to the exact proposed service require verification. Merely selling a report to a registered planner does not establish that the planner directed/supervised the work or accepted responsibility under the Act. Professional advice, statutory submissions, surveying/certification, and any planner-responsibility arrangement require separate scope assessment.

**Resolution criteria:** (a) identify the current operative reserved-work instrument and section/date; (b) obtain suitable written scope review for the exact deliverable and proposed claims before presenting a planning/professional conclusion; (c) keep the offer framed as named-source compilation unless that review supports broader wording; (d) do not imply CapeWise or its founder holds a protected designation or provides statutory clearance. This record is not a legal opinion and does not establish either a blanket prohibition or legal permission for the proposed service.

**What would change the assessment:** an operative reserved-work category that covers a task actually performed by the paid brief would require redesign, a qualified responsible professional, or removal of that task. No such classification is established here.

### RES-028 — Cadastral and municipal reuse rights for a compiled paid artifact

**Owner:** Data Lead with Legal Counsel; **Status:** `RESEARCH_REQUIRED`; **Priority:** `P1`; **parent:** `DATA-001`/`FEAT-DATA-001`, `PBI-039` per-field reuse evidence.

`PBI-039` step B already requires publisher, exact URL/layer/record, retrieval **and** publication/effective dates, and applicable reuse rights per claim. Two gaps prevent that step from ever closing on its own terms:

1. **Cadastral redistribution rights are unverified.** SG cadastral layers are publicly discoverable (Western Cape geoportal, "Surveyor General (SG) Planning Cadastre All Layers", item `134bd00a470b421daa2932095e0f60e8`, seen 2023-06-28), but the licence deed attached to Chief Director: National Geo-spatial Information / Office of the Surveyor General data — commercial use, redistribution, attribution wording, any fee or registration — was **not obtained**. A report boundary drawn from those layers is exactly the redistribution case, so this is not academic.
2. **City open-data policy supports business reuse, but does not clear every source or map asset.** The Council-approved [Open Data Policy 27781](https://www.capetown.gov.za/media/vg2plaql/open_data_policy.pdf) defines open data for use, sharing and building upon by anyone for any purpose and anticipates business-created products/services (version 3, approved 2020-12-03; sections 2.1.3, 7.2, 7.6). The City portal page confirms portal data is approved under that policy and encourages entrepreneurs. Current [portal terms](https://www.capetown.gov.za/general/city-of-cape-town-open-data-terms-of-use/) supply data without remuneration and disclaim accuracy; they do not expressly state a universal resale ban or require a specific agreement for every derivative report. This policy does not independently clear a particular item/service, third-party component, API use, bulk redistribution, or City viewer-map reproduction. The [City zoning viewer page](https://www.capetown.gov.za/work-and-business/planning-portal/regulations-and-legislations/online-zoning-viewer/) expressly requires written permission to reproduce/transmit its data map and directs cadastral/zoning verification to the relevant authorities.

**Resolution criteria:** (a) obtain and cite the operative NGI/OSG terms for any national cadastral product, including attribution and redistribution scope; (b) identify the exact City portal item/service and applicable item terms; (c) record in Document 08 a per-field/source disposition (PERMITTED / PERMITTED_WITH_ATTRIBUTION / WRITTEN_PERMISSION_REQUIRED / PROHIBITED), separately identifying viewer-map reproduction, third-party basemaps and service/API use; (d) until the exact source chain is documented, label geometry and zoning **indicative, source-named, dated** and do not present them as cadastral or statutory determinations. The City policy supports business use of released open data, but it is not blanket clearance for an assembled report or composite map. Authoritative retrieval does not by itself establish permission to reproduce or redistribute the result.

### Interview-adjusted research boundaries

- RES-011/003: chosen R200 total is the experiment, not proven willingness to pay. Real paid delivered order + feedback/costs is first evidence; one order is not repeat demand.
- RES-013/017: measure repeat-use and actual activity/costs before expansion; do not invent retention percentages or conversion evidence.
- RES-014/022: founder compilation checks do not replace professional interpretation or counsel review. Disclaimers/click-wrap do not eliminate liability or prove legal clearance.
- RES-021–024: retained “Ratified Resolution” text records earlier architectural intent only. It does not prove research success, vendor/API/data rights, reviewed legal wording, customer demand or price validation. These evidence gates remain open; accepted ADR/policy changes are propose-only in Document 14.
- RES-025: authoritative dated DMS schedule and divergent code-table resolution remain open. No score or zoning defaults are ratified here.
