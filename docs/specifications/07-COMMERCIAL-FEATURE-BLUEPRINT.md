<!--
FILE: docs/specifications/07-COMMERCIAL-FEATURE-BLUEPRINT.md
PURPOSE: Verbatim-imported mirror of the Capewise Commercial Feature Blueprint 2026 PDF — the
  citable source for commercial-strategy claims (COM-/REV-/GROW-/RET-/ENT-/RISK-/MOAT- items,
  packaging hypotheses, the 100-point prioritisation matrix, Phase 0–4 sequencing, deferrals and
  the reconciliation against the prior Commercial Feature Roadmap).
LAST-VERIFIED: 2026-10-08
CHANGE NOTES:
  - Initial import from /home/mr/Downloads/Capewise_Commercial_Feature_Blueprint_2026.pdf
    (20 pages, 46,533 extracted characters, CreationDate D:20261007120509Z per PDF metadata).
  - Method: pypdf text extraction of a LibreOffice-generated PDF (producer "LibreOffice 25.2.3.2
    (X86_64)"). Line-wrapped text was rejoined; table cells were reconstructed from reading
    order only. No PDF was re-opened during import.
  - No reconciliation with the repository, the specification spine (01–06), docs/planning/, or
    the sibling 09-COMMERCIAL-FEATURE-ROADMAP.md mirror was performed here. Source-asserted
    statuses ("CURRENT", "PARTIAL", "MISSING") are recorded as PDF claims only.
-->

# 07 — Commercial Feature Blueprint (PDF Mirror)

## 1. Provenance and authority

| Field | Value |
|---|---|
| Source document | `/home/mr/Downloads/Capewise_Commercial_Feature_Blueprint_2026.pdf` |
| Source title (printed, p.1) | "CAPEWISE" / "Commercial Feature Blueprint" / "Missing & recommended app features to acquire customers, convert demand, and grow recurring revenue" |
| Source title (PDF metadata) | "Capewise Commercial Feature Blueprint 2026" |
| Cover date line (printed) | "Strategy report \| 7 October 2026"; "Cape Town & Western Cape Urban Property Intelligence" |
| Page furniture | Running header "CAPWISE \| <n>" on all 20 pages. No confidentiality marking detected in the extracted text. |
| PDF metadata | 20 pages; Producer "LibreOffice 25.2.3.2 (X86_64)"; CreationDate `D:20261007120509Z`; 46,533 extracted characters |
| Import date | 2026-10-08 |
| Authority | **COMMERCIAL STRATEGY / BLUEPRINT.** Medium authority for *prioritisation* (it is the citable record of what the commercial strategy proposes, in what order, and at what hypothesised price). **ZERO authority for implementation state.** No feature described here may be labelled CURRENT without repository evidence; the PDF's own status column is reproduced under "PDF-claimed status" and is never adopted. Presence in this blueprint implies **no commitment** — financial, temporal, pricing, or contractual. Feature status is decided by code and by `docs/planning/` gates, not by this file. |
| Self-declared scope | The source labels itself "a commercial product strategy, not a legal or valuation opinion" (p.1) and describes its prices as "pricing hypotheses, not facts" (p.11). |

## 2. Mirrored content (stable IDs `CFB-###`)

Text in "Stated (verbatim)" blocks is quoted from the PDF; prices, dates, status tokens and metric
strings are reproduced exactly as printed, including the internal inconsistencies catalogued in §6.
Ordering follows the PDF's own page and section order; each entry title is the PDF's printed title.
Where the PDF prints its own identifier (`COM-##`, `REV-##`, `GROW-##`, `RET-##`, `ENT-##`,
`RISK-##`, `MOAT-##`) it is carried alongside the `CFB-###` ID. **The PDF's `REV-##` namespace is
NOT the same as the `REV-##` namespace in `09-COMMERCIAL-FEATURE-ROADMAP.md`** — see §6 item 13.
Table cells whose column membership could not be determined from reading order are marked
"column attribution ambiguous" rather than guessed.

### 2.1 Front matter and executive decision (pages 1–3)

#### CFB-001 — Cover identity (p.1, unnumbered)

> Stated (verbatim): "CAPEWISE" / "Commercial Feature Blueprint" / "Missing & recommended app features to acquire customers, convert demand, and grow recurring revenue" / "Strategy report | 7 October 2026" / "Cape Town & Western Cape Urban Property Intelligence"

#### CFB-002 — Basis of preparation (p.1, unnumbered)

> Stated (verbatim): "Prepared from the 7 Oct 2026 Capewise specification spine, the prior Commercial Feature Roadmap, historical project dossiers, and fresh public-market validation. This is a commercial product strategy, not a legal or valuation opinion."

#### CFB-003 — Commercial thesis (p.1, heading "Commercial thesis")

> Stated (verbatim): "CapeWise should stop competing as “another property report” and sell a defensible decision workflow: parcel + municipal valuation + rates + zoning rights + comparables + spatial constraints + evidence provenance. The shortest path to revenue is to productise the capability already present, add billing/entitlements, then sell high-intent reports and professional subscriptions before expanding into heavyweight frontier features."

#### CFB-004 — Contents list as printed (p.2, heading "Contents")

Printed verbatim, in order, exactly as extracted (the list does **not** match the body's own
section numbering — see §6 item 1):

> Stated (verbatim): "1. Executive decision · 2. Evidence base and current commercial reality · 3. External market reality check · 4. Missing commercial infrastructure · 5. Recommended revenue features · 6. Customer acquisition and growth loops · 7. Professional, developer and enterprise packaging · 8. Prioritisation matrix · 9. Phased commercial roadmap · 10. Dependencies, risks and commercial guardrails · 11. What to defer · 12. Measurement framework · Appendix A. Feature catalogue · Appendix B. Sources and research notes"

#### CFB-005 — Executive decision (p.2, heading "Executive decision")

> Stated (verbatim): "Capewise already has enough capability to sell a focused professional product. The bigger near-term gap is commercialisation: the current PRD explicitly records billing, subscription lifecycle, and payment processing as absent, while product analytics are only lightly defined. [P1]"
>
> "The recommended sequence is therefore: make the existing product trustworthy, install the revenue rails, turn the existing analysis into paid outputs, then deepen the high-value planning workflows that competitors do not publicly centre."

#### CFB-006 — Decision sequence (p.2, heading "Decision sequence")

> Stated (verbatim): "1) Close trust blockers.  2) Add billing and entitlements.  3) Sell a sealed report.  4) Convert report buyers into Professional subscriptions.  5) Add zoning/development features for higher-ARPU tiers.  6) Commercialise API/MCP only after metering and governance."

#### CFB-007 — "Top commercial feature priorities" table (p.3, unnumbered heading)

Columns as printed: `# | Feature | Status | Primary buyer | Revenue logic | Priority`. This table
prints **no ID column**; the mapping to `COM-##` / `REV-##` / `GROW-##` IDs elsewhere in the PDF is
by title only and is stated as an INFERENCE in the last column, never as source fact.

| # | Feature (as printed) | PDF-claimed status (verbatim) | Primary buyer (verbatim) | Revenue logic (verbatim) | Priority (as printed) | Nearest source ID (INFERENCE — not printed here) |
|---|---|---|---|---|---|---|
| 1 | Commercial billing + entitlements | NEW / GATE | All paid customers | Unlocks every recurring and transactional revenue stream | P0 | row bundles COM-01 **and** COM-02; which ID the "P0" belongs to individually is column attribution ambiguous |
| 2 | Evidence-sealed Due Diligence Dossier | PARTIAL -> PRODUCTISE | Agents, valuers, conveyancers, investors | One-off purchase + Pro allowance; converts existing analysis into a sellable artifact | P1 | REV-01 |
| 3 | Zoning Rights & Development Capacity Report | PARTIAL -> DEEPEN | Developers, architects, planners | Developer subscription anchor; strongest differentiation from generic property reports | P1 | REV-02 |
| 4 | Valuation Dispute / Revaluation Evidence Pack | PARTIAL -> REFRAME | Owners, landlords, valuers | High-intent transactional purchase; recurring opportunity around valuation cycles | P1 | REV-03 |
| 5 | Watchlists + change alerts + portfolio monitor | CURRENT/PARTIAL -> MONETISE | Agents, asset managers, owners | Retention engine that creates recurring reasons to return | P1 | GROW-05; "portfolio monitor" matches no printed ID — column attribution ambiguous (Appendix A gives GROW-06 "Portfolio digest" **P2**, so the P1 label here cannot be attributed to it) |
| 6 | Public parcel teaser + SEO calculators | NEW | Buyers, owners, developers | Acquisition funnel into one-off reports and subscriptions | P1 | GROW-01, GROW-02 (matrix row "GROW-01/02"); "SEO calculators" matches no printed ID — Appendix A calls GROW-08 "Use-case SEO pages", not calculators |
| 7 | Comparable Sales / CMA Workbench + branded pack | CURRENT -> PRODUCTISE | Agents, valuers, brokers | Pro subscription; necessary workflow even if not a moat | P1 | REV-04 |
| 8 | Sectional title unit resolution | PLANNED | Agents, investors, valuers | Removes search dead-ends; expands useful inventory coverage | P1 | REV-05 |
| 9 | 3D zoning massing + yield economics | PARTIAL/PLANNED | Developers, architects, acquisition teams | High-ARPU Developer tier anchor | P2 | REV-06 |
| 10 | Enterprise API + MCP with metering | CURRENT surface -> COMMERCIALISE | REITs, banks, proptechs, analyst teams | Usage-based or contracted enterprise revenue | P2 | bundles ENT-02 **and** ENT-03; §7 prints ENT-02 as "NEW commercial layer on existing APIs" and ENT-03 as "CURRENT surface -> HARDEN", so this row's single status string maps ambiguously |

Items `REV-07`, `REV-08`, `REV-09`, `REV-10`, `RET-01`–`RET-06`, `ENT-01`, `ENT-04`–`ENT-06` and
`MOAT-01` do not appear in this table. No `P3` value appears in it.

#### CFB-008 — "First money, not first spectacle" (p.3, callout)

> Stated (verbatim): "Do not lead with the 3D city, live aircraft feeds, or a generic AI chat. Lead with a paid decision artifact and the professional workflow behind it. The 3D and agent surfaces become more valuable after customers can pay, limits can be enforced, and every statutory-looking number is trustworthy."

### 2.2 Section 1 — Evidence base and current commercial reality (page 4)

#### CFB-009 — "1. Evidence base and current commercial reality" preamble

> Stated (verbatim): "This report uses the current specification spine as the strongest project evidence because those documents were re-verified against the repository on 7 October 2026. Historical September dossiers are used as context, not as proof of current runtime behaviour. [P1-P6, P8]"

#### CFB-010 – CFB-018 — "1.1 Current product baseline" (p.4)

Columns as printed: `Area | What exists | Status | Commercial implication`. Every status below is a
**PDF claim**; none is repo-verified by this file.

| CFB ID | Area (as printed) | What exists (verbatim) | PDF-claimed status | Commercial implication (verbatim) |
|---|---|---|---|---|
| CFB-010 | Product | "Map-centric, multi-tenant property and urban-planning intelligence workspace" | CURRENT | "The core loop is address/erf -> parcel -> valuation/rates/zoning/spatial analysis. [P1]" |
| CFB-011 | Breadth | "45 mounted screens; 99 API endpoints; 57 registered capabilities" | CURRENT | "Feature breadth is already high; assurance is thinner than surface area. [P1,P6]" |
| CFB-012 | Property intelligence | "Parcel inspection, valuation/rates, comparable sales, zoning controls, buffer analysis" | CURRENT/PARTIAL | "Enough ingredients exist for professional paid reports. [P1,P8]" |
| CFB-013 | Work management | "Projects, tasks, drawings, annotations, bookmarks, watchlists, saved maps, deals surface" | CURRENT/PARTIAL | "Can become retention/collaboration value rather than new greenfield work. [P8]" |
| CFB-014 | Reporting | "Property PDF/report code surface plus dossier generation/verification concepts" | PARTIAL | "Commercially promising, but output honesty and hash sealing are not finished. [P1,P6,P8]" |
| CFB-015 | AI / agent | "Gemini agent, evidence tiers, tools, MCP surface" | CURRENT/PARTIAL | "Needs identity, tenant scope, cost governance and metering before sale. [P6]" |
| CFB-016 | 3D / planning | "Massing engine, /app/map3d, planning and rezoning surfaces" | PARTIAL | "Potentially differentiated, but roadmap is ahead of proven production quality. [P1,P8]" |
| CFB-017 | Billing | "No billing, subscriptions or payment lifecycle found" | MISSING | "This is the largest direct commercial gap. [P1]" |
| CFB-018 | Product analytics | "GA4 consent path exists; adoption/conversion KPIs largely absent" | PARTIAL | "A revenue business cannot improve conversion it does not measure. [P1]" |

Note on CFB-011: the three counts (45 / 99 / 57) are attributed by the PDF to [P1,P6]. They are
mirrored as claims; this file performs no reconciliation against the repository.

#### CFB-019 — "1.2 Commercial blockers that come before new paid features" (p.4)

> Stated (verbatim): "The implementation plan identifies defects that are not “engineering polish”; they are commercial blockers. Selling evidence-led property intelligence while allowing self-granted roles, unauthenticated cost-bearing APIs, synthetic statutory defaults, or incorrect reprojection would create avoidable trust and liability exposure. [P6]"

1. **Authorization:** "classify and protect every mutating, tenant-scoped and cost-bearing endpoint before introducing paid plans."
2. **Truthfulness:** "remove fabricated zoning/area/valuation fallbacks; absence must display as unavailable, not as statutory fact."
3. **CRS correctness:** "resolve the mirrored-longitude defect before selling spatial due-diligence conclusions."
4. **Export integrity:** "finish provenance labels and dossier sealing before charging for “defensible” reports."
5. **Accessibility/security gates:** "professional buyers expect basic enterprise hygiene, and the current plan records gaps in both."

#### CFB-020 — "Revenue gate" callout (p.4)

> Stated (verbatim): "Do not launch checkout first and “fix trust later.” Commercialisation should happen in parallel with the existing P0/P1 assurance work. A billing system connected to untrustworthy outputs only makes the risk easier to purchase."

### 2.3 Section 2 — External market reality check (page 5)

#### CFB-021 — "2. External market reality check" preamble

> Stated (verbatim): "Fresh research changes several assumptions in the earlier commercial roadmap. The older roadmap is useful as a hypothesis, but its competitor and timing claims should not be reused verbatim in October 2026."

#### CFB-022 — "2.1 Municipal valuation opportunity: keep the workflow, change the wedge"

> Stated (verbatim): "The City of Cape Town states that the GV2025 objection period closed on 30 April 2026. It also states that owners who missed that period may request revaluation in a Supplementary Valuation, while objection windows continue for supplementary rolls. The City specifically recommends market-related evidence and comparable sales for motivated objections. [E1,E2]"
>
> "Therefore the old “GV2025 objection viral wedge” should become an evergreen Valuation Dispute & Revaluation Evidence product: monitor valuation cycles, calculate rates impact, assemble comparable evidence, maintain a property evidence history, and alert users when an eligible objection/revaluation window opens."

#### CFB-023 — "2.2 Zoning: strong opportunity, but terminology and authority matter"

> Stated (verbatim): "The City confirms that all properties are subject to the Development Management Scheme and that zoning controls include primary and consent uses. The City also notes that SR1/SR2 were renamed R1/R2 under the 2025 amendment and warns that official zoning should be verified by an Official Zoning Extract. [E3,E4]"
>
> "Commercial implication: CapeWise can sell faster analysis, scenario modelling and decision support, but it should not market itself as issuing the official zoning extract. The product should use current zoning names and keep an amendment/version ledger."

#### CFB-024 — "2.3 Competitive correction: generic reports and map search are already crowded"

> Stated (verbatim): "Lightstone publicly offers subscription bundles, once-off reports, map/text search, aerial imagery, comparable-sales selection, PDF/Excel exports, valuation reports and spatial products. Its current signup page lists a Residential Toolkit at R770/month and a Super User package at R1,995/month before VAT, plus additional per-report charges. [E5,E6]"
>
> "WinDeed also markets property reports with deeds descriptions, ownership, comparable sales, pending registration, municipal valuation and maps. [E8]"
>
> "That means CapeWise should not position “map + property report + comps” as the moat. Those are table stakes. The sharper differentiation is Cape Town planning intelligence: zoning capacity, development constraints, municipal rates, spatial overlays, workflow provenance, collaborative due diligence and programmable access in one decision unit."

Price statements in this block are mirrored separately as **CFB-P01**.

#### CFB-025 — Competitive capability table (p.5, within §2.3)

Columns as printed: `Capability | Market shape | Evidence | CapeWise response`.

| Capability (as printed) | Market shape (verbatim) | Evidence (verbatim) | CapeWise response (verbatim) |
|---|---|---|---|
| Generic property report | Crowded | "Lightstone and WinDeed already sell rich reports" | "Necessary, but win on integration and evidence, not report existence" |
| Comparable sales / valuation | Crowded | "Lightstone provides comps and AVM products" | "Make CMA interactive and tied to zoning/rates/parcel context" |
| Map search | Crowded | "Lightstone advertises text/map search and Blueprint spatial access" | "Map is the workspace, not the headline differentiator" |
| Risk report | Crowded | "Lightstone markets property risk reports" | "Bundle risk with planning/infrastructure provenance rather than copy the category" |
| Sectional title | Expected coverage | "Lightstone already has sectional schemes reports" | "CapeWise needs unit-resolution to avoid dead ends; not a premium moat alone" |
| Planning/zoning feasibility | Opportunity | "City tools are authoritative but fragmented and advisory workflows are manual" | "Best premium differentiation if source/version/legal boundaries are explicit" |
| Programmable spatial/planning intelligence | Opportunity | "Bulk data exists in market, but CapeWise has domain-specific tools and MCP/API surface" | "Enterprise monetisation after auth, metering, support and data rights are solid" |

### 2.4 Section 3 — Missing commercial infrastructure (page 6)

#### CFB-026 — "3. Missing commercial infrastructure" preamble

> Stated (verbatim): "These are app features even though they sit “under” the visible product. Without them, Capewise can demo value but cannot reliably collect, control, expand or measure revenue."

#### CFB-027 – CFB-034 — Infrastructure feature table (p.6)

Columns as printed: `ID | Feature | Status | Priority | What to add | Why it makes money`.

| CFB ID | Source ID | Feature (as printed) | PDF-claimed status | PDF-claimed priority | What to add (verbatim) | Why it makes money (verbatim) |
|---|---|---|---|---|---|---|
| CFB-027 | `COM-01` | Billing, subscription lifecycle and self-service checkout | MISSING | P0 GATE | "Create paid plans, one-off purchases, receipts, tax/VAT handling integration points and cancellation lifecycle." | "Every revenue stream" |
| CFB-028 | `COM-02` | Plan entitlements, quotas and usage metering | "NEW on top of quota surfaces" | P0 GATE | "Server-enforced feature/usage entitlements; never rely on hidden buttons alone." | "Controls COGS; enables tiering" |
| CFB-029 | `COM-03` | One-off report credits / wallet | NEW | P1 | "Let non-subscribers buy a dossier or specialist pack without committing to SaaS." | "Captures high-intent occasional users" |
| CFB-030 | `COM-04` | Trials, upgrades and in-product paywalls | NEW | P1 | "Feature preview, clear locked-state value, upgrade CTAs, trial expiry and grace period." | "Converts guest/free usage" |
| CFB-031 | `COM-05` | Revenue and funnel analytics | "PARTIAL -> DEEPEN" | P1 | "Track search -> parcel -> analysis -> report preview -> checkout -> repeat usage." | "Improves CAC and conversion" |
| CFB-032 | `COM-06` | Seat-based organisation billing | "NEW on current tenancy" | P1 | "Owner/billing admin, seat count, invite limits, role-aware plan changes." | "Agency/team expansion revenue" |
| CFB-033 | `COM-07` | Enterprise contract/admin surface | NEW | P2 | "API credentials, invoice billing hooks, SLA/support metadata, procurement docs, usage exports." | "High-ARPU enterprise sales" |
| CFB-034 | `COM-08` | Data-cost ledger and cost controls | "PARTIAL agent budget -> DEEPEN" | P1 | "Meter third-party calls and costly reports by tenant/feature." | "Protects gross margin" |

CFB-028 ambiguity: Appendix A (p.17) prints the Status for COM-02 as bare "NEW", while §3 prints
"NEW on top of quota surfaces". Whether the trailing phrase is part of the Status cell or of an
adjacent cell is not determinable from reading order — column attribution ambiguous.

#### CFB-035 — "Critical commercial architecture rule" callout (p.6)

> Stated (verbatim): "Entitlements must be enforced server-side at the same boundary as authorization and cost-bearing APIs. “Hide the button on Free” is not a commercial control if the endpoint remains callable."

### 2.5 Section 4 — Recommended revenue features (pages 7–8)

#### CFB-036 — "4. Recommended revenue features" preamble

> Stated (verbatim): "The feature set below separates what is already present, what is partially scaffolded, what was previously planned, and what is newly recommended. Scores later in the report are strategic estimates, not measured demand."

Each entry below reproduces the PDF's own field labels (`STATUS`, `BUYER`, `MONETISATION`, `FEATURE`,
`WHY NOW`, `DEPENDENCIES`). The `STATUS` value is the **PDF-claimed status** for that feature.

