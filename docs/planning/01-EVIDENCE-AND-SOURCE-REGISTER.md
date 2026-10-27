<!--
FILE: docs/planning/01-EVIDENCE-AND-SOURCE-REGISTER.md
PURPOSE: Authoritative inventory of all technical, statutory, commercial, and forensic evidence sources supporting CapeWise planning.
LAST-VERIFIED: 2026-10-27 (SRC-064 seed-pack registration for FEAT-SOL-001; no legal/runtime certification)
AUTHORITY: High (Forensic Audit & Evidence Verification)
CHANGE NOTES:
  - 2026-10-27 (FEAT-SOL-001): added `SRC-064` for the externally supplied `CapeWise_Solar_OSINT` v0.1 seed pack. Recorded as Tier 5 seed input with its provenance limits explicit; its third-party licence claims are not inherited and each dataset requires its own `DATA-*` review. No statutory or regulatory contract is promoted.
  - 2026-10-16 (QDR-060): Current-task arbitration keeps both buyer groups as research candidates; source-rights and professional-scope wording corrected. The 3 paid-delivery + 12 conversation gate remains; no launch or operation authorized.
  - 2026-10-16 (QDR-060 and source-rights correction): added SRC-054..SRC-056; resolved CONFLICT-023 for this package and CONFLICT-024's continuation gate; corrected the overbroad City resale and Planning Profession Act claims. Exact item/map permissions, professional-scope classification and legal clearance remain unresolved.
  - 2026-10-15 (PORTFOLIO-2026-10): Synchronized owner-approved R200 intent, evidence limits, portfolio ownership and conditional sequencing; no application dispatch approval.
  - 2026-10-14 (PERMITWISE-DOC-AUDIT): added §2.G (`SRC-041`..`SRC-045`) covering the two PermitWise delivery commits, test-gate reachability, persistence absence and founder-pack availability, and `CONFLICT-017`..`CONFLICT-021` (backlog-vs-queue ID drift, `ADR-0017` authorization mandate vs code, divergent duplicate DMS 2015 schedule, proposed audit paths vs established owners, and seed-brief reconciliation blocked by absent source files). Evidence quality for every new row is E1 static source inspection at HEAD `5eab8fc`; **no test, build, runtime or cloud probe was executed**, so nothing here certifies deployed behaviour. Full forensics: `docs/audits/PERMITWISE_EVIDENCE_DOSSIER.md`.
  - 2026-10-08 (Task #27, commercial-import reconciliation): §2.D rewritten so all three commercial PDF
    mirrors name their repository mirror path, their mirror-owned ID families with measured counts
    (`CFB-001…111` + `CFB-P##`, `CFR-001…116` + 31 `CFR-P` rows, `RM-001…020`), their authority class
    (business-proposal input, NOT engineering fact), their import date, and the verbatim `HYPOTHESIS`
    caveat. Three register facts were proven wrong against the mirrors and corrected: `SRC-027`'s
    "R490–R2,450/mo" tiers, its "2026-09" origin date, and `SRC-026`'s "Wave 0–3 / validates
    willingness-to-pay" description. `CONFLICT-008` narrowed — `RET-01…06` are now promoted into
    `PBI-` IDs and `MS-08` is no longer a placeholder; `GROW-`/`ENT-`/`MOAT-` held with per-row reasons.
    Added `CONFLICT-010` (eight recorded attribution/collision/dangling-ID defects, none adopted as fact)
    and `CONFLICT-011` (`DEC-006` marks a PSP decision APPROVED while `RES-005` is open — `RES-005`
    deliberately NOT resolved here).
  - 2026-10-08: added `CONFLICT-007` (two unvalidated revenue assertion sets on overlapping horizons)
    and `CONFLICT-008` (commercial-import IDs with no backlog representation, plus the `WAVE-3` →
    `ENAB-012` enabler-mapping discrepancy). Neither conflict was resolved by editing the asserted
    figures — both are recorded so neither side is silently rewritten.
-->

# Document 01 — Evidence & Source Register

> **Status:** ACTIVE & VERIFIED  
> **Master Index:** [00-PLANNING-INDEX.md](00-PLANNING-INDEX.md)  
> **Traceability Anchor:** All planning artifacts must cite sources registered in this document.

---

## 1. Evidence Hierarchy & Authority Classification

Sources are classified into four authoritative tiers:
- **Statutory Authority (Tier 1):** Official South African national statutes, municipal bylaws, gazetted valuation rolls, and privacy frameworks. Infallible legal boundary.
- **Forensic Repository Evidence (Tier 2):** Probed code, schemas, and live test results in `src/`, `server.ts`, and `docs/specifications/evidence/`. Absolute technical truth.
- **Specification Spine (Tier 3):** Canonical product requirements, architectural standards, and implementation plans in `docs/specifications/01`–`06`.
- **Commercial & Market Intelligence (Tier 4):** Strategic blueprints, roadmaps, customer persona interviews, and pricing hypotheses. Authority for market opportunity and prioritization; **not authority for implementation state**.

---

## 2. Master Source Registry

### A. Statutory & Municipal Regulatory Authorities

| Source ID | Title & Legal Instrument | Type | Date | Authority | Scope & Jurisdiction | Key Statutory Invariants |
|---|---|---|---|---|---|---|
| `SRC-001` | **CoCT Municipal Planning By-Law (MPBL) / Development Management Scheme (DMS 2015)** | Municipal By-Law | 2015 (Amended 2019/2024) | Tier 1 (Statutory) | City of Cape Town Metropolitan | Base zoning rights (SR1, GR1-6, GB1-7, MU1-2), floor space factors, setback rules, height restrictions, primary and consent uses. |
| `SRC-002` | **Local Government: Municipal Property Rates Act (MPRA Act 6 of 2004)** | National Statute | 2004 (Amended 2014) | Tier 1 (Statutory) | National / CoCT GV2025 Roll | Section 49 inspection notices, Section 50 objection rights, Section 78 supplementary valuation triggers, 45–60 day objection window. |
| `SRC-003` | **Protection of Personal Information Act (POPIA Act 4 of 2013)** | National Statute | In effect 2021 | Tier 1 (Statutory) | South Africa | Restrictions on processing personal identifiable information (PII). Natural person title deed owner names, identity numbers, and contact details must be scrubbed (`scrubParcelData`). |
| `SRC-004` | **Deeds Registries Act (Act 47 of 1937)** | National Statute | 1937 | Tier 1 (Statutory) | South Africa (Cape Town Deeds Office) | Land registration legal standard, title deed conveyancing, registered endorsements, servitudes, transfer history. |
| `SRC-005` | **Sectional Titles Schemes Management Act (STSMA Act 8 of 2011)** | National Statute | 2011 | Tier 1 (Statutory) | South Africa | Body corporate governance, Sectional Title Schemes, Participation Quotas (PQ), unit exclusive use areas, undivided share in common property. |

---

### B. Core Specification Spine (docs/specifications/)

| Source ID | Document Path & Title | Type | Date | Authority | Scope | Key Claims & Architectural Grounding |
|---|---|---|---|---|---|---|
| `SRC-006` | `docs/specifications/01-PRODUCT-REQUIREMENTS.md` | Formal PRD | 2026-10-07 | Tier 3 (Spec Spine) | Product Core | Defines 12 product goals (`PRD-GOAL-001`..`012`), 45 functional requirements (`PRD-FR-001`..`045`), 30 user stories, and strict non-goals. |
| `SRC-007` | `docs/specifications/02-TECHNICAL-REQUIREMENTS.md` | Formal TRD | 2026-10-07 | Tier 3 (Spec Spine) | Architecture & Tech | Defines Express + Vite SPA topology, auth model, GIS projection standard (EPSG:4326 interchange, EPSG:3857 render), performance budgets. |
| `SRC-008` | `docs/specifications/03-APP-FLOW.md` | Application Flows | 2026-10-07 | Tier 3 (Spec Spine) | User Workflows | Specifies 20 end-to-end user flows (`FLOW-001`..`FLOW-020`) from guest exploration to planning dossiers and team admin. |
| `SRC-009` | `docs/specifications/04-DESIGN-BRIEF.md` | UI/UX Design Brief | 2026-10-07 | Tier 3 (Spec Spine) | Design System | Defines CapeWise visual tokens, responsive layout grid, MapPage overlay state machine (S0–S12), and accessibility baselines. |
| `SRC-010` | `docs/specifications/05-BACKEND-SCHEMA.md` | Database Schema | 2026-10-07 | Tier 3 (Spec Spine) | Data Architecture | Firestore collection schemas, Drizzle PostgreSQL tables, dual-store boundaries, and entity identifiers (`DB-ENT-001`..`025`). |
| `SRC-011` | `docs/specifications/06-IMPLEMENTATION-PLAN.md` | Engineering Plan | 2026-10-07 | Tier 3 (Spec Spine) | Implementation | 24 core implementation tasks (`IMP-001`..`IMP-024`) focusing on foundational safety, auth parity, and testing. |

---

### C. Forensic Evidence Packs (docs/specifications/evidence/)

| Source ID | File Path | Probe Domain | Evidence Date | What it Formally Establishes |
|---|---|---|---|---|
| `SRC-012` | `evidence/01-auth-roles.md` | Identity, Auth & RBAC | 2026-10-07 | Discovered three-role system (`super_admin`, `tenant_admin`, `standard_user`); identified critical `/api/onboard` privilege escalation vector and hardcoded dev tokens. |
| `SRC-013` | `evidence/02-api-server.md` | Express API Surface | 2026-10-07 | Audited 99 Express endpoints; verified that 23 endpoints use inline `requireAuth` while 76 endpoints lack inline route guards; cataloged proxy paths. |
| `SRC-014` | `evidence/03-data-model.md` | Persistence & Storage | 2026-10-07 | Evaluated dual-store state: Firestore active for user preferences, bookmarks, and auth profiles; PostgreSQL/Drizzle present as relational planning store. |
| `SRC-015` | `evidence/04-routes-ui.md` | Routing & Client Views | 2026-10-07 | Audited client-side routes in `src/App.tsx`; verified public guest access to `/app/map` and identified protected vs unprotected client views. |
| `SRC-016` | `evidence/05-gis-map.md` | GIS Engine & Projections | 2026-10-07 | Verified MapLibre GL JS engine, PMTiles layer integration, Turf.js client-side geoprocessing, and South African Lo19 / EPSG:4326 transform behavior. |
| `SRC-017` | `evidence/06-agent-ai.md` | AI Engine & MCP Surface | 2026-10-07 | Probed Gemini SSE streaming endpoints (`/api/agent/stream`), `capewise-mcp` tools, spatial analysis prompts, and PII scrubbing filters. |
| `SRC-018` | `evidence/07-sources-data.md` | External Integrations | 2026-10-07 | Verified live connections to CoCT ArcGIS REST endpoints, OpenStreetMap Overpass, Copernicus Sentinel-2 STAC, and Algolia geocoding index. |
| `SRC-019` | `evidence/08-quality-ops.md` | Quality, Tests & CI | 2026-10-07 | Probed testing infrastructure; established that regression tests run under `npm run test:quality` while unit testing lacks standard Vitest runner. |
| `SRC-020` | `evidence/09-design-system.md` | Design Tokens & A11y | 2026-10-07 | Measured WCAG contrast pairs; audited Tailwind color system in `src/index.css`; cataloged z-index stacking layers across map controls. |
| `SRC-021` | `evidence/10-docs-history.md` | Governance & Drift | 2026-10-07 | Documented divergence between historical governance claims and actual codebase implementation; established root source of truth. |
| `SRC-022` | `evidence/CONTRACT.md` | Coordination Contract | 2026-10-07 | Establishes locked ID registries and canonical terminology across the engineering suite. |
| `SRC-023` | `evidence/verified-core.md` | Verified Core Facts | 2026-10-07 | High-density distillation of probed repository realities used across all specifications. |
| `SRC-024` | `evidence/endpoints.tsv` | Machine-Readable Endpoints | 2026-10-07 | Tab-separated catalog of all 99 Express API endpoints with HTTP method, route, guard status, and source line numbers. |

---

### D. Commercial Strategy Documents & Market Reports

> **Mirror rule (added 2026-10-08, Task #27):** each Tier 4/5 commercial PDF is imported into the
> repository as a verbatim markdown mirror under `docs/specifications/`. The mirror file — not the
> original PDF, which is not in the repository — is the citable artifact. Every mirror assigns its own
> **mirror-owned identifier family** (`CFB-###`/`CFB-P##`, `CFR-###`/`CFR-P##`, `RM-###`). Mirror-owned
> IDs are **never** planning IDs and must never be reused or extended by `docs/planning/` (see `CONFLICT-008`).
> **Every price, tier, revenue, TAM, conversion, fee and ARR figure printed in mirrors 07/08/09 is
> `HYPOTHESIS (unvalidated)` as printed**, and any row that propagates one into planning must carry the
> label verbatim. Mirror 08 carries 30 `HYPOTHESIS` marker lines (measured by `grep -c` at reconciliation,
> 2026-10-08); mirror 09's own authority cell reads "Presence in this roadmap implies **no commitment**".

| Source ID | Document Title & Path | Origin Date | Authority | Scope & Key Commercial Theses |
|---|---|---|---|---|
| `SRC-025` | **Commercial Feature Blueprint 2026** (`Capewise_Commercial_Feature_Blueprint_2026.pdf`), mirrored at `docs/specifications/07-COMMERCIAL-FEATURE-BLUEPRINT.md` | Cover date line "7 October 2026" (`07:28`); mirror **import date 2026-10-08** (`07:31`) | Tier 4 (Strategy) — business-proposal input, **NOT engineering fact** | 20-page blueprint. Mirror-owned IDs `CFB-001`…`CFB-111` (111, contiguous, `07:943`) plus pricing rows `CFB-P##` (`07:736`). Source-printed families: `COM-01`…`COM-08`, `REV-01`…`REV-10`, `GROW-01`…`GROW-08`, `RET-01`…`RET-06`, `ENT-01`…`ENT-06`, `RISK-01`…`RISK-10`, `MOAT-01` (49 source IDs). Defines the 100-point prioritisation matrix (`07:416-420`) and Phase 0–4 sequencing (`07:496-502`). Reconciles the statutory objection window, shifts the year-round anchor to the Evidence-Sealed Due Diligence Dossier, and lists the billing-infrastructure gaps. Its own pricing cells read "working hypothesis" (`07:754`) and its pricing preamble states "**No customer or pilot evidence is stated anywhere in this document for any price**" (`07:738-741`). |
| `SRC-026` | **Commercial Feature Report 2026-10-07** ("Missing & recommended app features"), `Capewise_Commercial_Feature_Report_2026-10-07.pdf`, mirrored at `docs/specifications/08-COMMERCIAL-FEATURE-REPORT-2026-10-07.md` | Printed title-page date "07 October 2026" (`08:31`); mirror **import date 2026-10-08** (`08:37`) | Tier 4 (Strategy) — business-proposal input, **NOT engineering fact** | 29-page decision report. Mirror-owned IDs `CFR-001`…`CFR-116` (**116, no gaps**, `08:945-966`) plus `CFR-P01`…`CFR-P30` with one suffixed row `CFR-P22a` = 31 pricing rows (`08:967-973`). Source-printed `CF-01`…`CF-20`, foundations `F1`–`F5` (plus one unnumbered data-contracts row, `08:525`), phases **0–4** (`08:557`, `08:573-577`). Explicitly **does not** validate willingness to pay: "No customer interviews or willingness-to-pay study was available." (`08:909`). Carries 30 `HYPOTHESIS` markers (measured by `grep -c`, 2026-10-08) and its own 23-item internal-inconsistency register (`08:690-809`). |
| `SRC-027` | **Prior Commercial Feature Roadmap** (`CapeWise_Commercial_Feature_Roadmap.pdf`), mirrored at `docs/specifications/09-COMMERCIAL-FEATURE-ROADMAP.md` | PDF `CreationDate` 2026-10-07 and mirror **import date 2026-10-07** (`09:23-24`); **the register previously recorded this as "2026-09", which the mirror does not support** (corrected 2026-10-08, see `CONFLICT-010`) | Tier 5 (Ideation) — business-proposal input, **NOT engineering fact** | 3-page roadmap. Mirror-owned IDs `RM-001`…`RM-020` (20, `09:160-162`); source-printed `REV-01`…`REV-06` defined, `REV-08` cited-but-undefined, `IMP-001` cited with a meaning that collides with the spec spine (`09:146-150`). Tiers as printed: R0 / R999 / R2,999 / R15,000+ (`09:46-51`) — **not** the R490–R2,450 this register previously attributed to it (corrected, `CONFLICT-010`). 12-week Phase 1–3 plan with "Target Milestone ARR" figures; its own authority cell: "Presence in this roadmap implies **no commitment** (financial, temporal, or contractual)." (`09:25`). |

---

### E. Historical Project Archives & Conversation Dossiers

| Source ID | Archive Document | Date | Authority | Context & Value |
|---|---|---|---|---|
| `SRC-028` | `CapeWise_Comprehensive_Project_Conversation_Dossier_2026-09-14.pdf` | 2026-09-14 | Tier 5 (Archive) | 35-page project overview and architectural discussions prior to the October specification refactor. |
| `SRC-029` | `CapeWise_Conversation_History_Export_2026-09-14.pdf` | 2026-09-14 | Tier 5 (Archive) | 249-page raw conversation history capturing design decisions, bug discoveries, and iterative UI drafts. |
| `SRC-030` | `CapeWise_Conversation_Project_Export_2026-09-14.pdf` | 2026-09-14 | Tier 5 (Archive) | 7-page project summary export covering foundational goals. |

---

### F. PermitWise Founder Seed Briefs (Seed Materials 00–39)

> **Seed Material Provenance Note:** In accordance with `AGENTS.md` §17 and `DOCUMENTATION_MAP.md` §4.5, these 40
> seed briefs are classified as `SEED_INPUT` / `HYPOTHESIS`. They represent conceptual proposals, not verified
> code or statutory contracts. Cataloged in `docs/archive/seed-materials/permitwise-founder-pack/README.md`.

| Source ID | Seed Brief Group & Titles | Origin Date | Authority | Scope & Key Hypotheses |
|---|---|---|---|---|
| `SRC-031` | **PermitWise Strategy & PRD Briefs** (`00_README.md`, `01_Strategy_Founder_Thesis.md`, `02_Lean_Canvas.md`, `03_Full_PRD.md`, `04_User_Stories.md`) | 2026-10-14 | Tier 5 (Seed Input) | Pre-purchase property feasibility thesis, target customer segments, user stories, and feature wishlists. |
| `SRC-032` | **PermitWise Architecture & API Stubs** (`05_System_Architecture.md`, `06_OpenAPI_Spec.yaml`, `27_Backend_Microservice_Boundaries.md`, `29_Event_Driven_Architecture.md`, `37_API_Endpoint_Catalog.md`) | 2026-10-14 | Tier 5 (Seed Input) | Proposes 6 microservices, event bus, and 3-line OpenAPI stub. Evaluated and reconciled in `CONFLICT-012` and `CONFLICT-013`. |
| `SRC-033` | **PermitWise Database & PostGIS Schemas** (`07_Database_ERD.md`, `08_PostGIS_Data_Model.md`, `36_PostGIS_SQL_Patterns.md`) | 2026-10-14 | Tier 5 (Seed Input) | Greenfield relational and PostGIS entity definitions. Reconciled with existing dual-store DB in `CONFLICT-015`. |
| `SRC-034` | **PermitWise GIS Data Catalog & Acquisition** (`09_GIS_Data_Catalog.md`, `26_Cape_Town_Data_Acquisition_Playbook.md`) | 2026-10-14 | Tier 5 (Seed Input) | Identifies public cadastre, zoning, and environmental layers. Grounded in `docs/decisions/ADR-0024-gis-data-provenance-and-spatial-compute.md`. |
| `SRC-035` | **PermitWise Risk & Opportunity Engines** (`10_Risk_Engine.md`, `11_Opportunity_Engine.md`) | 2026-10-14 | Tier 5 (Seed Input) | Multi-criteria scoring concepts. Reconciled in `docs/decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md`. |
| `SRC-036` | **PermitWise AI Agent Playbook & Prompts** (`12_AI_Agent_Playbook.md`, `13_AI_Prompt_Library.md`, `25_AI_Agent_System_Architecture.md`, `32_Agent_Prompt_Pack.md`) | 2026-10-14 | Tier 5 (Seed Input) | Proposes 5-agent LLM chain. Reconciled with CapeWise DAG agent core in `CONFLICT-014`. |
| `SRC-037` | **PermitWise UX & Design System Briefs** (`14_UX_Blueprint.md`, `15_Design_System.md`, `38_Admin_Portal_Specification.md`) | 2026-10-14 | Tier 5 (Seed Input) | User journeys and UI layout stubs. Reconciled with CapeWise MapPage drawer and surface-50..900 tokens. |
| `SRC-038` | **PermitWise Commercial & Financial Models** (`16_Marketing_Blueprint.md`, `17_Sales_Playbook.md`, `18_Financial_Model.md`, `33_Revenue_Optimization_Playbook.md`, `34_SEO_Content_Factory.md`) | 2026-10-14 | Tier 5 (Seed Input) | Commercial pricing, marketing, and acquisition hypotheses. All metrics classified as `HYPOTHESIS`. |
| `SRC-039` | **PermitWise Backlog & Sprint Schedules** (`19_180_Day_Execution.md`, `20_Vibecode_Backlog.md`, `23_Agent_Task_Templates.md`, `30_Product_Backlog_100_Epics.md`, `31_Sprint_Plan_26_Weeks.md`) | 2026-10-14 | Tier 5 (Seed Input) | Candidate 100 epics and 26-week plan. Reconciled into canonical `PBI-` queue in `CONFLICT-016`. |
| `SRC-040` | **PermitWise Legal & Investor Materials** (`21_Investor_Pitch.md`, `22_Data_Room_Checklist.md`, `24_Master_Index.md`, `35_Legal_Disclaimer_Framework.md`, `39_Investor_Data_Room_Expanded.md`) | 2026-10-14 | Tier 5 (Seed Input) | Pitch deck hypotheses and statutory disclaimer framing. Incorporated into `FEAT-PERM-004`. |

---

### G. PermitWise Forensic Evidence (added 2026-10-14, repository-verified documentation audit)

| Source ID | File Path / Revision | Probe Domain | Evidence Date | What it Formally Establishes |
|---|---|---|---|---|
| `SRC-041` | commit `5eab8fc` (`git show --stat`) | PermitWise PBI-027 delivery | 2026-10-14 | Added `src/services/permitwise/DepartureDeltaService.ts`, `src/components/planning/permitwise/DepartureDeltaSimulator.tsx`, `scripts/pbi027.departure_delta.test.ts`; modified `server.ts`, `ParcelPlanningTab.tsx`, `dms2015RulesMatrix.ts`, `15-NEXT-WORK-QUEUE.md`. Establishes that the **Section 42 departure delta calculator and hard blocker engine** shipped under the `PBI-027` label. Branch not merged to trunk. |
| `SRC-042` | commit `be2da97` (`git show --stat`) | PermitWise PBI-026 delivery | 2026-10-14 | Added `dms2015RulesMatrix.ts` (12 zones), `PermitFeasibilityService.ts`, `PermitRightsMatrixView.tsx`, `scripts/pbi026.permit_rights_matrix.test.ts`; modified `server.ts`, `ParcelPlanningTab.tsx`, `15-NEXT-WORK-QUEUE.md`. |
| `SRC-043` | `package.json:15` + `.github/workflows/ci.yml` | Test-gate reachability | 2026-10-14 | `test:quality` resolves to `tsx src/services/planning/capewise-quality.regression.test.ts` only. Neither `pbi026` (13 declared tests) nor `pbi027` (8 declared tests) is invoked by that command or by any workflow; 4 of the 21 are `fs.readFileSync` string-presence assertions. Establishes that the queue's "13/13" / "8/8 passing" cells had **no wired executing command** at this revision. |
| `SRC-044` | `src/db/schema.ts`, `src/db/postgres-planning-schema.sql`, `firestore.rules`, `src/source_connectors/cctOpenDataClient.ts` (`CADASTRE_PARCELS_STORE`, imported at `server.ts:212`) | Persistence absence | 2026-10-14 | No permit, assessment or departure entity exists in either store (`schema.ts` declares `users`, `propertyNotes`, `fieldObservations`, `propertyLeads`; the SQL file declares `properties`, `valuation_bands`, `property_observations`, `evidence`). Both `/api/permitwise/*` routes read an **in-memory array**. Contradicts `ADR-0017`/`ADR-0020`'s mandated `permit_feasibility_assessments` with tenant RLS. |
| `SRC-045` | `docs/archive/seed-materials/permitwise-founder-pack/README.md:10` | Seed-brief availability | 2026-10-14 | The 40 founder-pack briefs grouped as `SRC-031`..`SRC-040` are catalogued by this register **but the brief files are not on disk** — the directory holds a provenance descriptor only. Reconciling those briefs against functionality is therefore not performable from this repository. Registered as `CONFLICT-021`. |

---

## 3. Discovered Source Conflicts & Resolution Register

When reconciling the commercial roadmap, blueprint, and repository code, several significant discrepancies emerge. These are resolved definitively below:

### `CONFLICT-001`: Year-Round Commercial Anchor vs. Statutory Valuation Appeal Window
- **Source A (`SRC-027` Prior Roadmap):** Positions `REV-01` (Municipal Rates Objection Dossier) as the primary year-round recurring revenue anchor driving R490/mo to R2,450/mo SaaS subscriptions.
- **Source B (`SRC-025` Commercial Blueprint & `SRC-002` MPRA Statute):** Demonstrates that municipal property rates revaluation objections under MPRA Section 49 have a legally fixed, 45–60 day statutory objection window that occurs only once every 4 years (supplementary rolls occur intermittently). A business built strictly on rates objections experiences severe revenue cliffs for 10 months of the year.
- **Resolution:** **Adopt Source B.** The permanent, year-round commercial anchor is re-architected as the **Evidence-Sealed Property Due Diligence Dossier** (for property buyers, developers, conveyancers, and commercial brokers), with the **GV2025 Rates Objection Pack** functioning as a high-velocity seasonal add-on during active municipal inspection windows.

---

### `CONFLICT-002`: Commercial Readiness vs. Billing Infrastructure Reality
- **Source A (`SRC-027` Prior Roadmap):** Assumes immediate monetization across 4 subscription tiers (Free, Pro, Business, Enterprise) with instant credit-card checkout in Phase 1 (Weeks 1–4).
- **Source B (`SRC-013` & `SRC-014` Forensic Codebase Audit):** Verifies that the codebase contains **zero payment processing code, zero subscription schemas, zero Stripe/PayFast webhooks, and zero entitlement enforcement middleware**.
- **Resolution:** **Adopt Source B.** No commercial revenue feature can launch without `ENAB-004` (Billing & Subscription Engine) and `ENAB-005` (Server-Side Entitlement & Quota Guard). Launching commercial paywalls before building this infrastructure is technically impossible.

---

### `CONFLICT-003`: 3D Massing Extrusion Implementation Maturity
- **Source A (`SRC-027` Prior Roadmap):** Treats 3D Massing Extrusion (`REV-02`) as an unstarted, greenfield feature scheduled for Phase 2.
- **Source B (`SRC-023` & `src/services/ZoningEnvelopeMassingService.ts`):** Proves that an extensive 1,272-line 3D massing service, building envelope generator, and Three.js/MapLibre extrusion viewer (`MassingSimulator.tsx`, `Parcel3DMassingCard.tsx`) already exist in `src/`!
- **Resolution:** **Adopt Source B.** Reclassify 3D Massing from `PLANNED` to `PARTIAL`. The remaining work is not engine creation, but UI hardening, performance optimization on low-end devices, and export integration.

---

### `CONFLICT-004`: Outbound MCP Server Implementation State
- **Source A (`SRC-027` Prior Roadmap):** Schedules Model Context Protocol (`REV-06`) for Phase 3 (Weeks 9–12).
- **Source B (`SRC-023` & `src/mcp/capewiseMcpServer.ts`):** Demonstrates that a 583-line native MCP server with parcel search, zoning lookup, and valuation tools is already implemented in `src/mcp/`!
- **Resolution:** **Adopt Source B.** Reclassify Outbound MCP Server to `CURRENT` (Core Engine) / `PARTIAL` (Auth & Transport). The focus shifts to exposing it via secure SSE transport with token authentication.

---

### `CONFLICT-005`: Sectional Title Schemes Data Availability
- **Source A (`SRC-027` Prior Roadmap):** Assumes direct automated mapping of individual apartment numbers and participation quotas from open municipal cadastre data.
- **Source B (`SRC-018` Data Audit & `SRC-005` STSMA Statute):** Clarifies that the City of Cape Town Open Data cadastre only maps the parent erf parcel, not individual section door numbers or indoor scheme floorplans. Sectional title unit records require deeds office data feeds (LexisNexis / DeedsWeb / WinDeed) or Surveyor-General Sectional Title files.
- **Resolution:** **Adopt Source B.** Classify automated Sectional Title Unit Disambiguation as `RESEARCH_REQUIRED` / `DATA_BLOCKED` until a licensed deeds/sectional scheme data provider agreement (`DATA-004`) is established. Provide a manual unit number/PQ entry fallback in the interim.

---

### `CONFLICT-006`: Municipal Rates Computation Authoritative Formula
- **Source A (Legacy Drafts & Ad-hoc Pulls):** Hardcoded arbitrary rate-in-the-rand constants (e.g. `0.0063` or `0.0126`) scattered across multiple UI components.
- **Source B (`AGENTS.md` §5 & `src/services/SpatialComputationService.ts`):** Enforces a single canonical statutory entry point: `SpatialComputationService.coctFY2025()`, which accurately models the R300,000 residential rebate, differential category tariffs, and municipal service estimates.
- **Resolution:** **Adopt Source B.** Strict zero-tolerance policy against hardcoded rates. Any component calculating rates must delegate to `coctFY2025()`.

### `CONFLICT-007`: Two Unvalidated Revenue Assertion Sets On Overlapping Horizons
- **Source A (`10-DELIVERY-WAVES.md` §2, pre-existing):** Wave entries assert commercial outcomes on a multi-year horizon — `WAVE-2` "R50,000–R150,000 in gross revenue", `WAVE-3` "ARR to R500,000+", `WAVE-4` "ARPA from R850/mo to R2,450/mo".
- **Source B (`10-DELIVERY-WAVES.md` §4, added 2026-10-08):** The operator-supplied 13-week program (`MS-01`…`MS-13`) asserts a different figure set on a compressed horizon — ≥R30,000/≥R50,000 MRR, ≥R20,000/≥R30,000 one-off, ≥R150,000/≥R300,000 pipeline, ≥10 %/≥15 % preview→purchase, ≥8 %/≥12 % trial→paid, ≥80 %/≥90 % 30-day retention, Team modelled at R6,000/month.
- **Why this is a conflict, not a detail:** both sets are unvalidated (zero payment transactions and zero product analytics exist in-repo, see `CONFLICT-002`), they describe overlapping work (`WAVE-2` ↔ `MS-05`/`MS-06`/`MS-10`/`MS-11`), and their horizons differ by roughly an order of magnitude. A reader who cites either as "the plan" silently invents precision.
- **Resolution:** **Neither set is adopted as fact.** §4 is labelled `PROPOSED` in its own preamble, every figure is marked operator intent with no baseline, and the gap register (G-1/G-3) states plainly that conversion and retention targets are currently *unmeasurable* because the instrumentation does not exist. §2's older assertions were deliberately left unedited so both remain auditable rather than one being quietly rewritten. Reconciling the two into a single validated commercial model requires post-launch actuals and is therefore out of scope for planning.

---

### `CONFLICT-008`: Commercial Import IDs With No Backlog Representation — **NARROWED 2026-10-08 (Task #27)**
- **Source A (`SRC-025` Commercial Blueprint, mirrored at `docs/specifications/07-COMMERCIAL-FEATURE-BLUEPRINT.md`):** Defines `RET-01`…`RET-06` (retention/workflow), `GROW-01`…`GROW-08` (acquisition), `ENT-01`…`ENT-06` (enterprise) and a 100-point prioritisation matrix, all presented as work items.
- **Source B (`05-PRODUCT-BACKLOG.md`, `04-COMMERCIAL-FEATURE-PORTFOLIO.md`):** No `PBI-` item corresponded to the `RET-`/`GROW-`/`ENT-` set; they existed only inside the PDF mirror. The 13-week program nevertheless scheduled a retention milestone (`MS-08`).
- **Resolution AS ORIGINALLY RECORDED (2026-10-08, earlier pass):** "Recorded as a backlog gap; nothing promoted." Retained here for auditability.
- **Resolution AFTER THIS RECONCILIATION (2026-10-08, Task #27):** **The `RET-` half of the conflict is closed; the `GROW-`/`ENT-` half is narrowed, not closed.**
  - `RET-01`…`RET-06` are now represented in planning-owned IDs: `RET-01` → existing `PBI-014`; `RET-04` → existing `PBI-017`; `RET-02` → **`PBI-021`**; `RET-03` → **`PBI-022`**; `RET-05` → **`PBI-023`**; `RET-06` → **`PBI-024`** (all in `05-PRODUCT-BACKLOG.md` §2, profiled in `04-COMMERCIAL-FEATURE-PORTFOLIO.md` §4, traced in `13-TRACEABILITY-MATRIX.md` §4). `MS-08` therefore has executable work and is no longer a placeholder over nothing (`10-DELIVERY-WAVES.md` §4, gap G-4).
  - The four new `PBI-` rows are `PROPOSED`, not `PLANNED-approved`: each carries the blueprint's own **`HYPOTHESIS` revenue effect** and none is dispatchable (`15-NEXT-WORK-QUEUE.md` §4). Promotion gave them a specification home, not an approval.
  - `GROW-01`…`GROW-08` and `ENT-01`…`ENT-06` were **deliberately not promoted as new `PBI-` rows**. Per-row reasons are in `13-TRACEABILITY-MATRIX.md` §4. The two standing reasons are: (a) several map onto surfaces the planning tree has **no ID for at all** (watchlists/monitoring has no `CAP-` or `FEAT-` row — see `CONFLICT-010` item 5), and (b) their stated revenue effects are unvalidated hypotheses gated by `RES-013`/`RES-017`, so minting a `PBI-` would imply an operator decision that has not been taken. They are held as research/gap rows, not dropped.
  - `MOAT-01` is held at `RES-018` because the blueprint itself defines it only inside its matrix and states no dependencies or buyer (`07:457-475`).
- **Standing rule (unchanged):** the mirrors' `CFB-###`, `CFR-###`, `CFR-P##`, `RM-###` identifiers and the source-printed `COM-`/`REV-`/`GROW-`/`RET-`/`ENT-`/`RISK-`/`MOAT-`/`CF-`/`F#` tags are **source-mirror identifiers**. They may be *cited* from planning rows for provenance but must never be *allocated* as planning IDs. The planning-owned families are those listed in `00-PLANNING-INDEX.md` §5.
- **Related (same audit pass, different class — see `CONFLICT-010` item 1):** `10-DELIVERY-WAVES.md` `WAVE-3` lists `ENAB-012` among the enablers for 3D-massing / site-assembly / comps work, while `06-TECHNICAL-ENABLER-BACKLOG.md` defines `ENAB-012` as the *Scheduled Cadastre-to-Algolia Sync Pipeline*. Either the wave mapping or the enabler title is stale. **Still no edit made** — flagging for the enabler owner (`PLATFORM`) rather than guessing which side is wrong. (Now tracked as `G-5`, `10-DELIVERY-WAVES.md` §4.1.)

---

### `CONFLICT-010`: Register-and-Mirror Attribution Defects Found During Import Reconciliation (2026-10-08, Task #27)
Eight defects were found by reading the mirrors against the rows that cite them. All are recorded with the file:line that proves them. **None of the underlying commercial figures was adopted as fact** — the corrections align the register with what the mirrors actually print; they do not endorse it.

1. **`SRC-027` tier pricing was misattributed.** This register previously read "SaaS subscription tiers (R490–R2,450/mo)". The roadmap mirror prints R0 / R999 / R2,999 / R15,000+ (`09:46-51`). `R490` and `R2,450` do **not** occur anywhere in mirrors 07, 08 or 09 (`grep` run 2026-10-08, no hits); they are planning-tree figures (`04-COMMERCIAL-FEATURE-PORTFOLIO.md` §1/§3, `07-RESEARCH-VALIDATION-BACKLOG.md` `RES-003`) that were back-projected onto the source. `CONFLICT-001`'s "Source A" sentence carries the same inherited error and is left visible rather than rewritten, so the audit trail survives.
2. **`SRC-027` origin date was wrong.** Registered as "2026-09"; the mirror records a PDF `CreationDate` of 2026-10-07 and an import date of 2026-10-07 (`09:23-24`). Mirror 08 additionally notes the two statements are compatible, not contradictory, at `08:793-797` (printed body carries no date; metadata does).
3. **`SRC-026` was described as formulating "Wave 0–3 launch sequences" and as "validating willing-to-pay hypotheses".** Both are false against the mirror. It formulates **Phases 0–4** (`08:557`, `08:573-577`) — "Wave" is a `10-DELIVERY-WAVES.md` concept the report never uses — and it states the opposite about willingness to pay: "No customer interviews or willingness-to-pay study was available." (`08:909`). Corrected in §2.D.
4. **Two incompatible `REV-##` families exist and the register did not say so.** Mirror 07 defines `REV-01`…`REV-10` (`07:223-313`, `07:626-635`) and mirror 09 defines a *different* `REV-01`…`REV-06` (`09:57-81`). They collide on the same labels with different meanings: mirror-07 `REV-01` = Due Diligence Dossier, mirror-09 `REV-01` = GV2025 Rates Objection Dossier; mirror-07 `REV-06` = 3D Massing, mirror-09 `REV-06` = Outbound MCP Server. Planning rows that say only "(`REV-0n`)" are therefore **ambiguous**. `03-FEATURE-PORTFOLIO.md` cites "`SRC-027` (REV-01)" / "(REV-02)" / "(REV-04)" / "(REV-05)" / "(REV-06)" (lines 84, 96, 124, 164, 192, 264) — those are the **mirror-09** senses. Rule adopted: a planning row citing a `REV-` tag must name the mirror (`SRC-025` or `SRC-027`) in the same breath. `14-SPECIFICATION-UPDATE-REGISTER.md` `SPEC-UPDATE-002`/`SPEC-UPDATE-006` cite `SRC-026` for an **R350** price that mirror 08 never prints as a CapeWise price (its nearest occurrences are a competitor range in mirror 09, `09:34`, and a per-pull cost line in `08:676`) — recorded, **not corrected**, because the amendment's status is `ACCEPTED` and rewriting an accepted change record is a decision for `PO/GTM`.
5. **`COM-01`…`COM-06` is used inside the planning tree with a different meaning than mirror 07 gives it.** `04-COMMERCIAL-FEATURE-PORTFOLIO.md` labels its feature profiles "Commercial Code: `COM-01` … `COM-06`" (lines 51, 71, 91, 111, 131, 151), where `COM-01` = the Due Diligence Dossier. Mirror 07's `COM-01` = **Billing, subscription lifecycle and self-service checkout** and `COM-02` = entitlements/metering (`07:197-198`, `07:618-619`). The two sets are unrelated. Disambiguated by an added note in `04` §4 (the existing labels were not rewritten, since a rename would silently break the 04 document's own history); a fresh reader must treat `04`'s `COM-0n` as a **local role label**, not as a reference to the `SRC-025` family.
6. **Three scoring models and three phase vocabularies now coexist, and none arbitrates.** `05-PRODUCT-BACKLOG.md` §1 uses 12 dimensions / 60 points; mirror 07 uses a 100-point model weighted Revenue 25 / Acquisition 20 / Retention 15 / Differentiation 15 / Time-to-revenue 15 / Certainty 10 (`07:420`); mirror 08 uses a different 100-point formula, `7V + 4A + 3R + 4C + 2E` (`08:200`). Mirror 07 sequences "Phase 0–4", mirror 08 also "Phase 0–4" with different contents, mirror 09 uses "Phase 1–3 (Weeks 1–12)", and the planning tree sequences `WAVE-0`…`WAVE-7`. **No side is adopted as correct**; scores from the mirrors were not merged into `05`'s column because the models are not arithmetically convertible. Recorded so future rows never imply a single agreed prioritisation model.
7. **Pre-existing dangling planning IDs discovered while verifying citations** (not created by this task, not fixed here because they need an owner decision). Found by an automated cross-check of every `` `FAMILY-nnn` `` token in `docs/planning/` against its owning document (2026-10-08):
   - `FEAT-PLAN-003` — cited by `RES-010` in `07-RESEARCH-VALIDATION-BACKLOG.md` §1, **no definition** in `03-FEATURE-PORTFOLIO.md` (Domain 4 defines only `FEAT-PLAN-001` `03` §5 and `FEAT-PLAN-002` `03` §5).
   - `FEAT-RES-001` — cited by `PBI-020` (`05-PRODUCT-BACKLOG.md` §2), by `RES-009` (`07` §1) and by the `WAVE-7` scope list in `10-DELIVERY-WAVES.md` §2, **no definition** in `03`.
   - `FEAT-ADM-002` — cited as the parent feature of `PBI-019` (`05` §2), by `MS-09` (`10` §4) and by `13-TRACEABILITY-MATRIX.md` §1, **no definition** in `03` (Domain 12 defines only `FEAT-ADM-001` §13 `FEAT-ADM-001`).
   - `DEC-007` and `DEC-008` — cited in the §2 dependency matrix of `09-DEPENDENCY-MAP.md` (`FEAT-COLL-001` and `FEAT-ENT-001` rows), but `11-RISK-ASSUMPTION-DECISION-REGISTER.md` §3 defines only `DEC-001`…`DEC-006`.
   **No promotion or invention in this pass:** minting a `FEAT-`/`DEC-` row to retro-fit a citation would fabricate a product commitment or a decision that no source records. `13-TRACEABILITY-MATRIX.md` §4 and `09-DEPENDENCY-MAP.md` §4 therefore avoid leaning on these IDs.
8. **Capability coverage gap surfaced by mirror 08.** `CFR-032` claims watchlists/monitoring is "Saved sets EXISTING; dependable delivery unproven" (`08:130`). `02-CURRENT-CAPABILITY-MATRIX.md` has **no** capability row for watchlists or monitoring (rows run `CAP-001`…`CAP-025`, `02:30-54`; `grep -in watchlist docs/planning/02*.md docs/planning/03*.md` → no hits, 2026-10-08). Either the claim is unbacked or the capability matrix is incomplete; `GROW-05` (`07:333`) asserts the same existing surface. Because the mirror has zero authority on implementation state (`07:32`), this is recorded as a **matrix coverage gap for the `WEB/GIS` lane**, not as evidence that the surface exists.

### `CONFLICT-011`: `DEC-006` Records a Payment-Provider Decision That `RES-005` Still Treats as Open
- **Source A (`11-RISK-ASSUMPTION-DECISION-REGISTER.md` §3):** `DEC-006` "Primary South African Payment Gateway" → "Option 3: PayFast + Stripe Dual Adapter", status **`APPROVED`**. Reinforced by `ENAB-004` "Stripe & PayFast Payment Integration Engine" (`06-TECHNICAL-ENABLER-BACKLOG.md:23`), `PBI-004` "Stripe & PayFast Commercial Checkout Engine" (`05-PRODUCT-BACKLOG.md:51`), `14-SPECIFICATION-UPDATE-REGISTER.md:45` `SPEC-UPDATE-003` "**Formalize PayFast & Stripe Dual Gateway Contract**", status `ACCEPTED`, and `09-DEPENDENCY-MAP.md:34`.
- **Source B (`07-RESEARCH-VALIDATION-BACKLOG.md` §1):** `RES-005` "**PayFast vs Stripe vs Peach Payments** SA Merchant Evaluation" is status **`PLANNED`** (i.e. open), and `10-DELIVERY-WAVES.md` §4 row `MS-03` (`MS-03`) states "**`RES-005` must close first** … Merchant choice is a `RESEARCH_REQUIRED` input, not an assumption."
- **Source C (the mirrors, which do not arbitrate but corroborate that the choice is unmade):** `CFR-P09` — "Payfast is a candidate with documented recurring billing, **not an approved or integrated provider**" (`08:658`); `CFR-060` says the same (`08:459`); mirror 08's register grades R6 as establishing "available payment capability, not CapeWise integration, merchant eligibility, **fees** or suitability of every payment method" (`08:904`). Neither mirror 07 nor mirror 09 names any PSP, and neither prints a fee percentage. Peach Payments appears in no mirror at all.
- **Why this matters:** `MS-03 → MS-04 → MS-05` is a hard dependency chain (`10-DELIVERY-WAVES.md` §4 dependency spine), so an "APPROVED/ACCEPTED" provider decision sitting upstream of an explicitly-open research spike lets implementers treat an undecided procurement question as settled. Any planning figure that presumes a PSP or a merchant-fee percentage is therefore **not decided**.
- **Resolution:** **`RES-005` remains OPEN; this pass does not resolve it.** `DEC-006` and `SPEC-UPDATE-003` were **left unedited** — retiring an `APPROVED` decision record is an operator decision, not a documentation edit, and silently downgrading it would destroy the audit trail. Instead: (a) `06` now carries a note under its registry stating `ENAB-004`'s naming presumes a PSP selection owned by `RES-005`; (b) `15-NEXT-WORK-QUEUE.md` §3 now states that `PBI-004` sits in `NOW READY` for *planning* reasons only and `RES-005` gates the merchant choice; (c) every mirror item presuming a provider or a fee is landed on `RES-005` in `13-TRACEABILITY-MATRIX.md` §5. Mirror-08 fee/cost figures (`08:676`) stay labelled **HYPOTHESIS** and were not imported as planning numbers.

### `CONFLICT-009`: Documented `/api/onboard` Escalation Vector Does Not Match Current Code
- **Source A (governance & planning docs):** `11-RISK-ASSUMPTION-DECISION-REGISTER.md` `RISK-002` describes **"Privilege Escalation via `/api/onboard` (Unauthenticated super_admin minting)"**; `10-DELIVERY-WAVES.md` `IMP-002`, `15-NEXT-WORK-QUEUE.md` `PBI-002` ("Close `/api/onboard` Privilege Escalation Vector") and the `06 §9` spine plan all repeat the same mechanism.
- **Source B (code, read 2026-10-08):** `server.ts:6984` registers `app.post('/api/onboard', requireAuth(), …)` and `server.ts:7085` registers `app.post('/api/invite/validate', requireAuth(), …)`. Onboard provisions **only the verified caller's own `uid`** (`server.ts:7004`), rejects roles outside `['standard_user','tenant_admin','super_admin']` (`:7000`), and refuses `super_admin` assignment unless the caller is already `super_admin` (`:7006-7010`).
- **Verdict on the documented claim:** the specific words "unauthenticated" and "super_admin minting" are **stale**. Neither condition holds in current code.
- **The defect is real but different — and still P0:** the invite handler contains an "auto-seeding helper for testing and offline development" (`server.ts:7107-7128`) holding **two hard-coded literal invite codes with their own role/tenant payloads**, and it writes them into `tenant_invites` **on a production code path** when a code is not already present. One seed payload grants `tenant_admin`. Any authenticated caller who knows that literal string self-provisions into `user_profiles`/`users` with `roles: [role]` (`server.ts:7150-7190`). That is a privilege-escalation vector created by a *dev convenience branch in a shipped path*, not by a missing auth guard.
- **Secret-handling note:** the literal code strings are deliberately **not reproduced here or in any planning doc** — they are access-granting values. Reference them by `server.ts:7107-7128`.
- **Resolution:** keep the work item, re-scope it. `PBI-002` / `IMP-002` must target (1) removing or environment-gating the seed block out of production, and (2) invite redemption attestation (single-use binding to a uid, expiry, and whether `usedCount` is actually incremented on redemption — **not verified in this pass**). `RISK-002`'s description requires the same correction. **No code was changed in this planning pass** — the campaign that produced this record forbids implementation edits, so the correction is documentation-only and the vector remains open.

---

### `CONFLICT-012`: Modular Monolith vs. Microservices Architecture (2026-10-14, PermitWise Expansion)
- **Source A (Seed Briefs 05, 27, 29):** Proposes re-architecting CapeWise into 6 independent microservices (Auth, Property, Spatial, Billing, AI, Reports) communicating over an asynchronous event bus (RabbitMQ / Kafka / Redis PubSub).
- **Source B (`server.ts`, `ARCHITECTURE.md`, Confirmed Decision #1):** CapeWise is a high-performance Express 5 modular monolith (8,672 lines) with co-located spatial services (`SpatialComputationService`, `ZoningEnvelopeMassingService`) and PostGIS pools. Confirmed Decision #1 mandates PermitWise as an integrated module.
- **Resolution:** **Adopt Source B (Codified in `docs/decisions/ADR-0017-permitwise-modular-architecture.md`).** The microservices proposal is rejected. PermitWise is encapsulated inside `src/services/permitwise/` and `docs/features/permitwise/`, avoiding network latency on spatial joins, distributed transaction failures, and operational overhead.

---

### `CONFLICT-013`: OpenAPI Spec Stub vs. Executable Endpoint Reality (2026-10-14)
- **Source A (Seed Brief 06 `OpenAPI_Spec.yaml`):** 3-line YAML stub declaring 4 unversioned endpoints (`/property/search`, `/property/{id}`, `/report/generate`, `/payment/create`).
- **Source B (`server.ts`, `docs/API_CONTRACTS.md`):** CapeWise implements 99+ production Express routes across spatial geoprocessing, cadastre lookups, planning potential, and SSE streaming.
- **Resolution:** **Adopt Source B.** Reject the 3-line stub. Formalize real PermitWise endpoints in `docs/API_CONTRACTS.md` and generate valid OpenAPI 3.1 contracts reflecting actual implementation reality.

---

### `CONFLICT-014`: Multi-Agent LLM Chaining vs. Deterministic DAG Execution (2026-10-14)
- **Source A (Seed Briefs 12, 13, 25, 32):** Proposes chaining 5 unstructured LLM agents chatting with one another to assess zoning compliance and calculate feasibility scores.
- **Source B (`src/agent-core/`, `docs/decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md`):** CapeWise enforces deterministic spatial calculations via DAG planners, loop governors, and schema-validated tool calling, with LLM synthesis used strictly for plain-language advisory explanations.
- **Resolution:** **Adopt Source B (Codified in `docs/decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md`).** Statutory compliance and departure risk must never rely on black-box LLM prompts. A hard statutory blocker (e.g. heritage demolition prohibition or coastal setback) deterministically caps feasibility scores at 25/100.

---

### `CONFLICT-015`: Greenfield Relational Model vs. Existing Dual-Store DB Architecture (2026-10-14)
- **Source A (Seed Briefs 07, 08, 36):** Greenfield database tables ignoring Firebase Auth, multi-tenant organizations, and cryptographic report digests.
- **Source B (`src/db/schema.ts`, `postgres-planning-schema.sql`, `DATA_MODEL.md`):** Established dual-store architecture with Cloud Firestore for tenant auth/profiles/seals and PostgreSQL/PostGIS for cadastral spatial entities.
- **Resolution:** **Adopt Source B (Codified in `docs/decisions/ADR-0019-property-identity-and-cadastral-lineage.md` and `docs/decisions/ADR-0020-multi-tenant-intelligence-isolation.md`).** Integrate PermitWise tables (`permit_feasibility_assessments`, `development_sites`, `dms_zoning_schedules`) directly into Drizzle ORM and PostGIS DDL with mandatory `tenant_id` RLS policies.

---

### `CONFLICT-016`: Secondary Sprint Backlog vs. Canonical 16-Doc Planning Suite (2026-10-14)
- **Source A (Seed Briefs 20, 30, 31):** Disconnected 100-epic list and 26-week sprint schedule with ungrounded task IDs.
- **Source B (`docs/planning/00-PLANNING-INDEX.md`, `05-PRODUCT-BACKLOG.md`):** Established planning suite with strict ID allocation bands (`PBI-nnn`, `ENAB-nnn`, `RES-nnn`) and delivery waves.
- **Resolution:** **Adopt Source B (Codified in `docs/decisions/ADR-0023-audit-first-documentation-governance.md`).** Reject secondary backlog files. Map all actionable PermitWise requirements into `docs/planning/05-PRODUCT-BACKLOG.md` as `PBI-026` through `PBI-035`, enablers `ENAB-019`..`022`, and research spikes `RES-021`..`024`.

### `CONFLICT-017`: Backlog Register and Work Queue Disagree on What `PBI-027`/`PBI-028` Are (2026-10-14)
- **Source A (`05-PRODUCT-BACKLOG.md:85-86`):** `PBI-027` = "Automated Consent Use & Rezoning Prerequisite Engine" (`FEAT-PERM-001`); `PBI-028` = "Section 42 Departure Delta Calculator" (`FEAT-PERM-002`).
- **Source B (commits + `15-NEXT-WORK-QUEUE.md:7,:56,:109`):** commit `5eab8fc` implemented the **departure delta calculator and hard blocker engine** and shipped it under the `PBI-027` label, then rewrote the queue to match. The queue now lists `PBI-028` as "Development Potential & Opportunity Scoring Engine" (`FEAT-PERM-003`).
- **Which evidence governs:** implementation existence is settled by the checked-out code (§19.4). A **client-side** intent classifier does exist — `matchLandUseIntent` (`src/services/permitwise/dms2015RulesMatrix.ts:842-910`) returns `PRIMARY_RIGHT` / `CONSENT_REQUIRED` / `REZONING_REQUIRED`, and `PermitRightsMatrixView.tsx:95` calls it in the browser — but the engine `PBI-027`'s old row described (server-side application-pathway resolution **plus** the statutory submission checklist) exists nowhere: no route serves it, `PermitFeasibilityService.ts` references `matchLandUseIntent` only inside a documentation comment (`:27`), and computing the verdict client-side contradicts `ADR-0017`'s server-side-only rule. Two registers cannot both dispatch work under the same numbers.
- **Resolution (operator-approved 2026-10-14):** **Adopt Source B.** `PBI-027` names the delivered calculator; `PBI-028` names the opportunity scoring engine; the never-built consent/rezoning engine is re-minted as **`PBI-038`** rather than silently inheriting a number whose work never happened. `05` titles are corrected, recorded as `SPEC-UPDATE-017`. No delivered work was renumbered and no un-built work was deleted.

---

### `CONFLICT-018`: `ADR-0017` Mandates Route Authorization the Code Does Not Perform (2026-10-14)
- **Source A ([`ADR-0017`](../decisions/ADR-0017-permitwise-modular-architecture.md), status **Proposed — Gate 2 Pending**):** every `/api/permitwise/*` route sits behind `RequireAuth` + `TenantAuthGuard` with three-role RBAC, and verdicts are computed server-side only.
- **Source B (code):** `server.ts:7021` registers `POST /api/permitwise/parcels/:sg26/departure-eval` with `planningLimiter` and nothing else; `DepartureRouteDeps` declares `verifyToken` (`DepartureDeltaService.ts:493`) and `adminApp` (`:494`) and the handler never references either. The GET route authenticates only far enough to choose a guest vs full payload, and its identity chain ends in a `mock-`/`test-` token fallback (`PermitFeasibilityService.ts:195-199`) that is currently shadowed by the injected `adminApp`.
- **Why the conflict cannot be resolved by editing docs alone:** ADR-0017 is **not approved**, so it is authoritative for *intended* behaviour but cannot be cited as satisfied; and the gap is a security boundary, which no documentation pass may weaken (§19.13).
- **Resolution:** **Intent preserved, discrepancy recorded.** Registered as `RISK-011` (CRITICAL) with remediation `PBI-036` / `ENAB-023` and crosswalked to `R-SEC-09` / `SEC-010`. `15-NEXT-WORK-QUEUE.md` gates `PBI-028` behind it. **No application code was modified in this pass** — the batch that produced this record forbids implementation edits. The ADR status line is unchanged.

---

### `CONFLICT-019`: Two Divergent CoCT DMS 2015 Schedules Now Compute Bulk Rights (2026-10-14)
- **Source A:** `src/services/permitwise/dms2015RulesMatrix.ts` — 12 zones; only `SR1` populates `streetSetbackM: 3.5`, `commonSetbackM: 3.0`, `parkingRules` (`:197-199`). Departure math substitutes `?? 3.5` / `?? 3.0` / `?? 1.0` (`DepartureDeltaService.ts:250,:281,:316`) — i.e. **SR1's own values** — for the other 11 zones.
- **Source B:** `src/services/planning/DevelopmentRightsService.ts` — a second, independent schedule, `COMMERCIAL_ZONES_CONFIG` (`:105`) and `GENERAL_RESIDENTIAL_CONFIG` (`:177`), which sets GR1 `streetSetbackM: 3.0`. Neither file imports the other.
- **Class of claim:** implementation divergence with a statutory-correctness consequence, not intent. Both are hardcoded TypeScript with no gazette version, licence, or retrieval date (see `CONFLICT-021` note and `DATA-012`).
- **Resolution:** **Neither schedule is adopted as the authority.** A second canonical source cannot be minted by documentation, and choosing between them requires the statutory verification spike `RES-025` plus a product-owner decision. Recorded as `RISK-012`, `OQ-004`-adjacent, and in [`../audits/PERMITWISE_EVIDENCE_DOSSIER.md`](../audits/PERMITWISE_EVIDENCE_DOSSIER.md) (DOC-AUDIT-PW-05, PW-07).

---

### `CONFLICT-020`: Proposed Audit/NotebookLM Output Paths Collide With Established Documentation Owners (2026-10-14)
- **Source A (operator-supplied audit protocol):** directs creation of `docs/audit/EVIDENCE_REGISTER.md`, `CONFLICT_REGISTER.md`, `IMPLEMENTATION_STATUS.md`, `DOCUMENT_OWNERSHIP.md`, `EXECUTION_LEDGER.md`, `SESSION_HANDOFF.md`, `TECHNICAL_AUDIT_DOSSIER.md` and a `docs/notebooklm/` corpus.
- **Source B (repository governance):** [`../DOCUMENTATION_MAP.md`](../DOCUMENTATION_MAP.md) §3/§4 and [`../planning/AGENTS.md`](../planning/AGENTS.md) already own these concerns — evidence and conflicts in `01`, implementation status in `../audits/IMPLEMENTATION_VERIFICATION_MATRIX.md` (§4.4 bars a second declarer), ownership routing in `DOCUMENTATION_MAP.md` itself, and session records in gitignored `.ai-memory/` (root `AGENTS.md` §11/§18.7). A `docs/audit/` directory beside the existing `docs/audits/` would create two plausible owners of one concern — the exact drift class this register exists to arbitrate.
- **Resolution:** **Adopt Source B.** This register absorbs the evidence and conflict content (`SRC-041`..`045`, `CONFLICT-017`..`021`); status flows to the verification matrix; risk flows to `11`; the dossier becomes `../audits/PERMITWISE_EVIDENCE_DOSSIER.md`; ledgers and handoffs stay in `.ai-memory/`. `DOCUMENT_OWNERSHIP.md` is **not created** — it would duplicate `DOCUMENTATION_MAP.md`. `docs/notebooklm/` is genuinely unowned and is created, citing owners by reference only. A `docs/permitwise/` mirror stays rejected per [`ADR-0023`](../decisions/ADR-0023-audit-first-documentation-governance.md).

---

### `CONFLICT-021`: Seed-Brief Reconciliation Requested Against Documents That Are Not in the Repository (2026-10-14)
- **Source A (operator-supplied instruction):** "Reconcile all 20 PermitWise source documents against actual CapeWise functionality."
- **Source B (repository):** no 20-document set exists. The canonical enumeration is **40** founder briefs grouped into `SRC-031`..`SRC-040` (§2.F), and `docs/archive/seed-materials/permitwise-founder-pack/README.md:10` records them as external inputs — **the brief files are not on disk**, only the descriptor. The `docs/specifications/` mirrors that do exist (`07`, `08`, `09`) are Commercial-strategy documents, governed by `CONFLICT-008`/`CONFLICT-010`, and carry **no authority over implementation state**.
- **Resolution:** **Reconciliation of the seed briefs is BLOCKED, not completed.** Rows `SRC-031`..`040` remain `Tier 5 (Seed Input)` and were **not** re-verified against code, because the artifact to verify is absent; `SRC-045` records the absence. Where a seed claim was already reconciled in `CONFLICT-012`..`016`, that resolution stands as recorded. The functionality side of the reconciliation was performed against code instead, and is captured in `../audits/PERMITWISE_EVIDENCE_DOSSIER.md`.

### `CONFLICT-022`: `PBI-029` Describes Behaviour Already Shipped Under `PBI-027` (2026-10-14)
- **Source A (`05-PRODUCT-BACKLOG.md:87`, echoed at `15-NEXT-WORK-QUEUE.md` §4):** `PBI-029` "Statutory Hard Blocker Gate (Heritage/Coastal/Slope Cap)" is a `P0` Wave-3 `COMPLIANCE` item whose stated scope is "deterministically caps feasibility score at `<= 25/100` whenever a fatal statutory constraint is detected".
- **Source B (code):** that cap already shipped in commit `5eab8fc` — `evaluateHardBlockers()` (`src/services/permitwise/DepartureDeltaService.ts:420-489`) emits four `FATAL_BLOCKER` findings and any active blocker forces `riskCategory = 'SEVERE_BLOCKER'` with the score capped at 25 (`:383`).
- **Why this is not a simple duplicate:** the shipped gate decides nothing about the parcel. Each blocker's `active` flag is copied from the **request body** (`ParcelSpatialContext`), so a caller that omits the flags receives an uncapped verdict — the statutory *detection* half of `PBI-029` (heritage, coastal and slope overlay clipping from real geometry, `ENAB-021`/`DATA-006`/`DATA-007`) is genuinely unbuilt.
- **Resolution:** **Re-scope `PBI-029`, do not retire it.** The deterministic cap is delivered; the derived-spatial-constraint half remains and is the item's real content. Owner decision recorded as `OQ-004` (Product Lead + GIS Architect, target 2026-10-21). No backlog row was deleted and no dependency was rewritten in this pass.

### CONFLICT-023: Buyer choice — resolved for this package by QDR-060 (2026-10-16)
- QDR-051 / QDR-055 / QDR-057 / QDR-058: the owner repeatedly kept estate agents and planners as research candidates, with first-buyer selection after discovery.
- QDR-054 / QDR-056 / QDR-059: separate-session records documented an estate-agent default or selection. They remain preserved as decision history.
- Current-task resolution: QDR-060 governs this documentation package: keep both independent estate agents preparing a listing/mandate and registered planners/small consultancies as research candidates; select only after discovery evidence. QDR-059's separate-session selection is superseded for this package, not erased.
- What this does not establish: buyer demand, reachable prospects, relative value, or permission to publish, contact, charge or operate. ASM-002/RES-011 remain unvalidated; alternatives in SRC-050 remain evidence to test. RES-027/RES-028 remain open research/release checks, but do not establish a blanket illegality or City-wide resale prohibition.

### CONFLICT-024: Continuation threshold — resolved by QDR-052/053 (2026-10-16)
- First transaction milestone: one legitimate independent paid-and-delivered order, with promised delivery, feedback and recorded actual costs/time (R200-AC-09).
- Continuation gate: three genuine paid-and-delivered orders plus twelve logged conversations must be evidenced before new wedge features, expanded specifications or automation.
- The gates measure different stages: the first tests whether an order can be delivered; the second controls further wedge documentation and product expansion. Neither proves repeat demand, sustainable economics or profitability.
- Status: the evidence thresholds are selected, but no qualifying orders or conversation log are evidenced in this audit. Do not invent results or promote work automatically.

## Portfolio reconciliation — 2026-10-15

QDR-060 governs the current documentation package: both estate agents and registered planners/small consultancies remain research candidates; selection follows discovery. QDR-059 is preserved as separate-session history and superseded here. QDR-052/053 retain the three paid-delivery plus twelve-conversation gate for new wedge features, expanded specifications and automation. QDR-050’s scope and P0 trust priority remain. No demand, exact-source/map clearance, outreach, publication, charging or operation is established.

### Additional evidence entries

| ID | Source / date | Authority and limitation | Consumers |
|---|---|---|---|
| SRC-046 | User’s 24 individual answers across six rounds, 2026-10-15; QDR-026–049 and QDR-050 | Primary product intent and exact documentation authorization; no ADR ratification, launch or payment approval | COMM-002, PBI-039, Documents 03–15 |
| SRC-047 | Current working source inspection at `f8aba7617b02dd39573938eab4ad14bb5de2eabe`: `server.ts:3741–3757`, `server.ts:6654–6674`, `server.ts:6904–6935`; `ReportSealEngine.ts`, `ReportSealStore.ts`, `src/mcp/capewiseMcpServer.ts:156–205,280–294` | Static source evidence only. Billing session is unavailable; webhook acknowledges without fulfillment; generation accepts defaults; verification looks up stored data; MCP defaults/demo provenance can masquerade as facts. No new runtime tests here. | CAP-010/014/021/022/023, PBI-004–007/012, COMM/REP/DEV |
| SRC-048 | [RES-026 primary-source review](../research/RES-026-open-free-geo-mcp-evaluation.md), checked 2026-10-15 | Software declarations/data/hosted policies separately assessed. No pinned runtime, endpoint/data query or Cape Town quality proof; terms/license conflicts retained explicitly. | RES-026, DATA requirements, future tooling only |
| SRC-049 | `src/services/SpatialComputationService.ts:190-191,204-205,218-219,232-233,248-249` + root `AGENTS.md` §5 vs City of Cape Town published rates table ([media release 2026-05-27](https://www.capetown.gov.za/media-and-news/city-expands-rates-relief-to-shield-households-from-court-ruling-impact/), read 2026-10-15) | Repo carries residential `0.0063` (FY2025) and `0.0065` (FY2026) / commercial `0.0126`/`0.0130`. City's published figures are **0.007159 (2025/26)** and **0.007010 residential / 0.016910 commercial (2026/27 amended, effective 1 Jul 2026)**, rebate first **R620 000**. Static source inspection; the City's own per-erf rates calculator page was reported "under construction". Does **not** prove deployed behaviour. | `RISK-018`, `DEC-002`, `FEAT-VAL-*`, `PBI-039` (rates excluded from the artifact) |
| SRC-050 | [Lightstone "For Me"](https://corporate.lightstone.co.za/lightstone-for-me), read 2026-10-15 | Published pay-per-report prices: Property Report **R138.00 excl VAT**, Transfers/Owners **R170**, Seller/Risk **R175–R255**, credit-card single-shot. Establishes that a ~R200 one-off property report is **not** an unoccupied market position. Secondary pages for MyZoning and PropStats (free to IEASA members) were read at the same date; neither published a price. | `04`, `COMM-002` §1, `RES-011` |
| SRC-051 | [CoCT zoning extract page](https://www.capetown.gov.za/city-connect/apply/planning-building-and-development/land-use-applications/apply-for-a-zoning-extract/) + [Budget 2025/26 Annexure 6 (Development Management – Land Use Mgmt)](https://www.capetown.gov.za/media/kivnjrvd/budget2526_ann6_45-developmentmanagement-landusemgt.pdf), read 2026-10-15 | The City issues a **paid official zoning extract per land unit** (building lines, coverage, FAR, height, existing zoning, lawful use) and distinguishes its free viewer from official verification; a DAMS extract-request outage notice was carried on the page when read. **The rand amount is UNVERIFIED** — two PDF extractions returned conflicting column mappings, so no figure may be quoted in any document. | `COMM-002` §1/§2, `RES-028`, `FEAT-REP-001` |
| SRC-052 | [Planning Profession Act 36 of 2002](https://www.gov.za/documents/acts/planning-profession-act-36-2002-07-nov-2002) + [SACPLAN rules page](https://sacplan.org.za/rules/), read 2026-10-15 | s13(1) categories are candidate/technical/professional planner (the six "categories" circulating in product planning are not statutory). s13(2) reserves work "whether for reward or otherwise"; s35 makes contravention an offence. **The s16 reserved-work list itself could not be extracted** (2013 Rules, 2021 Draft Rules), so whether a paid compilation is reserved work is unresolved. This register records the statutory text only — **it is not a legal opinion**. | `RES-027`, `COMM-002` §7 |
| SRC-053 | [Open-Meteo terms](https://open-meteo.com/en/terms) / [licence](https://open-meteo.com/en/licence), [Overture attribution](https://docs.overturemaps.org/attribution/), [Nominatim policy](https://operations.osmfoundation.org/policies/nominatim/), [Copernicus licence](https://www.copernicus.eu/en/access-data/copyright-and-licences), read 2026-10-15 | Open-Meteo free hosted tier is **non-commercial-only** although the dataset is CC BY 4.0; Overture base/buildings/divisions/transportation are **ODbL** (attribution must name OpenStreetMap contributors), Places is CDLA-Permissive-2.0; Nominatim public instance caps at 1 req/s, forbids automated autocomplete and resale; Sentinel-2 data permits commercial use with attribution. Contradicts the `2026-09-09` Open-Meteo cell previously recorded in the provider registry (now corrected). | `RES-026`, `RES-028`, [provider registry](../data/gods-eye-view-provider-registry.md), `DATA-0*` |
| SRC-054 | [City Open Data Policy 27781 v3](https://www.capetown.gov.za/media/vg2plaql/open_data_policy.pdf), Council approved 2020-12-03; reviewed 2026-10-16 | Supports business use/building on released open data, subject to terms and third-party exclusions; not blanket clearance for every service/item/map reproduction. Exact source-item rights remain to be checked. | DATA-001/003, RES-028, PBI-039 |
| SRC-055 | [City Map and Zoning Viewer conditions](https://www.capetown.gov.za/work-and-business/planning-portal/regulations-and-legislations/online-zoning-viewer/), reviewed 2026-10-16 | Requires written permission to reproduce/transmit viewer map; directs cadastral verification to SG and zoning to an Official Extract. Map permission is separate from released-open-data policy. | DATA-001/003, RES-028 |
| SRC-056 | [Planning Profession Act](https://www.gov.za/documents/acts/planning-profession-act-36-2002-07-nov-2002), [SACPLAN rules](https://sacplan.org.za/rules/), [Maleta v City of Matlosana](https://www3.saflii.org/za/cases/ZANWHC/2026/50.html), reviewed 2026-10-16 | Reserved-work restrictions depend on scope. The dated rules/judgment evidence does not classify CapeWise factual compilation or prove no subsequent changes. No legal opinion. | RES-027, COMM-002, PBI-039 |
| SRC-064 | Externally supplied `CapeWise_Solar_OSINT` pack v0.1, dated 2026-10-20, archived at [`docs/archive/seed-materials/solar-storage-intelligence/`](../archive/seed-materials/solar-storage-intelligence/README.md); 13 artefacts, SHA-256 verified against the pack's own `MANIFEST.json` on 2026-10-27 | **Seed input, Tier 5.** Authored without repository access — its own README records no repo writes and zero accessible repositories. Describes a hypothetical CapeWise; its Python-centric architecture and "no solar capability exists" premise are contradicted by this codebase. Its per-dataset licence assertions are **the pack's claims, not verified findings** and are not inherited by any `DATA-*` row. Retained for its source register, phase plan, licence-gate data model and dispatch seed; the canonical artefacts are `FEAT-SOL-001`, `CW-ENV-006`, `ADR-0027` and the 2026-10-27 plan. | `FEAT-SOL-001`, `CW-ENV-006`, `ADR-0027`, `PBI-041`..`045`, `DATA-013`..`018` |

### Conflict dispositions from portfolio review

Current source SRC-047 supersedes blanket “no payment/seal code” and “live verified lifecycle” claims alike: partial scaffolding exists. Historical test counts and prior CURRENT statuses are retained as dated records, not proof of current mounted behavior or merchant readiness. RES-022’s inherited MCP filename is superseded by RES-026 without reallocating statutory research. PBI-028 score conflict (45 in Document 05 vs 48 in plan/queue history), ADR-0025/spec weight conflict, legal/source gates and FEAT-VAL-003 standalone-spec gap remain unresolved; no score, threshold or accepted decision is silently amended.

*End of Document 01 — Evidence & Source Register*
