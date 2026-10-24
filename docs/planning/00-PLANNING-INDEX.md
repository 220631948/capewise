<!--
FILE: docs/planning/00-PLANNING-INDEX.md
PURPOSE: Master navigation, ontology, status vocabulary, ID allocation, and governance entry point for the CapeWise Product & Engineering Planning System.
LAST-VERIFIED: 2026-10-16 (factual documentation and decision synchronization; no runtime acceptance)
AUTHORITY: High (Primary Planning Registry)
CHANGE NOTES:
  - 2026-10-16 (QDR-053): Synchronized actual buyer/continuation decisions and qualified historical claims; factual corrections only.
  - 2026-10-15 (PORTFOLIO-2026-10): Synchronized owner-approved R200 intent, evidence limits, portfolio ownership and conditional sequencing; no application dispatch approval.
  - 2026-10-14 (PRAR-X PermitWise Expansion Gate 1): Registered Domain 13 (Permitting & Land Use Feasibility,
    code `PERM`), Level A specifications `FEAT-PERM-001`..`004`, candidate ADRs `ADR-0017`..`0025`, Backlog items
    `PBI-026`..`035`, Technical enablers `ENAB-019`..`022`, Research spikes `RES-021`..`024`, and architectural
    conflicts `CONFLICT-012`..`016`.
  - 2026-10-08 (Task #27, commercial-import reconciliation): §5 now reserves the **mirror-owned identifier
    families** (`CFB-###`/`CFB-P##`, `CFR-###`/`CFR-P##`, `RM-###`, and the source-printed `COM-`/`REV-`/`GROW-`/
    `RET-`/`ENT-`/`RISK-`/`MOAT-`/`CF-`/`F1–F5` tags) as citable provenance only, never allocatable planning IDs,
    and records the two live namespace hazards — `REV-##` existing in two incompatible families and 2-digit mirror
    tags colliding visually with 3-digit planning families. §4 gained a mirror-source table pointing at
    `docs/specifications/07`, `08`, `09` with the standing `HYPOTHESIS`-only caveat. Ranges in §5 remain valid:
    `PBI-025`, `ENAB-018`, `RES-020`, `CONFLICT-011` all fall inside their reserved bands.
  - 2026-10-08: registered `MS-nn` and `CDG-nn` (owned by `10-DELIVERY-WAVES.md` §4–§5) and
    `CONFLICT-nnn` (owned by `01` §3) in the ID allocation table; `10` gained the PROPOSED 13-week
    commercial overlay, `15` gained `LATER` / `DEFERRED` horizons and a program-alignment rule that
    forbids milestones from pulling work absent from the queues.
-->

# CapeWise Product & Engineering Planning System

> **Status:** ACTIVE & AUTHORITATIVE  
> **Target System:** CapeWise Urban Property Intelligence (Western Cape & South Africa)  
> **Audience:** Product Managers, Staff Architects, Engineering Leads, Autonomous AI Implementation Agents  
> **Governing Standards:** [AGENTS.md](../../AGENTS.md) §11, §18; [docs/specifications/evidence/CONTRACT.md](../specifications/evidence/CONTRACT.md)

---

## 1. Executive Charter & Purpose

The CapeWise Planning System is an evidence-backed, durable operational registry designed to guide long-horizon development, commercialization, and architectural evolution of CapeWise.

CapeWise bridges three foundational pillars:
1. **Authoritative Spatial Cadastre:** High-precision parcel geometry, boundary coordinates, and Surveyor-General erf identification across the City of Cape Town and the Western Cape.
2. **Statutory Municipal Underwriting:** Canonical valuation and rates modeling (`coctFY2025()`), municipal rate-in-the-rand tariffs, property classifications, and statutory objection workflows (MPRA Section 49 / GV2025).
3. **Zoning & Development Potential:** Town planning rights, development parameters under the City of Cape Town Municipal Planning By-Law / Development Management Scheme (DMS 2015), floor space factors, building envelopes, height ceilings, and land assembly consolidation.

This directory (`docs/planning/`) establishes a single planning authority with dated evidence and unresolved conflicts. It reconciles high-altitude commercial aspirations with granular codebase forensics, statutory realities, and technical enablers.

> [!WARNING]
> **Backlog Presence Does Not Imply Commitment:**  
> Inclusion records a capability, requirement or candidate under evaluation; it does **not** by itself establish verified discovery, accepted architecture, a delivery commitment or immediate sprint allocation. Execution is strictly gated by delivery waves, technical prerequisites, and explicit human authorization.

---

## 2. Status Vocabulary & Evidence Ontology

To prevent status inflation and maintain uncompromising truth, all planning entities (Capabilities, Features, Backlog Items, Research Items) must use exactly one of the following ten standardized statuses:

| Status Tag | Strict Operational Definition | Required Evidence Standard |
|---|---|---|
| `CURRENT` | Fully implemented, active, and verifiable in production/local runtime code today. | Working UI, active API endpoint, and passing automated test or verified runtime trace. |
| `PARTIAL` | Partially implemented, prototyped, or stubbed in the codebase; workflows incomplete. | Source files exist in `src/` or `server.ts`, but lacking full auth, tests, or complete UX flow. |
| `PLANNED` | Formally specified, architected, and prioritized for upcoming execution waves. | Completed Level A or B specification, identified enablers, and mapped dependencies. |
| `PROPOSED` | Evaluated candidate capability; under strategic review, not yet approved or scheduled. | Documented problem statement and commercial hypothesis; awaiting architectural triage. |
| `RESEARCH_REQUIRED` | Cannot be specified or built due to legal, statutory, data licensing, or technical unknowns. | Blocked on a designated research item (`RES-xxx`) in the Research Backlog. |
| `INFERRED` | Deduced from secondary documentation, conversational history, or legacy mockups. | Must be re-validated against current codebase forensics before reclassification. |
| `BLOCKED` | Work is halted due to a hard technical prerequisite, broken upstream dependency, or regulatory block. | Explicit link to blocking issue, PR, data source outage, or missing infrastructure enabler. |
| `DEFERRED` | Evaluated and deliberately postponed to distant delivery waves (Wave 4+). | Explicit decision rationale documented in the Decision Register (`DEC-xxx`). |
| `REJECTED` | Evaluated and discarded due to commercial invalidity, legal risk, or architectural misalignment. | Documented rationale in `11-RISK-ASSUMPTION-DECISION-REGISTER.md`. |
| `TBD` | Temporary placeholder for a specific unquantified parameter, metric, or boundary condition. | Must include owner and targeted resolution milestone. |

**Historical-label convention:** A retained `CURRENT` label qualified as historical/not reverified records an earlier implementation assessment only; it is not a current classification under this table and must not be counted as current release assurance. Preserve its dated evidence and disclose present gaps. New/current assessments still require the evidence standard above. Documents 02 and 06 use this explicit qualifier rather than weakening the canonical CURRENT definition.

---

## 3. Source-of-Truth Hierarchy

When sources conflict or requirements diverge, decisions must strictly follow this authoritative hierarchy:

```
┌────────────────────────────────────────────────────────┐
│  Tier 1: Statutory & Municipal Regulatory Authority    │
│  CoCT DMS 2015 · MPRA Act 6 of 2004 · POPIA Act 4 2013 │
└───────────────────────────┬────────────────────────────┘
                            │
┌───────────────────────────▼────────────────────────────┐
│  Tier 2: Production Runtime Reality & Forensic Code    │
│  src/ · server.ts · docs/specifications/evidence/      │
└───────────────────────────┬────────────────────────────┘
                            │
┌───────────────────────────▼────────────────────────────┐
│  Tier 3: Core Specification Suite (2026-10-07)         │
│  01-PRODUCT through 06-IMPLEMENTATION-PLAN.md          │
└───────────────────────────┬────────────────────────────┘
                            │
┌───────────────────────────▼────────────────────────────┐
│  Tier 4: Commercial Strategy Blueprint & Decision Rep. │
│  Capewise Commercial Blueprint · Report 2026-10-07     │
└───────────────────────────┬────────────────────────────┘
                            │
┌───────────────────────────▼────────────────────────────┐
│  Tier 5: Prior Commercial Roadmap & Legacy Dossiers    │
│  CapeWise_Commercial_Feature_Roadmap.pdf · Exports     │
└────────────────────────────────────────────────────────┘
```

1. **Statutory & Municipal Law (Tier 1):** South African national statutes and municipal bylaws overrule all internal product designs. Formulas must strictly follow canonical rates (`SpatialComputationService.coctFY2025()`) and DMS 2015 tables.
2. **Production Runtime Code (Tier 2):** Probed code forensics in `src/` and `server.ts` represent actual operational truth over theoretical documentation claims.
3. **Formal Specification Spine (Tier 3):** The six core specifications in `docs/specifications/` define authoritative product and technical baselines.
4. **Commercial Strategy Blueprints (Tier 4):** Reconciles commercial hypotheses against operational capabilities and statutory windows.
5. **Prior Roadmaps & Historical Dossiers (Tier 5):** Strategic ideation and historical background; low authority for implementation state.

---

## 4. Master Document Map

The planning suite is organized into modular, purpose-specific registries:

| File | Document Title | Primary Purpose & Contents |
|---|---|---|
| [`00-PLANNING-INDEX.md`](00-PLANNING-INDEX.md) | Planning System Master Index | Entry point, ontology, hierarchy, ID registry, governance workflow. |
| [`01-EVIDENCE-AND-SOURCE-REGISTER.md`](01-EVIDENCE-AND-SOURCE-REGISTER.md) | Evidence & Source Register | Comprehensive audit of all documents, code forensics, and conflict resolutions. |
| [`02-CURRENT-CAPABILITY-MATRIX.md`](02-CURRENT-CAPABILITY-MATRIX.md) | Current Capability Matrix | Forensic evaluation of existing CapeWise functionality (`CAP-001`+). |
| [`03-FEATURE-PORTFOLIO.md`](03-FEATURE-PORTFOLIO.md) | Master Feature Portfolio | Domain-organized capability catalogue (`FEAT-001`+) across 12 product domains. |
| [`04-COMMERCIAL-FEATURE-PORTFOLIO.md`](04-COMMERCIAL-FEATURE-PORTFOLIO.md) | Commercial Feature Portfolio | Monetization mechanisms, buyer personas, willing-to-pay hypotheses, packaging. |
| [`05-PRODUCT-BACKLOG.md`](05-PRODUCT-BACKLOG.md) | Actionable Product Backlog | Ranked backlog items (`PBI-001`+), multi-dimensional prioritization scores. |
| [`06-TECHNICAL-ENABLER-BACKLOG.md`](06-TECHNICAL-ENABLER-BACKLOG.md) | Technical Enabler Backlog | Architecture, security, billing, jobs, test infrastructure (`ENAB-001`+). |
| [`07-RESEARCH-VALIDATION-BACKLOG.md`](07-RESEARCH-VALIDATION-BACKLOG.md) | Research & Validation Backlog | Legal, statutory, data, and market research questions (`RES-001`+). |
| [`08-DATA-AND-LICENSING-BACKLOG.md`](08-DATA-AND-LICENSING-BACKLOG.md) | Data & Licensing Backlog | Data provider catalog, commercial usage rights, freshness, fallbacks (`DATA-001`+). |
| [`09-DEPENDENCY-MAP.md`](09-DEPENDENCY-MAP.md) | System Dependency Map | Critical path diagrams, Mermaid dependency graphs, cross-domain blockers. |
| [`10-DELIVERY-WAVES.md`](10-DELIVERY-WAVES.md) | Long-Horizon Delivery Waves | Strategic execution sequence across Waves 0 through 7. |
| [`11-RISK-ASSUMPTION-DECISION-REGISTER.md`](11-RISK-ASSUMPTION-DECISION-REGISTER.md) | Risk, Assumption & Decision Register | `RISK-xxx`, `ASM-xxx`, `DEC-xxx`, and Open Questions (`OQ-xxx`). |
| [`12-QUALITY-GATES.md`](12-QUALITY-GATES.md) | Quality Gates & Delivery Standards | 15 mandatory verification gates, Definition of Ready, Definition of Done. |
| [`13-TRACEABILITY-MATRIX.md`](13-TRACEABILITY-MATRIX.md) | End-to-End Traceability Matrix | Bidirectional traceability: Goals → Requirements → Features → Backlog → Waves. §2–§7 additionally carry the **full commercial-import crosswalk** (185 mirror items, each exactly once). |
| [`14-SPECIFICATION-UPDATE-REGISTER.md`](14-SPECIFICATION-UPDATE-REGISTER.md) | Specification Update Register | Formal amendment queue (`SPEC-UPDATE-xxx`) for the core 01–06 specs, plus §3 citation corrections against the mirrors. |
| [`15-NEXT-WORK-QUEUE.md`](15-NEXT-WORK-QUEUE.md) | Next Work Queue | Immediate operational triage: `NOW READY`, `NEXT`, `RESEARCH FIRST`, `BLOCKED`, `LATER`, `DEFERRED`. |

**Commercial PDF mirrors (imported artifacts, not planning documents).** Their registered source rows live in
`01-EVIDENCE-AND-SOURCE-REGISTER.md` §2.D; the item-level reconciliation lives in `13-TRACEABILITY-MATRIX.md` §2–§7.

| Source | Mirror path | What it is |
|---|---|---|
| `SRC-025` | `docs/specifications/07-COMMERCIAL-FEATURE-BLUEPRINT.md` | Commercial Feature Blueprint 2026 (20 pp) — `CFB-001…111`, 49 source product IDs, 100-pt matrix, Phase 0–4. |
| `SRC-026` | `docs/specifications/08-COMMERCIAL-FEATURE-REPORT-2026-10-07.md` | "Missing & recommended app features" decision report (29 pp) — `CFR-001…116` + 31 `CFR-P` pricing rows, `CF-01…20`, foundations `F1–F5`, phases 0–4. |
| `SRC-027` | `docs/specifications/09-COMMERCIAL-FEATURE-ROADMAP.md` | Prior Commercial Feature Roadmap (3 pp) — `RM-001…020`, source `REV-01…06`. |

All three are Tier 4/5 **business-proposal input, NOT engineering fact**; every price, revenue, TAM, conversion and
fee figure in them is **`HYPOTHESIS (unvalidated)` as printed** and may not be restated as a planning number
(`01` §2.D mirror rule). None may be used to label any capability `CURRENT`.

---

## 5. Standardized Identifier Allocation Table

To prevent ID collisions across documents and tooling, the following identifier ranges are permanently reserved:

| ID Family | Owner Document | Typical Range | Description / Entity Type |
|---|---|---|---|
| `SRC-nnn` | `01-EVIDENCE-AND-SOURCE-REGISTER.md` | `001–099` | Source documents, code repositories, statutes, and datasets. |
| `CAP-nnn` | `02-CURRENT-CAPABILITY-MATRIX.md` | `001–199` | Probed system capabilities verified in runtime code. |
| `FEAT-dom-nnn` | `03-FEATURE-PORTFOLIO.md` | `001–299` | High-level product and commercial features (domain-prefixed). |
| `PBI-nnn` | `05-PRODUCT-BACKLOG.md` | `001–499` | Actionable product backlog items and user stories. |
| `ENAB-nnn` | `06-TECHNICAL-ENABLER-BACKLOG.md` | `001–199` | Architectural, infrastructural, and security technical enablers. |
| `RES-nnn` | `07-RESEARCH-VALIDATION-BACKLOG.md` | `001–099` | Formal research, validation, and discovery spikes. |
| `DATA-nnn` | `08-DATA-AND-LICENSING-BACKLOG.md` | `001–099` | External data feeds, municipal layers, and licensing assets. |
| `WAVE-n` | `10-DELIVERY-WAVES.md` | `0–7` | Long-horizon strategic delivery waves. |
| `MS-nn` | `10-DELIVERY-WAVES.md` §4 | `01–13` | 13-week commercial execution **milestones** (`PROPOSED` sequencing overlay; re-uses existing `PBI-`/`ENAB-`/`FEAT-` IDs, never mints feature IDs). |
| `CDG-nn` | `10-DELIVERY-WAVES.md` §5 | `01–03` | Commercial decision gates (Day-30/60/90 stop-or-continue reviews). Distinct from the technical `GATE-nn` controls in `12`. |
| `CONFLICT-nnn` | `01-EVIDENCE-AND-SOURCE-REGISTER.md` §3 | `001–099` | Source-vs-source or source-vs-code discrepancies, with the adopted side and the reason. |
| `RISK-nnn` | `11-RISK-ASSUMPTION-DECISION-REGISTER.md` | `001–099` | Formal technical, commercial, legal, or data risks. |
| `ASM-nnn` | `11-RISK-ASSUMPTION-DECISION-REGISTER.md` | `001–099` | Documented planning assumptions requiring validation. |
| `DEC-nnn` | `11-RISK-ASSUMPTION-DECISION-REGISTER.md` | `001–099` | Architectural, product, and commercial decisions. |
| `OQ-nnn` | `11-RISK-ASSUMPTION-DECISION-REGISTER.md` | `001–099` | Open strategic, operational, or legal questions. |
| `GATE-nn` | `12-QUALITY-GATES.md` | `01–15` | Mandatory quality and compliance verification gates. |
| `SPEC-UPDATE-nnn` | `14-SPECIFICATION-UPDATE-REGISTER.md` | `001–099` | Formal proposed amendments to the core specification suite. |

**Mirror-owned identifiers — reserved, never authoring-side (added 2026-10-08, Task #27).**
The three commercial PDF mirrors imported into `docs/specifications/` each mint their **own** identifier families.
These are **citable provenance tags, not planning IDs**. A planning row may reference one only together with its
`SRC-` source (`CONFLICT-008` standing rule; `SPEC-UPDATE-012` proposes the same guard for the spec spine):

| Mirror Family | Source | Kind | Status in planning |
|---|---|---|---|
| `CFB-###`, `CFB-P##` | `SRC-025` → `docs/specifications/07-COMMERCIAL-FEATURE-BLUEPRINT.md` | Mirror rows / pricing rows | Never allocated as planning IDs |
| `COM-##`, `REV-##`, `GROW-##`, `RET-##`, `ENT-##`, `RISK-##`, `MOAT-##` | `SRC-025` | Source-printed product & risk tags (2-digit) | Cite-with-`SRC-` only |
| `CFR-###`, `CFR-P##` (incl. `CFR-P22a`) | `SRC-026` → `docs/specifications/08-COMMERCIAL-FEATURE-REPORT-2026-10-07.md` | Mirror items / pricing rows | Never allocated as planning IDs |
| `CF-##`, `F1`…`F5` | `SRC-026` | Source-printed recommendation & foundation tags | Cite-with-`SRC-` only |
| `RM-###` | `SRC-027` → `docs/specifications/09-COMMERCIAL-FEATURE-ROADMAP.md` | Mirror rows | Never allocated as planning IDs |

> **Two live namespace hazards, recorded not repaired** (`CONFLICT-010` items 4 and 5):
> (a) **`REV-##` exists in two incompatible families** — `SRC-025` defines `REV-01`…`REV-10` and `SRC-027` defines a
> *different* `REV-01`…`REV-06` (`07:223`, `09:57`). A bare `REV-0n` in any planning row is ambiguous.
> (b) **2-digit mirror tags are not the 3-digit planning families**: mirror `RISK-01`…`RISK-10` ≠ `RISK-001`…`RISK-008`
> (`11` §1), and mirror `ENT-01`…`ENT-06` ≠ `FEAT-ENT-001` (`03` §10). `04` §2 additionally uses `COM-01`…`COM-06`
> as local role labels unrelated to `SRC-025`'s `COM-##`.
> Every commercial figure in these mirrors is **`HYPOTHESIS (unvalidated)` as printed** and may not be promoted into
> a planning row without its label. Crosswalk of all 185 mirror items: `13-TRACEABILITY-MATRIX.md` §2–§7.

---

## 6. Relationship Between Planning Artifacts

Understanding the lifecycle separation between planning artifacts is essential for operational sanity:

```
┌────────────────────────────────────────────────────────┐
│  Commercial Strategy & Market Whitespace Discovery     │
│  (Identifies market problems, willingness to pay)      │
└───────────────────────────┬────────────────────────────┘
                            │
┌───────────────────────────▼────────────────────────────┐
│  Feature Portfolio (docs/planning/03, 04)              │
│  (Master catalogue of capabilities & commercial logic) │
└───────────────────────────┬────────────────────────────┘
                            │
┌───────────────────────────▼────────────────────────────┐
│  Feature Specifications (docs/features/<domain>/)      │
│  (Level A Implementation-Ready, Level B Briefs, C)    │
└───────────────────────────┬────────────────────────────┘
                            │
┌───────────────────────────▼────────────────────────────┐
│  Product & Enabler Backlog (docs/planning/05, 06)      │
│  (Atomic, ranked, dependency-linked work candidates)   │
└───────────────────────────┬────────────────────────────┘
                            │
┌───────────────────────────▼────────────────────────────┐
│  Implementation Plans (docs/plans/YYYY-MM-DD-*.md)     │
│  (Superpowers writing-plans: TDD, exact files, tests)  │
└───────────────────────────┬────────────────────────────┘
                            │
┌───────────────────────────▼────────────────────────────┐
│  Autonomous Implementation Execution                   │
│  (Zero-assumption, test-driven coding by agents)       │
└────────────────────────────────────────────────────────┘
```

- **Roadmap vs. Backlog:** The Roadmap (`10-DELIVERY-WAVES.md`) articulates strategic intent, horizon milestones, and multi-quarter value narratives. The Backlog (`05-PRODUCT-BACKLOG.md`) contains atomic, ranked, dependency-mapped work candidates ready for engineering intake.
- **Feature Specs vs. Implementation Plans:** A Feature Specification (`docs/features/`) answers *what* the system must do, *why*, and defines acceptance criteria. An Implementation Plan (`docs/plans/`) answers *how* an engineer or agent will write the code (exact file paths, failing test cases, minimal implementation, commit points).

---

## 7. Guidelines for Future Coding Agents

Autonomous agents interacting with this repository must adhere to the following execution protocol:

1. **Never Assume — Inspect First:** Before modifying code, read `02-CURRENT-CAPABILITY-MATRIX.md` to see what is already built. Re-inventing existing services is strictly forbidden.
2. **Consult the Next Work Queue:** Only work on items listed as `NOW READY` in [`15-NEXT-WORK-QUEUE.md`](15-NEXT-WORK-QUEUE.md).
3. **Verify Prerequisites:** Ensure all parent `ENAB-xxx` technical enablers and `DATA-xxx` datasets are in `CURRENT` or `VERIFIED` state.
4. **Demand an Implementation Plan:** Do not begin code edits without an approved plan in `docs/plans/` authored under the Superpowers `writing-plans` protocol.
5. **Comply with Quality Gates:** Every pull request or branch integration must satisfy all applicable gates in [`12-QUALITY-GATES.md`](12-QUALITY-GATES.md) before declaring completion.

---

## Portfolio reconciliation — 2026-10-15

The six-round interview (QDR-026–049) and exact Markdown authorization (QDR-050) govern this package, qualified by the current-task buyer answer QDR-060. Estate agents and registered planners/small consultancies remain research candidates; choose a first buyer only after discovery. QDR-060 supersedes QDR-059's separate-session selection for this documentation package; QDR-059 is retained as decision history. FEAT-COMM-002 owns the R200 total-payable source-brief hypothesis; its conditional plan remains preparation-only. Factual corrections and decision synchronization may proceed; new wedge features, expanded specifications and automation remain held until three genuine paid-and-delivered orders plus twelve logged conversations are evidenced. No current rates estimate, statutory clearance, certified valuation, mandatory MCP/AI, automatic subscription or public cryptographic promise. P0 trust/security retains precedence. Document 15 remains dispatch authority; no implementation, customer contact, operation or charging authority follows from documentation approval.

### Canonical ownership and allocations

- Reviewed cohort: 30 feature Markdown paths = 27 distinct canonical FEAT IDs + COM-01/REV-01 supporting briefs + one already-superseded FEAT-COLL-001 stage-validation brief. Registry-only features remain in Document 03; this cohort is not a count of every registry row.
- COMM-001 owns subscription/entitlement infrastructure; COMM-002 owns the concierge/transactional offer; REP-001 owns artifact orchestration, REP-002 integrity, PERM-004 its domain variant. No duplicate engine or new FEAT ID is created.
- PBI-039 is the numeric owner of the first R200 pilot (`PBI-R200` historical alias). RES-026 owns MCP research; RES-022 continues statutory-liability research. SRC-046/047/048 record actual intent, current source review and external research. SPEC-UPDATE-027 reconciles the inherited proposed 026 record without changing accepted ADRs.
- All existing numeric scores are retained as estimates; new pilot work remains unscored. Scope of approval is exactly the named 50 Markdown paths; product registry/specifications/ADRs/agent definitions are read-only, with proposed protected changes in Document 14.
- Classification crosswalk: documented/proposed/research-only describe evidence maturity, not a new dispatch enum. Code presence and historical CURRENT labels do not establish current end-to-end acceptance. [Document 03](03-FEATURE-PORTFOLIO.md) lists every reviewed canonical owner.

*End of Document 00 — Planning Index*