#### CFB-037 — `REV-01` Evidence-Sealed Property Due Diligence Dossier (p.7)

- **PDF-claimed status (verbatim):** "PARTIAL -> PRODUCTISE"
- BUYER (verbatim): "Professional Analyst / Developer / one-off buyer"
- MONETISATION (verbatim): "R149-R499 basic dossier; specialist packs higher; monthly allowance in Pro" → also **CFB-P02**
- FEATURE (verbatim): "Turn parcel, valuation, rates, zoning, comps, risks, sources and unknowns into a defensible, branded PDF plus share link. Finish content hash verification and evidence labels."
- WHY NOW (verbatim): "Fastest route from existing capability to sellable output. Competitors sell reports, so differentiation must be source provenance + planning/spatial synthesis."
- DEPENDENCIES (verbatim): "COM-01/02/03; IMP-005/006/021; source licensing; report QA"

The `IMP-005/006/021` references are not defined anywhere in this PDF (see §6 item 14).

#### CFB-038 — `REV-02` Zoning Rights & Development Capacity Report (p.7)

- **PDF-claimed status (verbatim):** "PARTIAL -> DEEPEN"
- BUYER: "Developers, architects, town planners, acquisition teams"
- MONETISATION: "Developer tier anchor; one-off premium feasibility report" (no price printed here; §8.1 prints R499-R1,999 → **CFB-P13**)
- FEATURE: "Explain current zoning, primary/consent uses, coverage, floor factor, height, setbacks, overlays and a scenario envelope; use current R1/R2 nomenclature and scheme versioning."
- WHY NOW: "High willingness-to-pay because it replaces interpretation time. Stronger differentiation than a generic deeds report."
- DEPENDENCIES: "Correct DMS rules; amendment/version ledger; official-extract disclaimer; provenance"

#### CFB-039 — `REV-03` Valuation Dispute & Revaluation Evidence Pack (p.7)

- **PDF-claimed status (verbatim):** "PARTIAL -> REFRAME"
- BUYER: "Owners, landlords, valuers, asset managers"
- MONETISATION: "R499 residential / R999-R1,499 commercial working hypothesis; Pro allowance" → **CFB-P03**
- FEATURE: "Compare municipal value to market evidence, show rates impact, produce evidence checklist and submission-ready pack without claiming legal certification. Add valuation-cycle alerts."
- WHY NOW: "High-intent pain and a natural one-off purchase. Current official objection timing requires an evergreen product, not a GV2025-only campaign."
- DEPENDENCIES: "Current roll/eligibility logic; comparable sales; billing; legal copy review; City process links"

#### CFB-040 — `REV-04` Comparable Sales / CMA Workbench + Client Pack (p.7)

- **PDF-claimed status (verbatim):** "CURRENT -> PRODUCTISE"
- BUYER: "Estate agents, valuers, brokers, conveyancers"
- MONETISATION: "Pro subscription; branded PDF/Excel export; usage allowance"
- FEATURE: "Interactive comp selection, distance/time filters, outlier reasons, price/m², map context, manual comp inclusion and branded client pack."
- WHY NOW: "Necessary workflow and clear professional value, but not unique. Use it to feed reports and valuation disputes."
- DEPENDENCIES: "Reliable deeds/transfers data rights; scoring transparency; white-label export"

#### CFB-041 — `REV-05` Sectional Title Unit Resolution & Scheme Analytics (p.7)

- **PDF-claimed status (verbatim):** "PLANNED / MISSING"
- BUYER: "Agents, investors, valuers, lenders"
- MONETISATION: "Pro/Team feature; per-lookup fallback for casual users"
- FEATURE: "Resolve parent erf -> scheme -> unit, participation quota, unit valuation/transfer history, exclusive-use context where licensed."
- WHY NOW: "Prevents high-value urban searches from dead-ending and improves conversion in sectional-title-heavy markets."
- DEPENDENCIES: "Sectional scheme/deeds data access; identity matching; licensing; privacy"

#### CFB-042 — `REV-06` 3D Zoning Massing + Development Yield Economics (p.7–8, table spans the page break)

- **PDF-claimed status (verbatim):** "PARTIAL / PLANNED"
- BUYER: "Developers, architects, acquisition leads"
- MONETISATION: "Developer tier R2,999/mo working hypothesis; project credits" → **CFB-P04**
- FEATURE (p.8): "Generate buildable envelope scenarios, floor area/yield, setbacks, height, parking assumptions and residual-land-value inputs; keep legal/advisory boundaries explicit."
- WHY NOW: "High-ARPU anchor and visually persuasive sales feature when calculations are transparent."
- DEPENDENCIES: "REV-02 zoning engine; accurate parcel geometry; performance; cost assumptions; legal disclaimers"

#### CFB-043 — `REV-07` Multi-Parcel Site Assembly Studio (p.8)

- **PDF-claimed status (verbatim):** "PLANNED / MISSING"
- BUYER: "Developers, REITs, land funds"
- MONETISATION: "Developer/Enterprise tier"
- FEATURE: "Multi-select adjacent parcels, aggregate areas/ownership/rates/zoning constraints, scenario comparison and export."
- WHY NOW: "Directly supports acquisition teams evaluating consolidation opportunities."
- DEPENDENCIES: "Parcel adjacency, ownership/deeds rights, combined zoning logic, scenario engine"

#### CFB-044 — `REV-08` Planning Application / DAMS Pack Assistant (p.8)

- **PDF-claimed status (verbatim):** "PARTIAL / PLANNED"
- BUYER: "Town planners, architects, developers"
- MONETISATION: "Developer tier + premium per-pack output"
- FEATURE: "Checklist and evidence assembler for zoning/land-use application preparation, with links to official DAMS and source documents; never claim submission approval."
- WHY NOW: "Converts planning complexity into repeatable professional workflow and report value."
- DEPENDENCIES: "Current planning forms/process research, document uploads, task/project workflow, legal review"

#### CFB-045 — `REV-09` Site Risk & Infrastructure Constraint Pack (p.8)

- **PDF-claimed status (verbatim):** "PARTIAL"
- BUYER: "Developers, lenders, due-diligence teams"
- MONETISATION: "Pro/Developer add-on"
- FEATURE: "Combine flood/fire/slope/heritage/infrastructure/access constraints into one map and evidence-backed report."
- WHY NOW: "Useful bundle, but competitors already sell generic risk reports; CapeWise must tie risk to development feasibility."
- DEPENDENCIES: "Reliable layers, freshness, licensing, evidence tier, explainability"

#### CFB-046 — `REV-10` Field Evidence Capture & Site Visit Report (p.8)

- **PDF-claimed status (verbatim):** "PARTIAL foundation"
- BUYER: "Planners, surveyors, valuers, inspection teams"
- MONETISATION: "Team/Developer seats; mobile field add-on"
- FEATURE: "Geo-tagged photos, notes, observations, offline capture, parcel association, evidence timestamp and one-click site visit appendix."
- WHY NOW: "Increases daily use and makes CapeWise part of professional workflow rather than a pre-meeting lookup tool."
- DEPENDENCIES: "Uploads, observations, offline mode, mobile UX, retention policy"

### 2.6 Section 5 — Customer acquisition and growth loops (page 9)

#### CFB-047 — "5. Customer acquisition and growth loops" preamble

> Stated (verbatim): "Paid features only matter if prospective users can encounter value before a sales call. Capewise already allows guest access to the map, but the PRD records guest save failures and no billing/upgrade system. The acquisition layer should turn public discovery into measurable intent. [P1,P3]"

#### CFB-048 – CFB-055 — Growth loop table (p.9)

Columns as printed: `ID | Feature | Status | What it does | Growth effect`. **This table prints no
Priority column**; priorities for these IDs exist only in Appendix A (p.17–18) and, for GROW-01/02/05,
in the §9 matrix.

| CFB ID | Source ID | Feature (as printed) | PDF-claimed status | What it does (verbatim) | Growth effect (verbatim) |
|---|---|---|---|---|---|
| CFB-048 | `GROW-01` | Public parcel teaser page | NEW | "Indexable/shareable property summary with limited valuation/rates/zoning context and explicit source date. Gate deep analysis and export." | "Organic search + direct sharing -> signup/report purchase" |
| CFB-049 | `GROW-02` | Rates / valuation impact calculator | NEW | "Free address-led calculator with a clear “evidence pack” upsell. Keep current City process dates visible." | "High-intent homeowner/landlord lead magnet" |
| CFB-050 | `GROW-03` | Zoning rights teaser | NEW | "Answer a narrow question such as “what is the base zoning and what does it generally allow?” then upsell full development capacity analysis." | "Developer/architect top-of-funnel" |
| CFB-051 | `GROW-04` | Shareable report preview | NEW | "Watermarked/limited web preview with source badges, unknowns and CTA to unlock PDF/full analysis." | "Recipients become new prospects" |
| CFB-052 | `GROW-05` | Watchlists + change alerts | "CURRENT/PARTIAL -> MONETISE" | "Alerts for valuation changes, planning/land-use cases, ownership/transfer changes, saved parcel events, data freshness." | "Retention + recurring value; natural plan limits" |
| CFB-053 | `GROW-06` | Saved portfolio / recurring digest | NEW | "Weekly/monthly digest for watched assets with changed facts and exceptions only." | "Keeps teams subscribed even when they are not actively searching" |
| CFB-054 | `GROW-07` | Agency referral / team invite loop | NEW | "Client share links, colleague invites, referral attribution, shared projects." | "B2B viral loop inside agencies and consultancies" |
| CFB-055 | `GROW-08` | Use-case landing pages | NEW | "SEO pages by job: property valuation dispute, zoning check, development capacity, comparable sales, due diligence." | "Capture intent without positioning as a generic GIS product" |

#### CFB-056 — "5.1 Conversion design" (p.9)

1. "Give the free user a useful answer before asking for payment; charge for depth, defensibility, collaboration, monitoring and repeat use."
2. "Allow a one-off purchase without a subscription. A homeowner contesting a valuation is not automatically a monthly SaaS buyer."
3. "Use the purchased report as an upsell bridge: “Monitor this property”, “Compare 5 similar parcels”, “Run development capacity”, “Invite your planner”."
4. "Put provenance in the teaser. Trust is part of the product value, not an internal QA detail."
5. "Track the funnel at the property/feature level so you learn which jobs actually convert."

### 2.7 Section 6 — Retention and workflow features (page 10)

#### CFB-057 – CFB-062 — Retention table (p.10)

Columns as printed: `ID | Feature | Status | Primary customer | Recommendation | Revenue effect`.
No Priority column is printed in this table.

| CFB ID | Source ID | Feature (as printed) | PDF-claimed status | Primary customer (verbatim) | Recommendation (verbatim) | Revenue effect (verbatim) |
|---|---|---|---|---|---|---|
| CFB-057 | `RET-01` | Deals pipeline / acquisitions CRM | "CURRENT surface -> HARDEN" | "Acquisition teams, brokers" | "Plan-aware pipeline with parcel links, stages, evidence, ownership, tasks and export. Finish real transitions before upselling it." | "Team retention and seat expansion" |
| CFB-058 | `RET-02` | Project workspaces + evidence timeline | "CURRENT -> DEEPEN" | "All professional teams" | "A project should collect parcels, drawings, tasks, files, decisions, sources and report versions." | "Makes switching cost about workflow history, not lock-in" |
| CFB-059 | `RET-03` | Reusable analysis templates | "NEW on saved maps/presets" | "Analysts, planners" | "Save layer sets, buffer distances, report sections and analysis parameters by use case." | "Speed + consistency; valuable for teams" |
| CFB-060 | `RET-04` | Branded / white-label client outputs | NEW | "Agencies, valuers, consultancies" | "Logo, client name, report sections, disclaimers, analyst signature block, share link." | "Table-stakes for professional adoption; Lightstone already supports branding" |
| CFB-061 | `RET-05` | AI evidence copilot & report drafting | "CURRENT/PARTIAL -> GOVERN" | "Power users" | "Ask questions over current parcel/project evidence, draft report narrative, cite source and date for each numeric claim." | "Retention and productivity; not a standalone moat" |
| CFB-062 | `RET-06` | Change log and report versioning | NEW | "Due-diligence / regulated users" | "Show what changed between dossier versions, data refreshes and user edits." | "Auditability supports enterprise renewal" |

### 2.8 Section 7 — Enterprise and API features (page 10)

#### CFB-063 – CFB-068 — Enterprise table (p.10, heading "7. Enterprise and API features")

Columns as printed: `ID | Feature | Status | What it adds | Buyer | Commercial effect`.
No Priority column is printed in this table.

| CFB ID | Source ID | Feature (as printed) | PDF-claimed status | What it adds (verbatim) | Buyer (verbatim) | Commercial effect (verbatim) |
|---|---|---|---|---|---|---|
| CFB-063 | `ENT-01` | Bulk portfolio screening | NEW | "Upload CSV/list of properties, resolve parcels, run configurable checks, return exception-ranked results." | "Banks, REITs, asset managers" | "High-ARPU contracted workflow" |
| CFB-064 | `ENT-02` | Commercial REST API | "NEW commercial layer on existing APIs" | "Scoped API keys/service accounts, versioned contracts, tenant limits, usage dashboard, audit log." | "Proptechs, internal data teams" | "Usage-based / annual contract" |
| CFB-065 | `ENT-03` | Commercial MCP access | "CURRENT surface -> HARDEN" | "Expose approved CapeWise tools with identity, tenant scope, budgets and metering." | "AI-enabled analyst teams" | "API/agent contract upsell" |
| CFB-066 | `ENT-04` | Scheduled monitoring + webhooks | NEW | "Nightly/weekly portfolio rechecks, webhook/email on material changes." | "REITs, lenders, agencies" | "Sticky recurring enterprise value" |
| CFB-067 | `ENT-05` | SSO, audit, SLA & recovery pack | NEW | "SAML/OIDC SSO, admin audit, retention policies, backup/restore evidence, uptime commitments." | "Larger organisations" | "Procurement unlock rather than feature glamour" |
| CFB-068 | `ENT-06` | Private data overlays & governed imports | "CURRENT/PARTIAL -> HARDEN" | "Tenant-controlled datasets with permissions, lineage, expiry and export policy." | "Enterprise teams" | "Creates workflow fit without duplicating customer systems" |

### 2.9 Section 8 — Packaging and monetisation architecture (page 11)

#### CFB-069 — "8. Packaging and monetisation architecture" preamble

> Stated (verbatim): "The prior roadmap proposed Free, R999 Professional, R2,999 Developer and R15,000+ Enterprise tiers. Those numbers remain useful as pricing hypotheses, not facts. Fresh competitor research shows that generic report subscriptions can be materially cheaper, so Capewise must earn its premium through planning/development intelligence, monitoring and workflow integration. [P7,E5,E6]"

The price-bearing sentence in this preamble is mirrored separately as **CFB-P05**.

#### CFB-070 — Package table (p.11)

Columns as printed: `Package | Price hypothesis | Entitlements | Primary role`. Prices are
mirrored as **CFB-P06 … CFB-P10**; entitlements and roles are mirrored here.

| CFB ID | Package (exact printed name) | Price cell (→ CFB-P) | Entitlements (verbatim) | Primary role (verbatim) |
|---|---|---|---|---|
| CFB-070 (row 1) | Free Explorer | CFB-P06 | "Parcel search; base municipal value/rates estimate; base zoning; limited map layers; 1-3 watched parcels; teaser reports" | "Lead generation; SEO; product qualification" |
| CFB-070 (row 2) | Professional Analyst | CFB-P07 | "CMA workbench; 10-20 dossiers; richer comps; watchlists/alerts; exports; branded client packs; saved projects" | "Agents, conveyancers, valuers, consultants" |
| CFB-070 (row 3) | Developer / Planner | CFB-P08 | "Everything in Pro + zoning capacity, 3D massing, planning packs, site assembly, risk/infrastructure, unlimited/large report allowance" | "Developers, architects, planners, acquisitions" |
| CFB-070 (row 4) | Team / Agency | CFB-P09 | "Shared projects, seats, roles, branded outputs, admin analytics, collaboration, portfolio monitoring" | "Agencies, consultancies, multi-user teams" |
| CFB-070 (row 5) | Enterprise / API | CFB-P10 | "Bulk screening, API/MCP, SSO, private overlays, webhooks, SLA/support, custom usage/data" | "REITs, banks, enterprise property teams" |

#### CFB-071 — "8.1 One-off purchases" table (p.11)

Columns as printed: `Purchase | Working price | Pricing logic`. Prices are **CFB-P11 … CFB-P14**.

| Purchase (as printed) | Price cell (→ CFB-P) | Pricing logic (verbatim) |
|---|---|---|
| Basic property intelligence dossier | CFB-P11 | "Use as low-friction first purchase; must clearly beat free City lookup through synthesis and presentation." |
| Valuation dispute / revaluation evidence pack | CFB-P12 | "Price by residential/commercial complexity; do not imply official acceptance." |
| Development capacity report | CFB-P13 | "Higher value if it includes scenario logic and planning constraints, not just zoning text." |
| Portfolio batch | CFB-P14 | "Charge by property count and analysis depth; protect third-party data costs." |

#### CFB-072 — "Pricing caution" callout (p.11)

> Stated (verbatim): "Lightstone’s current public pages list a R770/month residential Standard subscription, R1,995/month Super User package, R175 automated valuation report and multiple low-cost deeds/transfer reports. A CapeWise premium must therefore be justified by planning/development decision value, not by generic property-data access alone. [E5,E6]"

Price statements: **CFB-P15**.

### 2.10 Section 9 — Commercial prioritisation matrix (page 12)

#### CFB-073 — "9. Commercial prioritisation matrix" preamble

> Stated (verbatim): "Scores use a 100-point strategic model: Revenue potential 25%, Acquisition 20%, Retention 15%, Differentiation 15%, Time-to-revenue 15%, and implementation/data certainty 10%. They are judgement aids, not market measurements. “Gate” items override score because other revenue cannot operate safely without them."

The six printed weights sum to 100 as stated; the PDF does not publish the per-item component
scores, so no score can be re-derived from this document.

#### CFB-074 — Prioritisation matrix (p.12)

Columns as printed: `ID | Feature | Status | Priority | Score | Commercial role | Decision`.

| Source ID (as printed) | Feature (as printed) | PDF-claimed status | PDF-claimed priority | Score (as printed) | Commercial role (verbatim) | Decision (verbatim) |
|---|---|---|---|---|---|---|
| `COM-01` | Billing + subscriptions + entitlements | NEW | GATE | 78 | "Revenue infrastructure" | "Ship with assurance work" |
| `REV-01` | Evidence-sealed due diligence dossier | PARTIAL | P1 | 88 | "Immediate transactional + subscription value" | "Ship first sellable artifact" |
| `REV-02` | Zoning rights & development capacity report | PARTIAL | P1 | 90 | "Best premium differentiation" | "Developer acquisition anchor" |
| `REV-03` | Valuation dispute / revaluation pack | PARTIAL | P1 | 87 | "High-intent one-off cash" | "Evergreen replacement for expired GV2025 wedge" |
| `GROW-05` | Watchlists + change alerts | CURRENT/PARTIAL | P1 | 80 | "Retention + recurring reason to return" | "Monetise existing surface" |
| `GROW-01/02` | Public teaser + calculators | NEW | P1 | 79 | "Acquisition funnel" | "Build alongside checkout" |
| `REV-04` | CMA workbench + branded pack | CURRENT | P1 | 74 | "Professional table stakes" | "Productise, do not overbuild" |
| `REV-05` | Sectional title resolution | PLANNED | P1 | 74 | "Broader usable market" | "Data-dependent" |
| `REV-06` | 3D massing + yield economics | PARTIAL | P2 | 84 | "High-ARPU Developer value" | "After zoning engine trust" |
| `REV-07` | Site assembly studio | PLANNED | P2 | 77 | "Enterprise/developer value" | "After parcel/deeds reliability" |
| `ENT-01` | Bulk portfolio screening | NEW | P2 | 82 | "Enterprise wedge" | "After contracts/usage controls" |
| `ENT-02/03` | REST API + MCP commercialisation | PARTIAL | P2 | 76 | "Enterprise/data revenue" | "Auth, scopes, metering first" |
| `RET-01` | Deals CRM hardening | CURRENT/PARTIAL | P2 | 72 | "Team retention" | "Only after real data transitions" |
| `REV-10` | Field evidence capture | PARTIAL | P2 | 69 | "Workflow retention" | "Good expansion, not first cash" |
| `MOAT-01` | Planning amendment/change monitor | NEW | P2 | 78 | "Differentiated recurring intelligence" | "Needs source-change pipeline" |
| `REV-09` | Risk/infrastructure pack | PARTIAL | P3 | 65 | "Useful bundle" | "Crowded category; bundle with feasibility" |

Ambiguities in this table (mirrored as printed, not resolved):
- Row `GROW-01/02`: a single Score cell (79) covers two IDs; whether 79 is per item or for the pair
  is not stated — column attribution ambiguous.
- Row `ENT-02/03`: a single Status cell ("PARTIAL") and single Score cell (76) cover two IDs whose
  §7 statuses are "NEW commercial layer on existing APIs" and "CURRENT surface -> HARDEN" — neither
  §7 string is "PARTIAL"; column attribution ambiguous (see §6 item 12).
- Row `COM-01`: the feature name in this row bundles "entitlements" (`COM-02`), matching the same
  bundling in CFB-007 row 1.

#### CFB-075 — `MOAT-01` Planning amendment/change monitor (p.12)

`MOAT-01` is the only source ID that exists **exclusively** inside the matrix. It has no
specification section, no `COM/REV/GROW/RET/ENT` sibling, no Appendix A catalogue row, and no
top-priorities row. Everything the PDF states about it, verbatim, is:

| Field | Value as printed |
|---|---|
| ID | `MOAT-01` |
| Feature | "Planning amendment/change monitor" |
| PDF-claimed status | NEW |
| PDF-claimed priority | P2 |
| Score | 78 |
| Commercial role | "Differentiated recurring intelligence" |
| Decision | "Needs source-change pipeline" |

TBD (not stated in source): what `MOAT-##` denotes as a family, whether any other `MOAT-##` item
exists, buyer, dependencies, and how the monitor differs from `GROW-05` alerts or `RISK-10`
versioning.

#### CFB-076 — "9.1 The recommended “sell first” bundle" (p.12)

1. "Free: parcel + basic valuation/rates + base zoning teaser."
2. "One-off: evidence-sealed Due Diligence Dossier."
3. "Professional subscription: CMA + dossiers + watchlists/alerts + branded exports."
4. "Developer subscription: zoning capacity + development scenario + 3D massing + site assembly."
5. "Enterprise: portfolio screening + private layers + API/MCP + monitoring + governance."

### 2.11 Section 10 — Phased commercial roadmap (page 13)

#### CFB-077 — "10. Phased commercial roadmap" preamble

> Stated (verbatim): "Indicative sequencing follows dependencies rather than a fixed sprint promise. Time windows are planning assumptions and should be revised after sizing against the current branch."

#### CFB-078 – CFB-082 — Phase table (p.13)

Columns as printed: `Phase | Indicative window | Product work | Commercial objective | Exit signal`.
Phase names and window labels are verbatim, hyphens included.

| CFB ID | Phase (verbatim) | Indicative window (verbatim) | Product work (verbatim) | Commercial objective (verbatim) | Exit signal (verbatim) |
|---|---|---|---|---|---|
| CFB-078 | Phase 0 - Commercial trust gate | "Now -> ~4 weeks" | "Close P0 auth/statutory/CRS issues; update zoning nomenclature; finish dossier evidence/provenance; add billing foundation, entitlements and funnel events." | "A prospect can pay without buying misleading output or bypassing a plan limit." | "Trustworthy checkout + measurable funnel" |
| CFB-079 | Phase 1 - First cash wedge | "~4-8 weeks" | "Due Diligence Dossier; evergreen valuation dispute/revaluation pack; public parcel teaser; rates/valuation calculator; one-off checkout; watchlist limits." | "Generate transactional revenue and qualified email/account base." | "First paid reports + Pro trials" |
| CFB-080 | Phase 2 - Professional subscription | "~8-14 weeks" | "CMA workbench; branded client reports; alerts/digests; project templates; team seats; sectional title resolution pilot." | "Convert agents/valuers/conveyancers from occasional report buyers to recurring use." | "Repeat usage + Professional MRR" |
| CFB-081 | Phase 3 - Developer / Planner tier | "~14-24 weeks" | "Zoning capacity report, 3D massing/yield, site assembly, planning pack assistant, risk/infrastructure feasibility." | "Acquire higher-value developer/planning users." | "High-ARPU subscriptions + team seats" |
| CFB-082 | Phase 4 - Enterprise / programmable intelligence | "6-12 months" | "Bulk portfolio screening, API keys, MCP, SSO/audit, private layers, scheduled monitoring/webhooks, SLA/backup evidence." | "Win contracted data/analysis workflows." | "Enterprise ARR + integration moat" |

The phases print no source-item IDs (no `COM-##`/`REV-##` tags inside the Product work cells), unlike
the prior roadmap's phase lists. Mapping phase work to IDs is by title only.

#### CFB-083 — "10.1 Roadmap rule: monetise existing capability before adding frontier breadth" (p.13)

> Stated (verbatim): "The current product already contains maps, projects, tasks, watchlists, deals, analytics, spatial analysis, AI panels and partial reporting. Each new frontier feature should answer one question: does it increase acquisition, conversion, retention, ARPU, or enterprise defensibility more than finishing a monetisable existing workflow? If not, defer it."

### 2.12 Section 11 — Dependencies, risks and commercial guardrails (page 14)

#### CFB-084 – CFB-093 — Risk register (p.14, under heading "11. Dependencies, risks and commercial guardrails")

Columns as printed: `ID | Risk | Impact | Why it matters | Mitigation`.

| CFB ID | Source ID | Risk (as printed) | Impact (as printed) | Why it matters (verbatim) | Mitigation (verbatim) |
|---|---|---|---|---|---|
| CFB-084 | `RISK-01` | Data licensing and redistribution | High | "City zoning pages include source/copyright conditions; deeds/sectional/pending-transfer data may require commercial licences." | "Legal/data-rights review before paid exports; store licence/attribution metadata per source." |
| CFB-085 | `RISK-02` | Advisory vs official output | High | "CapeWise cannot issue an official zoning extract or statutory approval." | "Explicit advisory language; link to official DAMS/zoning extract; never use “approved/guaranteed”." |
| CFB-086 | `RISK-03` | Expired valuation campaigns | Medium | "GV2025 objection window is closed." | "Build cycle-aware eligibility/alerts and evergreen revaluation/supplementary workflows." |
| CFB-087 | `RISK-04` | Trust defects in current code | Severe | "Synthetic statutory defaults and CRS defect undermine paid conclusions." | "Treat current P0 assurance plan as a commercial launch gate." |
| CFB-088 | `RISK-05` | Cost leakage | High | "AI/maps/data calls can be cost-bearing while several API surfaces lack auth/metering." | "Per-tenant budgets, usage ledger, hard server quotas, graceful overage flow." |
| CFB-089 | `RISK-06` | Commodity feature trap | High | "Competitors already sell comps, deeds, reports, risk data and map search." | "Differentiate on planning/development workflow + provenance + collaboration + programmable analysis." |
| CFB-090 | `RISK-07` | Overbuilding before demand | High | "3D/live-world/frontier capability can absorb months without proving willingness to pay." | "Feature flags, paid pilots, manual concierge validation before deep automation." |
| CFB-091 | `RISK-08` | Enterprise readiness gap | Medium/High | "No SLA, backup/restore proof or mature SSO surface is documented." | "Do not promise enterprise-grade controls before they exist and are tested." |
| CFB-092 | `RISK-09` | POPIA / personal data | High | "Owner/contact and behavioural data can become personal information." | "Data minimisation, consent, lawful basis, retention policy, audit and vendor contracts." |
| CFB-093 | `RISK-10` | Outdated zoning terminology/rules | High | "City renamed SR1/SR2 to R1/R2 and planning rules can change." | "Version every rule set; display effective date/source; regression fixtures for amendments." |

The `Impact` column mixes an undefined, non-ordinal vocabulary — "High", "Medium", "Medium/High",
"Severe" — with no scale printed anywhere in the PDF (see §6 item 5).

#### CFB-094 — "11.1 Commercial guardrails" (p.14)

1. "Never sell a synthetic or fallback statutory value as if it were authoritative."
2. "Never claim official City certification, zoning approval, planning approval or successful valuation objection."
3. "Never put a paid feature behind a UI-only gate; enforce entitlements at the API/data boundary."
4. "Every paid report should show source, retrieval/effective date, confidence/evidence tier, unknowns and limitations."
5. "Data licensing is a feature dependency, not a legal footnote."
6. "Use pilot contracts to learn willingness-to-pay before engineering the most expensive enterprise or 3D automation."

### 2.13 Section 12 — What to defer (page 15)

Preamble (verbatim): "These capabilities may be interesting, but they should not outrank the revenue path above unless a real customer funds or requires them."

Columns as printed: `Defer | Reason | Do instead`.

| CFB ID | Defer (as printed) | Reason (verbatim) | Do instead (verbatim) |
|---|---|---|---|
| CFB-095 | Full digital twin / city-scale 3D | "High engineering/performance cost; current map3D already partial" | "Keep only parcel/site-scale 3D needed for paid development feasibility." |
| CFB-096 | Live aircraft / maritime / orbital feeds | "Weak fit with core property decision workflow" | "Defer to specialised infrastructure/security use cases with contracted demand." |
| CFB-097 | Generic AI chatbot expansion | "Easy to demo, hard to defend" | "Invest only where the agent uses proprietary CapeWise evidence and saves a paid workflow step." |
| CFB-098 | National expansion before Cape Town monetisation | "Dilutes statutory depth and data QA" | "Prove pricing/conversion in Cape Town/Western Cape first." |
| CFB-099 | Standalone generic risk report | "Established competitors already provide risk products" | "Bundle risk into development feasibility and due diligence." |
| CFB-100 | Pending conveyancing pipeline as early moat | "Competitors already market pending/Deeds tracking; data sourcing may be difficult" | "Revisit after licensed data access and customer interviews." |
| CFB-101 | Large open-data catalogue for its own sake | "Useful technically, weak direct willingness-to-pay" | "Prioritise datasets that answer a paid decision question." |
| CFB-102 | Cosmetic dashboard proliferation | "Current product already has many screens" | "Reduce friction and strengthen the core property workflow instead." |

None of these eight rows carries a source ID. CFB-099 corresponds by title to `REV-09` (which the
matrix rates P3) and CFB-100 to the prior roadmap's `Old REV-05`, but the PDF states no such mapping
in §12 — the correspondence is an INFERENCE by title.

### 2.14 Section 13 — Measurement framework (page 16)

#### CFB-103 — "13. Measurement framework" preamble + metric table

Preamble (verbatim): "The current PRD notes that product KPI definitions are sparse. Commercial features should ship with event and outcome measures so the roadmap can be reordered using evidence. [P1]"

Columns as printed: `Area | Metric | Definition | Why it matters`. Eleven areas, as mirrored below.

| Area (as printed) | Metric (as printed) | Definition (verbatim) | Why it matters (verbatim) |
|---|---|---|---|
| Acquisition | Qualified parcel sessions | "Visitors who select a real parcel and reach a value/zoning result" | "Shows meaningful traffic, not page views" |
| Activation | Time to first decision answer | "Median time from entry to parcel + valuation/rates/zoning result" | "Measures the core promise" |
| Lead conversion | Teaser -> account | "% of public teaser users who create an account" | "Evaluates PLG funnel" |
| Transactional conversion | Report preview -> purchase | "% of qualified report previews that complete checkout" | "Validates willingness-to-pay" |
| Subscription conversion | Free/trial -> paid | "By persona/use case" | "Finds the features that deserve investment" |
| Retention | WAU/MAU for paid teams | "Plus watched-property digest opens / completed analyses" | "Separates novelty from workflow adoption" |
| Expansion | Seats and plan upgrades | "Net seat growth + upgrade events" | "Measures team land-and-expand" |
| Value usage | Dossiers / CMAs / zoning analyses per tenant | "Usage of monetisable workflows" | "Ties product work to revenue" |
| Trust | % numeric claims with evidence tier | "And report verification success rate" | "Core product differentiation" |
| Cost | Third-party cost per active tenant / paid workflow | "Maps, AI, data provider, storage" | "Protects gross margin" |
| Support | Paid workflow failure rate | "Failed searches, unavailable sources, report generation failures" | "Commercial quality signal" |

Ambiguity flags in this table:
- Row `Trust`: the Definition cell begins "And report verification success rate", which reads as a
  continuation of the Metric cell rather than a definition — column attribution ambiguous.
- Row `Value usage`: the Metric cell holds a compound expression and the Definition cell reads "Usage
  of monetisable workflows", which is closer in sense to the Area label than to a definition —
  column attribution ambiguous.
- No target value, threshold, baseline or measurement owner is printed for any metric.

#### CFB-104 — "13.1 Customer discovery questions before major builds" (p.16)

1. "What decision are you paying a planner/valuer/analyst to make today, and what does that workflow cost in time or fees?"
2. "Which source or uncertainty causes you to distrust an automated property report?"
3. "Would you pay per property, per report, per seat, per portfolio, or for unlimited access? Why?"
4. "Which result must be defensible to a client, committee, lender or municipality?"
5. "What change would make you log in weekly rather than only when buying/selling a property?"
6. "For developers: would a zoning/massing scenario change whether you call a planner, make an offer, or drop a site?"
7. "For enterprise: which workflow requires an API, and what SLA/data lineage evidence is procurement asking for?"

The PDF presents these as open questions; no answers, interviewees, dates, or pilot results are
stated anywhere in the document.

### 2.15 Appendix A — Master feature catalogue (pages 17–18)

Heading as printed (p.17): "Appendix A. Master feature catalogue". Page 18 repeats the heading with
"Appendix A. Master feature catalogue - continued".

#### CFB-105 — "A.1 Commercial foundation, revenue and growth" (p.17)

Columns as printed: `ID | Feature | Status | Commercial role | Priority`. Statuses below are the
**Appendix A** variants; where they differ from §3/§4 the divergence is recorded in §6.

| Source ID | Feature (as printed) | PDF-claimed status (A.1) | Commercial role (verbatim) | PDF-claimed priority (A.1) |
|---|---|---|---|---|
| `COM-01` | Billing/subscriptions/payments | NEW / missing | Revenue gate | P0 |
| `COM-02` | Entitlements/quotas/usage metering | NEW | Margin + tiering | P0 |
| `COM-03` | One-off report checkout/credits | NEW | Transactional revenue | P1 |
| `COM-04` | Trial/upgrade/paywall states | NEW | Conversion | P1 |
| `COM-05` | Revenue funnel analytics | PARTIAL | Optimisation | P1 |
| `COM-06` | Seat billing/admin | NEW on current tenancy | Expansion | P1 |
| `COM-07` | Enterprise commercial admin | NEW | Enterprise | P2 |
| `COM-08` | Data-cost ledger | PARTIAL | Margin | P1 |
| `REV-01` | Due diligence dossier | PARTIAL | Transaction + Pro | P1 |
| `REV-02` | Zoning rights/capacity report | PARTIAL | Developer anchor | P1 |
| `REV-03` | Valuation dispute/revaluation pack | PARTIAL/reframe | Transaction + Pro | P1 |
| `REV-04` | CMA/comparable workbench | CURRENT | Professional | P1 |
| `REV-05` | Sectional title resolution | PLANNED | Coverage/conversion | P1 |
| `REV-06` | 3D massing/yield | PARTIAL/PLANNED | Developer | P2 |
| `REV-07` | Site assembly studio | PLANNED | Developer/Enterprise | P2 |
| `REV-08` | Planning/DAMS pack assistant | PARTIAL/PLANNED | Developer | P2 |
| `REV-09` | Risk/infrastructure pack | PARTIAL | Bundle/add-on | P3 |
| `REV-10` | Field evidence/site visit report | PARTIAL foundation | Team retention | P2 |
| `GROW-01` | Public parcel teaser | NEW | Acquisition | P1 |
| `GROW-02` | Rates/valuation calculator | NEW | Acquisition | P1 |

#### CFB-106 — "A.2 Growth, retention and enterprise" (p.18)

Same five columns as A.1.

| Source ID | Feature (as printed) | PDF-claimed status (A.2) | Commercial role (verbatim) | PDF-claimed priority (A.2) |
|---|---|---|---|---|
| `GROW-03` | Zoning rights teaser | NEW | Acquisition | P1 |
| `GROW-04` | Shareable report preview | NEW | Referral/conversion | P1 |
| `GROW-05` | Watchlists + alerts | CURRENT/PARTIAL | Retention | P1 |
| `GROW-06` | Portfolio digest | NEW | Retention | P2 |
| `GROW-07` | Referral/team invite loop | NEW | Acquisition/expansion | P2 |
| `GROW-08` | Use-case SEO pages | NEW | Acquisition | P1 |
| `RET-01` | Deals/acquisition CRM | CURRENT/PARTIAL | Retention | P2 |
| `RET-02` | Project evidence workspace | CURRENT | Retention | P1 |
| `RET-03` | Reusable analysis templates | NEW | Retention | P2 |
| `RET-04` | White-label outputs | NEW | Professional adoption | P1 |
| `RET-05` | Evidence copilot/report drafting | CURRENT/PARTIAL | Retention | P2 |
| `RET-06` | Version/change log | NEW | Enterprise trust | P2 |
| `ENT-01` | Bulk portfolio screening | NEW | Enterprise | P2 |
| `ENT-02` | Commercial REST API | NEW layer | Enterprise | P2 |
| `ENT-03` | Commercial MCP | CURRENT surface | Enterprise | P2 |
| `ENT-04` | Scheduled monitoring/webhooks | NEW | Enterprise retention | P2 |
| `ENT-05` | SSO/audit/SLA/recovery | NEW | Procurement | P2 |
| `ENT-06` | Private governed overlays | CURRENT/PARTIAL | Enterprise fit | P2 |

`MOAT-01` does **not** appear in A.1 or A.2 although §9 scores it P2 (see §6 item 8).

#### CFB-107 — Status legend (p.18)

> Stated (verbatim): "CURRENT means the October specifications verify an implemented surface. PARTIAL means a code or workflow surface exists but is not yet commercially complete. PLANNED is explicitly in roadmap/backlog material. NEW is a recommendation introduced by this report. Priority reflects commercial sequencing, not engineering severity alone."

This is the document's own definition of `CURRENT` — an assertion about specification verification,
not about code. This mirror does not accept the assertion (see §1 Authority).

### 2.16 Appendix B — Reconciliation with the prior Commercial Feature Roadmap (page 19)

#### CFB-108 — Reconciliation table

Heading as printed: "Appendix B. Reconciliation with the prior Commercial Feature Roadmap".
Columns as printed: `Prior roadmap item | Decision | Updated commercial interpretation`.

| Prior roadmap item (as printed) | Decision (verbatim) | Updated commercial interpretation (verbatim) |
|---|---|---|
| Old REV-01 GV2025 objection pack | MODIFY | "GV2025 objection period is closed; retain the high-intent problem but make it an evergreen dispute/revaluation/supplementary evidence workflow with alerts. [E1,E2]" |
| Old REV-02 DMS 2015 3D massing | KEEP, UPDATE | "Strong Developer-tier feature. Update zoning terminology (R1/R2), version the DMS/MPBL rules, and separate advisory analysis from official extract. [E3,E4]" |
| Old REV-03 Sectional title | KEEP | "Still strategically useful because unit-level resolution prevents dead ends; competitor presence means it is coverage/table-stakes rather than a unique moat. [E5]" |
| Old REV-04 Site assembly | KEEP | "Good Developer/Enterprise feature after parcel/deeds reliability and rights logic are solid." |
| Old REV-05 Pending conveyancing | LOWER PRIORITY | "Lightstone and WinDeed already market transfer/pending registration capabilities; licensing/data access is a major dependency. [E5,E8]" |
| Old REV-06 MCP server | KEEP, COMMERCIALISE LATER | "The code surface exists, but project docs flag identity/tenant/metering issues. Treat it as enterprise productisation, not a week-one feature. [P6]" |
| Old competitor claim: incumbents lack spatial interactivity | REJECT / SUPERSEDED | "Lightstone currently advertises map searches, measurement, imagery, Blueprint spatial access and exports. CapeWise needs a more specific moat: planning + statutory + spatial workflow + provenance. [E5,E6]" |
| Old R999/R2,999/R15k tiers | KEEP AS HYPOTHESES | "Plausible if differentiated value is delivered. Validate with pilots; generic report bundles already compete at lower public price points. [E6]" |

The Appendix B table has 8 rows. It maps no "Old REV-##" to a blueprint ID anywhere; the mapping in
§6 item 13 is stated as an INFERENCE by title.

### 2.17 Appendix C — Source register (pages 19–20)

#### CFB-109 — "Project sources" ([P1]–[P8])

| Key | Source (as printed) | Use (verbatim) |
|---|---|---|
| `[P1]` | 01-PRODUCT-REQUIREMENTS.md | "Verified 2026-10-07. Product scope, current maturity, functional requirements, absence of billing, analytics gaps, risks." |
| `[P2]` | 02-TECHNICAL-REQUIREMENTS.md | "Verified 2026-10-07. Stack, API/auth boundaries, integrations, current MCP/API/security state." |
| `[P3]` | 03-APP-FLOW.md | "Verified 2026-10-07. Route/actor flows, guest behaviour, navigation and workflow status." |
| `[P4]` | 04-DESIGN-BRIEF.md | "Verified 2026-10-07. UX system, personas/use context, accessibility defects and evidence-led design obligations." |
| `[P5]` | 05-BACKEND-SCHEMA.md | "Verified 2026-10-07. Firestore/Postgres/PostGIS reality, data constraints, object storage and search." |
| `[P6]` | 06-IMPLEMENTATION-PLAN.md | "Verified 2026-10-07. P0/P1 blockers, export/MCP work, sequencing and current architecture risks." |
| `[P7]` | CapeWise_Commercial_Feature_Roadmap.pdf | "Earlier commercial hypotheses: tier pricing, REV-01..06, PLG wedges and ARR ambitions. Reconciled rather than accepted verbatim." |
| `[P8]` | CapeWise_Comprehensive_Project_Conversation_Dossier_2026-09-14.pdf | "Historical feature presence matrix and product history. Used as context only where consistent with October specs." |

The `[P1]`–`[P6]` filenames match `docs/specifications/01…06` by name; the PDF does not state a path.
Whether the "Verified 2026-10-07" statement matches those documents' own `LAST-VERIFIED` values is
not checked in this import.

#### CFB-110 — "External research - accessed 7 October 2026" ([E1]–[E8])

URLs were line-wrapped in the extraction and are rejoined below; the rejoin is a reconstruction.

| Key | Source (as printed) | URL (rejoined) | Use (verbatim) |
|---|---|---|---|
| `[E1]` | City of Cape Town - General and Supplementary valuations | https://www.capetown.gov.za/family-and-home/residential-property-and-houses/property-valuations/general-and-supplementary-valuations | "GV2025 timing, roll status, comparable-sale evidence guidance." |
| `[E2]` | City of Cape Town - Objecting to your property valuation | https://www.capetown.gov.za/city-connect/claim-or-dispute/contest-a-property-valuation/objecting-to-your-property-valuation/ | "Objection evidence, official process and supporting-document expectations." |
| `[E3]` | City of Cape Town - City Map and Zoning Viewer | https://www.capetown.gov.za/work-and-business/planning-portal/regulations-and-legislations/online-zoning-viewer/ | "Current zoning naming, official extract caveat, data/source conditions." |
| `[E4]` | City of Cape Town - Development Management Scheme | https://www.capetown.gov.za/work-and-business/planning-portal/regulations-and-legislations/the-city-of-cape-town-s-development-management-scheme/ | "DMS role, primary/consent use framing." |
| `[E5]` | Lightstone Property Toolkit | https://www.lightstoneproperty.co.za/PropertyToolkit.aspx | "Competitor reports, map search, comps, exports, risk and sectional products." |
| `[E6]` | Lightstone Toolkit signup/pricing | https://toolkit.lightstoneproperty.co.za/content/login/NewRegister.aspx | "Current public subscription/per-report pricing and packaging." |
| `[E7]` | Lightstone Commercial Property Toolkit / once-off reports | https://www.lightstoneproperty.co.za/Commercial-Property-Toolkit.aspx | "Commercial report categories and positioning." |
| `[E8]` | Lexis WinDeed Property Report | https://www.windeed.co.za/features/windeed-property-report/ | "Deeds, ownership, comps, pending registration and municipal valuation coverage." |

`[E7]` is registered here but is not cited by key anywhere in the extracted body text (see §6 item 15).

### 2.18 Closing statement (page 20)

#### CFB-111 — "Bottom line"

> Stated (verbatim): "Build the money engine around what Capewise already does unusually well: connect a real parcel to municipal value, rates, planning rights, spatial constraints and evidence. Add checkout, entitlements and reporting before adding more screens. Then make zoning/development feasibility the premium wedge, and use monitoring + collaboration to turn one-off property questions into recurring subscriptions."

## 3. Pricing and tier statements (`CFB-P##`)

Every price, tier, and monetisation figure printed in the PDF, quoted verbatim. **No customer or
pilot evidence is stated anywhere in this document for any price** — the PDF's own §13.1 lists
willingness-to-pay questions "before major builds", and its guardrail says to "Use pilot contracts to
learn willingness-to-pay", so every CapeWise price below is labelled **HYPOTHESIS (unvalidated)**.
The two competitor-price items (CFB-P01, CFB-P15) are labelled as source-cited external observations
instead, because the PDF cites public competitor pages for them ([E5],[E6]); they are still not
customer evidence and not CapeWise prices.

Tier-composition statements that carry no price cell are mirrored in place rather than given
duplicate IDs: §8 entitlements (CFB-070), §9.1 bundle (CFB-076), and each §4 `MONETISATION` line
without a figure (CFB-038, CFB-040, CFB-041, CFB-043, CFB-044, CFB-045, CFB-046).

| CFB-P ID | Printed at | Statement (verbatim) | Label |
|---|---|---|---|
| CFB-P01 | §2.3 (p.5) | "Its current signup page lists a Residential Toolkit at R770/month and a Super User package at R1,995/month before VAT, plus additional per-report charges. [E5,E6]" | SOURCE-CITED EXTERNAL OBSERVATION ([E5],[E6]) — competitor pricing, not a CapeWise price; not customer evidence |
| CFB-P02 | §4 `REV-01` MONETISATION (p.7) | "R149-R499 basic dossier; specialist packs higher; monthly allowance in Pro" | HYPOTHESIS (unvalidated) |
| CFB-P03 | §4 `REV-03` MONETISATION (p.7) | "R499 residential / R999-R1,499 commercial working hypothesis; Pro allowance" | HYPOTHESIS (unvalidated) — the PDF's own wording is "working hypothesis" |
| CFB-P04 | §4 `REV-06` MONETISATION (p.7) | "Developer tier R2,999/mo working hypothesis; project credits" | HYPOTHESIS (unvalidated) — the PDF's own wording is "working hypothesis" |
| CFB-P05 | §8 preamble (p.11) | "The prior roadmap proposed Free, R999 Professional, R2,999 Developer and R15,000+ Enterprise tiers. Those numbers remain useful as pricing hypotheses, not facts." | HYPOTHESIS (unvalidated) — restatement of the prior roadmap's tiers, explicitly downgraded by the source |
| CFB-P06 | §8 package table, row "Free Explorer" (p.11) | "R0" | HYPOTHESIS (unvalidated) |
| CFB-P07 | §8 package table, row "Professional Analyst" (p.11) | "~R999/mo hypothesis" | HYPOTHESIS (unvalidated) |
| CFB-P08 | §8 package table, row "Developer / Planner" (p.11) | "~R2,999/mo hypothesis" | HYPOTHESIS (unvalidated) |
| CFB-P09 | §8 package table, row "Team / Agency" (p.11) | "~R5k-R12k/mo hypothesis" | HYPOTHESIS (unvalidated) |
| CFB-P10 | §8 package table, row "Enterprise / API" (p.11) | "R15k+/mo or annual contract" | HYPOTHESIS (unvalidated) — the printed cell carries no "hypothesis" suffix, unlike rows 2–4 |
| CFB-P11 | §8.1, "Basic property intelligence dossier" (p.11) | "R149-R299 hypothesis" | HYPOTHESIS (unvalidated) |
| CFB-P12 | §8.1, "Valuation dispute / revaluation evidence pack" (p.11) | "R499-R1,499 hypothesis" | HYPOTHESIS (unvalidated) |
| CFB-P13 | §8.1, "Development capacity report" (p.11) | "R499-R1,999 hypothesis" | HYPOTHESIS (unvalidated) |
| CFB-P14 | §8.1, "Portfolio batch" (p.11) | "Quote / credits" | HYPOTHESIS (unvalidated) — no figure stated in source |
| CFB-P15 | §8 "Pricing caution" (p.11) | "Lightstone’s current public pages list a R770/month residential Standard subscription, R1,995/month Super User package, R175 automated valuation report and multiple low-cost deeds/transfer reports." | SOURCE-CITED EXTERNAL OBSERVATION ([E5],[E6]) — competitor pricing, not a CapeWise price; not customer evidence |

Conflicting restatements of the same figure (CFB-P11 vs CFB-P02, CFB-P12 vs CFB-P03, CFB-P01 vs
CFB-P15) are catalogued in §6 items 9–11 and are **not** reconciled here.

## 4. Sequence as stated

| Order | Phase (verbatim) | Items named in the phase cell | Stated dependencies | Stated exit signal |
|---|---|---|---|---|
| 1 | `Phase 0 - Commercial trust gate` | "P0 auth/statutory/CRS issues", "zoning nomenclature", "dossier evidence/provenance", "billing foundation, entitlements and funnel events" | None stated beyond "Indicative sequencing follows dependencies rather than a fixed sprint promise" (CFB-077) | "Trustworthy checkout + measurable funnel" |
| 2 | `Phase 1 - First cash wedge` | Due Diligence Dossier, valuation dispute/revaluation pack, public parcel teaser, rates/valuation calculator, one-off checkout, watchlist limits | CFB-078 exit must precede? Not stated. | "First paid reports + Pro trials" |
| 3 | `Phase 2 - Professional subscription` | CMA workbench, branded client reports, alerts/digests, project templates, team seats, sectional title resolution pilot | None stated beyond sequence position. | "Repeat usage + Professional MRR" |
| 4 | `Phase 3 - Developer / Planner tier` | Zoning capacity report, 3D massing/yield, site assembly, planning pack assistant, risk/infrastructure feasibility | `REV-06` DEPENDENCIES state "REV-02 zoning engine"; matrix Decision for `REV-06` is "After zoning engine trust" | "High-ARPU subscriptions + team seats" |
| 5 | `Phase 4 - Enterprise / programmable intelligence` | Bulk portfolio screening, API keys, MCP, SSO/audit, private layers, scheduled monitoring/webhooks, SLA/backup evidence | Matrix Decisions: `ENT-01` "After contracts/usage controls"; `ENT-02/03` "Auth, scopes, metering first" | "Enterprise ARR + integration moat" |

Cross-cutting sequencing statements made elsewhere in the PDF: `COM-01`/`COM-02` are marked
"P0 GATE" (CFB-027/CFB-028); the matrix preamble states "“Gate” items override score because other
revenue cannot operate safely without them" (CFB-073); CFB-020 states "Do not launch checkout first
and “fix trust later.”"; CFB-083 requires monetising existing capability before frontier breadth.

No ARR, MRR value, or revenue target is printed in any phase cell — unlike the prior roadmap, which
states ARR milestones. The blueprint's only revenue-adjacent figures are the prices in §3 above.

## 5. TBD (not stated in source)

- Target values, baselines, thresholds or owners for any metric in CFB-103 (definitions only).
- Any ARR/MRR/revenue figure, CAC target, margin assumption, or unit economics. §1.1 and §8 mention
  "Protects gross margin" but print no cost figures.
- Sprint definition and any engineering effort estimate; phase windows are "planning assumptions"
  to be "revised after sizing against the current branch" (CFB-077) — no sizing is provided.
- Definition of "Now" in `Phase 0 - Commercial trust gate` (the only date in the document is the
  cover date "7 October 2026"; the PDF does not tie "Now" to it).
- Whether phases may overlap, and whether `Phase 4` ("6-12 months") begins where `Phase 3`
  ("~14-24 weeks") ends — the unit switch is not addressed.
- `IMP-005`, `IMP-006`, `IMP-021` — cited as `REV-01` dependencies (CFB-037); no `IMP-##` item is
  defined anywhere in this PDF.
- `MOAT-##` as a family: only `MOAT-01` appears; no definition, buyer, or dependencies (CFB-075).
- Per-item component scores behind the matrix totals: the six weights are printed (CFB-073) but no
  item's component breakdown is.
- Which of `GROW-01` or `GROW-02` the score 79, and which of `ENT-02`/`ENT-03` the score 76, apply to
  individually (compound rows).
- Owner/team assignments, hiring, infrastructure cost, support model, or procurement lead times.
- Any named customer, interview, pilot, or willingness-to-pay result. All prices remain hypotheses.
- Data-licence terms and per-source cost for the deeds/sectional/pending-transfer data that
  `REV-05`, `REV-07` and CFB-100 depend on.
- The status vocabulary "MISSING" and the priority vocabulary "GATE"/"P0"–"P3" are used but never
  defined (the legend at CFB-107 defines only CURRENT, PARTIAL, PLANNED, NEW).
- No mapping is printed between §12 deferrals and the IDs they supersede, or between the p.3
  top-priorities rows and the `COM/REV/GROW` IDs.

## 6. Internal inconsistencies in the source

All items below are citable to printed pages in the same document. They are recorded, not resolved.

1. **Contents numbering vs body numbering (p.2 vs pp.4–16).** The contents lists twelve numbered
   sections beginning "1. Executive decision". The body prints "Executive decision" **unnumbered**
   and then numbers the evidence section "1. Evidence base and current commercial reality" through
   "13. Measurement framework" — thirteen numbered sections. Every contents item from the sixth
   onward is therefore one lower than the matching body number. The body's "6. Retention and
   workflow features" and "7. Enterprise and API features" have no separate contents entries; the
   contents entry "7. Professional, developer and enterprise packaging" is not a body heading at all.
2. **Appendix titles and count (p.2 vs pp.17–19).** Contents lists two appendices: "Appendix A.
   Feature catalogue" and "Appendix B. Sources and research notes". The body has three: "Appendix A.
   Master feature catalogue", "Appendix B. Reconciliation with the prior Commercial Feature Roadmap",
   and "Appendix C. Source register". The sources are in Appendix C, which the contents does not
   list, and no section titled "Sources and research notes" exists.
3. **One feature, four different status strings — `COM-01`.** "NEW / GATE" (p.3 table row 1),
   "MISSING" (p.6 §3), "NEW / missing" (p.17 Appendix A.1), and "NEW" (p.12 matrix). §1.1 (p.4) also
   records the Billing baseline as "MISSING". The document never states which is authoritative.
4. **"MISSING" is undefined in the document's own legend.** The legend (CFB-107, p.18) defines
   CURRENT, PARTIAL, PLANNED and NEW only, yet §3, §4 (`REV-05`, `REV-07`) and Appendix A use
   "MISSING"/"PLANNED / MISSING". "GATE" (p.6, p.12) is likewise never defined.
5. **Impact scale is not ordinal or consistent (p.14).** The risk register uses "High", "Medium",
   "Medium/High" (`RISK-08`) and "Severe" (`RISK-04`) with no defined scale, so severity cannot be
   ranked or compared across `RISK-01`–`RISK-10`.
6. **Priority column mixes two vocabularies.** §3 prints "P0 GATE" for `COM-01`/`COM-02`; the §9
   matrix prints "GATE" for `COM-01` with no P-level; Appendix A prints "P0" for both. The matrix
   column therefore contains GATE/P1/P2/P3 while Appendix A uses P0/P1/P2/P3 for the same IDs.
7. **A declared gate is scored nowhere.** §3 marks `COM-02` "P0 GATE" and the matrix preamble states
   "“Gate” items override score" (CFB-073), but `COM-02` has no matrix row and no score. `COM-03`–
   `COM-08`, `GROW-03/04/06/07/08`, `RET-02`–`RET-06`, `ENT-04`–`ENT-06` and `REV-08` also have no
   matrix row, so the document's only scored model covers 18 of the 39 feature IDs
   (`COM`+`REV`+`GROW`+`RET`+`ENT`+`MOAT`) that Appendix A and the feature sections catalogue.
8. **`MOAT-01` is promised with a score but absent from the catalogue (p.12 vs pp.17–18).** It
   appears only as a matrix row (P2, score 78, "Needs source-change pipeline"); it is not in
   Appendix A, has no specification section, and is not in the p.3 priorities table.
9. **`REV-08` is catalogued but unscored (p.8, p.17 vs p.12).** It is specified in §4 and given
   Status "PARTIAL/PLANNED", Commercial role "Developer", Priority "P2" in Appendix A, but has no
   matrix row — while items Appendix A
   rates P2 (`REV-09` is P3, `RET-03`/`RET-05`/`RET-06` P2) appear there.
10. **Conflicting price for the same artifact — basic dossier.** §4 `REV-01` prints "R149-R499 basic
    dossier" (CFB-P02, p.7); §8.1 prints "Basic property intelligence dossier R149-R299 hypothesis"
    (CFB-P11, p.11). Same lower bound, different upper bound (R499 vs R299).
11. **Restructured price for the same artifact — valuation pack.** §4 `REV-03` prints "R499
    residential / R999-R1,499 commercial" (CFB-P03); §8.1 prints "R499-R1,499 hypothesis" (CFB-P12).
    The R999 commercial floor disappears in the restatement; the PDF does not reconcile them.
12. **Conflicting competitor price description — Lightstone.** §2.3 (p.5) says "a Residential Toolkit
    at R770/month and a Super User package at R1,995/month **before VAT**" (CFB-P01); §8's Pricing
    caution (p.11) says "a R770/month residential **Standard subscription**, R1,995/month Super User
    package, R175 automated valuation report" (CFB-P15) with no VAT qualifier and a product name that
    does not match the first. Both cite [E5,E6]. Additionally the matrix's compound `ENT-02/03` row
    prints a single status "PARTIAL" that matches neither §7 status ("NEW commercial layer on existing
    APIs", "CURRENT surface -> HARDEN") nor Appendix A's ("NEW layer", "CURRENT surface").
13. **Duplicate ID namespace against the sibling document.** This blueprint's `REV-01`–`REV-10` are
    different features from the `REV-01`–`REV-06` in the prior roadmap mirrored at
    `docs/specifications/09-COMMERCIAL-FEATURE-ROADMAP.md`, and Appendix B refers to the older ones
    as "Old REV-01"…"Old REV-06" without ever assigning them new identifiers. By title (INFERENCE —
    the PDF prints no mapping table): old `REV-01` GV2025 objection → blueprint `REV-03`; old
    `REV-02` 3D massing → blueprint `REV-06`; old `REV-03` sectional title → blueprint `REV-05`; old
    `REV-04` site assembly → blueprint `REV-07`; old `REV-05` pending conveyancing → deferred
    (CFB-100, no ID); old `REV-06` MCP server → blueprint `ENT-03`. A bare "`REV-06`" citation is
    therefore ambiguous across the two mirrors (roadmap `REV-06` = Outbound MCP Server; blueprint
    `REV-06` = 3D zoning massing).
14. **Undefined inbound references.** `REV-01` DEPENDENCIES cite "IMP-005/006/021" (p.7); no `IMP-`
    prefixed item is defined in this document, and the prior roadmap used a different undefined
    `IMP-001`.
15. **Claimed reconciliation with no corresponding row, and an uncited source.** Appendix C's `[P7]`
    entry (p.20) states the prior roadmap's "tier pricing, REV-01..06, **PLG wedges** and **ARR
    ambitions**" were "Reconciled rather than accepted verbatim", but Appendix B contains no row for
    the PLG wedges and no row for the ARR milestones, and no ARR figure appears anywhere in this
    blueprint. Separately, `[E7]` is registered in the source register (p.20) but is not cited by
    key in the body text.
16. **Top-priorities table rows bundle two IDs each.** Row 1 "Commercial billing + entitlements"
    covers `COM-01` and `COM-02`; row 10 "Enterprise API + MCP with metering" covers `ENT-02` and
    `ENT-03`; row 5 bundles `GROW-05` with a "portfolio monitor" that matches no printed ID (Appendix
    A calls the nearest item `GROW-06` "Portfolio digest" and gives it **P2**, while row 5 is labelled
    P1). The table has no ID column, so the priorities cannot be attributed per ID — column
    attribution ambiguous.
17. **Priority is not monotone in score.** The matrix gives `REV-06` score 84 at P2 while `GROW-05`
    (80), `GROW-01/02` (79), `COM-01` (78), `RET-01` (72), `REV-04` (74) and `REV-05` (74) sit at
    P1/P2/GATE; `MOAT-01` (78) and `COM-01` (78) share a score at different priorities. The preamble
    states only that "“Gate” items override score", which does not explain these pairs.
18. **Two brand spellings in one document.** "CapeWise" (e.g. p.1 thesis, p.5 table "CapeWise
    response", p.8 `REV-10`) and "Capewise" (p.2 executive decision, p.6 §3 preamble, p.9 §5
    preamble, p.11 §8 preamble, p.20 "Bottom line") are both used, and the PDF metadata title uses
    "Capewise".
19. **Tier names drift across four sections.** §8 calls the paid tiers "Free Explorer",
    "Professional Analyst", "Developer / Planner", "Team / Agency", "Enterprise / API"; §9.1 calls
    them "Free", "One-off", "Professional subscription", "Developer subscription", "Enterprise"; §10
    calls phases "Professional subscription" and "Developer / Planner tier"; §4 features reference a
    "Pro" allowance, "Pro/Team feature", "Developer/Enterprise tier" and "Team/Developer seats" — no
    tier is defined with a stable name across the document.
20. **Phase-window unit discontinuity (p.13).** `Phase 3` ends at "~14-24 weeks" and `Phase 4`
    starts at "6-12 months"; the PDF does not state whether these abut, and no other window switches
    unit. The only calendar date anywhere is the cover's "7 October 2026".

## 7. Extraction completeness

- **Pages read: 20 of 20** (complete document; running headers print "CAPWISE | 1" … "CAPWISE | 20"
  and the extraction carries `<<<PAGE n of 20>>>` markers for every page 1–20).
- **Page coverage of this mirror:**
  p.1 → CFB-001–003; p.2 → CFB-004–006; p.3 → CFB-007–008; p.4 → CFB-009–020; p.5 → CFB-021–025,
  CFB-P01; p.6 → CFB-026–035; p.7 → CFB-036–042 (partial), CFB-P02–P04; p.8 → CFB-042–046;
  p.9 → CFB-047–056; p.10 → CFB-057–068; p.11 → CFB-069–072, CFB-P05–P15; p.12 → CFB-073–076;
  p.13 → CFB-077–083; p.14 → CFB-084–094; p.15 → CFB-095–102; p.16 → CFB-103–104;
  p.17 → CFB-105; p.18 → CFB-106–107; p.19 → CFB-108, CFB-109 (`[P1]`–`[P6]`);
  p.20 → CFB-109 continued (`[P7]`–`[P8]`), CFB-110–111.
- **Method:** pypdf text extraction of a LibreOffice-produced PDF (producer "LibreOffice 25.2.3.2
  (X86_64)"), performed on 2026-10-08 from the pre-extracted file `.qa/scratch/blueprint.txt`
  (46,533 characters). The PDF itself was not re-opened during this import; no page images were
  rendered (poppler-utils is not installed on this host).
- **Could not be reconstructed / limits of the mirror:**
  - Table geometry: cell boundaries were inferred from reading order only. Every case that could not
    be attributed with confidence is flagged in place as "column attribution ambiguous" (§2 CFB-007,
    CFB-028, CFB-074, CFB-103, and §6 items 12 and 16).
  - Line-wrapping: wrapped sentences were rejoined with single spaces; hyphenated compounds and
    slash expressions are reproduced as they appeared. Any soft-hyphen artefacts introduced by
    LibreOffice would not be visible in the text layer.
  - Non-text content: the extraction is text-only. Charts, colours, icons, layout emphasis, tables
    rendered as graphics, and any embedded images are **not observable** from it and are therefore
    not mirrored — their absence cannot be asserted.
  - URLs were wrapped mid-path in the extraction and have been rejoined (CFB-110); the rejoin is a
    reconstruction, not verified against the rendered PDF.
  - No reconciliation performed against `docs/specifications/01…06`, `docs/planning/`, or the
    repository. The PDF's counts (45 screens / 99 endpoints / 57 capabilities, CFB-011), its
    "Verified 2026-10-07" source claims (CFB-109), and every "PDF-claimed status" are unverified
    claims inside this mirror.
- **Assigned stable IDs — 111 total, `CFB-001 … CFB-111`, contiguous with no gaps:**
  - CFB-001–008 front matter, executive decision, top-priorities table (8)
  - CFB-009–020 §1 evidence base, nine baseline areas, blockers, revenue gate (12)
  - CFB-021–025 §2 market reality check and capability table (5)
  - CFB-026–035 §3 preamble, `COM-01`–`COM-08`, architecture rule (10)
  - CFB-036–046 §4 preamble, `REV-01`–`REV-10` (11)
  - CFB-047–056 §5 preamble, `GROW-01`–`GROW-08`, conversion design (10)
  - CFB-057–062 `RET-01`–`RET-06` (6)
  - CFB-063–068 `ENT-01`–`ENT-06` (6)
  - CFB-069–072 §8 packaging (4)
  - CFB-073–076 §9 matrix preamble, matrix, `MOAT-01`, sell-first bundle (4)
  - CFB-077–083 §10 preamble, Phase 0–4, roadmap rule (7)
  - CFB-084–094 `RISK-01`–`RISK-10`, guardrails (11)
  - CFB-095–102 §12 eight deferrals (8)
  - CFB-103–104 §13 metrics and discovery questions (2)
  - CFB-105–107 Appendix A.1, A.2, status legend (3)
  - CFB-108 Appendix B reconciliation (1)
  - CFB-109–110 Appendix C project and external sources (2)
  - CFB-111 Bottom line (1)
- **Pricing/tier IDs — 15 total, `CFB-P01 … CFB-P15`, contiguous:** CFB-P01 competitor pricing (§2.3);
  CFB-P02–P04 §4 monetisation lines for `REV-01`/`REV-03`/`REV-06`; CFB-P05 §8 tier preamble;
  CFB-P06–P10 the five §8 package price cells; CFB-P11–P14 the four §8.1 one-off price cells;
  CFB-P15 the §8 Pricing caution competitor figures. Thirteen are labelled HYPOTHESIS (unvalidated);
  two (CFB-P01, CFB-P15) are labelled source-cited external observations. Zero are backed by
  customer evidence, because none is stated in the source.
- **Source-owned identifiers mirrored verbatim:** `COM-01`–`COM-08` (8), `REV-01`–`REV-10` (10),
  `GROW-01`–`GROW-08` (8), `RET-01`–`RET-06` (6), `ENT-01`–`ENT-06` (6), `RISK-01`–`RISK-10` (10),
  `MOAT-01` (1) = **49 defined source IDs** (39 feature IDs + 10 risk IDs); plus **3 undefined cited
  IDs** (`IMP-005`, `IMP-006`, `IMP-021`); plus the prior roadmap's `Old REV-01`–`Old REV-06`
  referenced in Appendix B (6, defined in the sibling document, not here); plus reference keys
  `[P1]`–`[P8]` (8) and `[E1]`–`[E8]` (8).
