<!--
FILE: docs/DOCUMENTATION_MAP.md
PURPOSE: Route humans and AI agents to the single authoritative document for each CapeWise concern. It arbitrates ownership boundaries where more than one document claims the same subject, and records the reading order.
LAST-VERIFIED: 2026-11-29 (§3 gained the mattpocock skill-configuration row; §4 and §6 unchanged)
CHANGE NOTES:  - Created for the documentation-integration task. Rewritten same day: an earlier draft restated
                 directory taxonomy and ADR ranges owned elsewhere, and used absolute file:// links that break on
                 any other checkout. Both defects are why §1 and §5 are written as pointers.
               - 2026-11-28: §3 gained one row routing "shared AI-agent tooling" to `docs/agent-tooling/INVENTORY.md`
                 so the new tooling set (inventory, capability matrix, install/update/uninstall lifecycle, security
                 findings, Unslop UI audit) is discoverable from the map. No existing row was rewritten.
               - 2026-11-29: §3 gained one row routing "mattpocock engineering-skill configuration" to
                 `docs/agents/issue-tracker.md` so the skill-consumer contract (issue tracker, triage labels, domain-doc
                 read rules) is discoverable from the map and is not mistaken for the agent-tooling inventory, which owns
                 installed skills and MCP coverage. The `AGENTS.md` `## Agent skills` block remains the policy owner.
                 No existing row was rewritten.
               - 2026-11-03: §4.6 records the three-way `ARCHITECTURE.md` name collision exposed by an
                 unreviewed consolidation run that opened `docs/ARCHITECTURE.md`, `docs/DESIGN.md`,
                 `docs/RULES.md`, `docs/TASKS.md`, `docs/MEMORY.md`, `docs/INDEX.md`, `docs/PRD.md` and
                 `docs/CHANGELOG.md` as competing owners. Reading order (§6) is unchanged: `AGENTS.md` stays the
                 top authority and `docs/` root files stay thin routers.
-->

# Documentation Source-of-Truth Map

**What this file owns:** which document is authoritative for a given *concern*, and how contested boundaries are
arbitrated. **What it deliberately does not own:** anything another file already maintains. It is a router, not a
specification — if this map starts containing requirements, statuses, or ADR numbering rules, those are duplicates
waiting to rot.

## 1. Division of labour

| Question | Owner | This map's role |
|---|---|---|
| Which instruction file wins when two disagree? | [`../AGENTS.md`](../AGENTS.md) §2 (precedence) and §19.4 (source-of-truth hierarchy) | None — defers completely. |
| What kinds of document live in which directory? | [`README.md`](README.md) | Points at it; never restates the taxonomy. |
| How to classify, update, validate and retire a document | [`AGENT_DOCUMENTATION_RULES.md`](AGENT_DOCUMENTATION_RULES.md) | Points at it; adds only navigation-specific triggers (§5). |
| **Which document governs concern X?** | **this file** | Owns it. |
| What is actually implemented today | Code and configuration, then [`audits/CURRENT_STATE_AUDIT.md`](audits/CURRENT_STATE_AUDIT.md) | Routes to it; holds no claims of its own. |

## 2. How the system operates

```mermaid
flowchart TD
    A["AGENTS.md — governance and precedence"] --> B["DOCUMENTATION_MAP.md — which document owns which concern"]
    B --> C["Specifications — what must be built"]
    B --> D["Architecture + ADRs — constraints and decisions"]
    B --> E["Planning + backlog — what should happen next"]
    B --> F["Implementation plans — how to execute"]
    C & D & E & F --> G["Current code + tests — evidence of what exists"]
    G --> H["Verified documentation updates"]
    H --> B
```

The last edge is the one that decays first. `G → H` is enforced by the `docs/` synchronization mandate in
`../AGENTS.md` §2 and the update-trigger table in `AGENT_DOCUMENTATION_RULES.md`; `H → B` exists because a new
document with no owner silently creates a second authority, which is the defect class §4 arbitrates.

## 3. Concern → authority

| Concern | Authoritative entry point | Does **not** own (go elsewhere) |
|---|---|---|
| Agent behaviour, git gates, completion standard | [`../AGENTS.md`](../AGENTS.md) | Feature content, product scope |
| Shared AI-agent tooling — installed skills, MCP coverage per harness, install/update/uninstall lifecycle, credential hygiene, UI craft audit | [`agent-tooling/INVENTORY.md`](agent-tooling/INVENTORY.md) (entry point) | Agent *policy* (stays in `../AGENTS.md`); session memory (`.ai-memory/`); product requirements |
| mattpocock engineering-skill configuration — where issues/specs live for `to-tickets` / `triage` / `to-spec` / `wayfinder`, the five triage roles, glossary + ADR read rules | [`agents/issue-tracker.md`](agents/issue-tracker.md) (entry point; siblings `agents/triage-labels.md`, `agents/domain.md`) | Agent *policy* (stays in `../AGENTS.md` `## Agent skills`); installed-skill inventory (`agent-tooling/INVENTORY.md`); the authoritative dispatch queue (`planning/15-NEXT-WORK-QUEUE.md`) |
| Agent learning system (recall deck, spaced review) | [`engineering/AGENT_LEARNING_SYSTEM.md`](engineering/AGENT_LEARNING_SYSTEM.md) | Session memory (`.ai-memory/`), product requirements |
| Directory-scoped instruction discovery | [`../AGENTS.md`](../AGENTS.md) §20 (registry §20.3), [`AGENTS.md`](AGENTS.md) for `docs/` scope | Root precedence overrides; nested files may never weaken §2 layers 2–3 |
| Subsystem engineering conventions (agent-core, backend, server, components, mcp, functions) | the nested `AGENTS.md` in that directory, registered in [`../AGENTS.md`](../AGENTS.md) §20.3 | Universal policy (root handbook), deep contracts (`engineering/domains/`) |
| Requirements interviews, trade-offs & approvals | [`engineering/INTERACTIVE_DECISION_PROTOCOL.md`](engineering/INTERACTIVE_DECISION_PROTOCOL.md) | Settled ADRs or approved specs |
| Interview decision records (`QDR-*` family) | [`engineering/DECISION-RECORDS.md`](engineering/DECISION-RECORDS.md) | ADRs — a `QDR` row is not an approved architectural decision |
| Security gates, Gitleaks, compliance & PR safety | [`engineering/SECURITY_AND_GIT_GATES.md`](engineering/SECURITY_AND_GIT_GATES.md) | General git workflow |
| OmniRoute compatibility & multi-agent routing | [`engineering/AI-AGENT-GOVERNANCE.md`](engineering/AI-AGENT-GOVERNANCE.md) §H | Provider account setup, credentials |
| Tool-specific agent commands (Claude / Gemini / Copilot) | [`../CLAUDE.md`](../CLAUDE.md), [`../GEMINI.md`](../GEMINI.md), `.github/instructions/` | Any new fact — adapters compress only (§2) |
| Directory taxonomy of `docs/` | [`README.md`](README.md) | Concern arbitration (this file) |
| Documentation lifecycle, status vocabulary, Definition of Done | [`AGENT_DOCUMENTATION_RULES.md`](AGENT_DOCUMENTATION_RULES.md) | Implementation status (see §4.4) |
| Product identity, users, value proposition | [`PRODUCT.md`](PRODUCT.md) | Requirements text (`REQUIREMENTS.md`), specs |
| Approved product requirements | [`REQUIREMENTS.md`](REQUIREMENTS.md) and [`specifications/01-PRODUCT-REQUIREMENTS.md`](specifications/01-PRODUCT-REQUIREMENTS.md) | Implementation claims |
| Technical / non-functional requirements | [`specifications/02-TECHNICAL-REQUIREMENTS.md`](specifications/02-TECHNICAL-REQUIREMENTS.md) | Deployment configuration |
| User journeys | [`specifications/03-APP-FLOW.md`](specifications/03-APP-FLOW.md) and [`APP_FLOWS.md`](APP_FLOWS.md) | Visual design tokens |
| Design intent + tokens contract | [`../DESIGN.md`](../DESIGN.md), [`DESIGN_SYSTEM.md`](DESIGN_SYSTEM.md), [`engineering/domains/design-tokens.md`](engineering/domains/design-tokens.md) | `src/index.css` is the token *source of truth*; these documents describe it |
| Public landing page (`/`) — evidence, product truth, design directions, plan, verification | [`ui-ux/landing-transformation/00-DISCOVERY.md`](ui-ux/landing-transformation/00-DISCOVERY.md), [`ui-ux/landing-transformation/01-DESIGN-AND-PLAN.md`](ui-ux/landing-transformation/01-DESIGN-AND-PLAN.md), [`ui-ux/landing-transformation/02-VERIFICATION.md`](ui-ux/landing-transformation/02-VERIFICATION.md), [`decisions/ADR-008-persistent-webgl-cinematic-landing.md`](decisions/ADR-008-persistent-webgl-cinematic-landing.md) | Performance findings stay in `performance/`; SEO canonical/host decisions stay with their owner tasks; this directory owns landing scope, copy claims, design approval state, cinematic WebGL architecture and the batch acceptance record |
| Backend schema (relational) | [`specifications/05-BACKEND-SCHEMA.md`](specifications/05-BACKEND-SCHEMA.md), [`DATA_MODEL.md`](DATA_MODEL.md) | Applied migrations — a schema file is not a migration record |
| Firestore paths and rules | [`DATA_MODEL.md`](DATA_MODEL.md) + `firestore.rules` | Prose claims without the rules file |
| System architecture (current + target) | [`../ARCHITECTURE.md`](../ARCHITECTURE.md), [`architecture/`](architecture/) | Decisions (ADRs), implementation status |
| Architectural decisions | **three sequences — see §4.2 before citing any `ADR-`** | — |
| Feature *definitions* (product scope) | [`product/feature-registry.md`](product/feature-registry.md) + [`product/features/`](product/features/) | Engineering acceptance criteria |
| Feature *specifications* (engineering) | [`features/`](features/) (`FEAT-*`) | Product framing, marketing scope |
| Permitting, departures & land use feasibility (PermitWise) | [`features/permitwise/`](features/permitwise/) (Level A specs `FEAT-PERM-001`..`004`), [`decisions/ADR-0017-permitwise-modular-architecture.md`](decisions/ADR-0017-permitwise-modular-architecture.md) | Standalone app / microservices — PermitWise is an integrated internal module of CapeWise |
| Portfolio priority, waves, dependencies | [`planning/00-PLANNING-INDEX.md`](planning/00-PLANNING-INDEX.md) | Task-level execution detail |
| Verified capability today | [`planning/02-CURRENT-CAPABILITY-MATRIX.md`](planning/02-CURRENT-CAPABILITY-MATRIX.md) | Aspirational scope |
| Traceability (goal → requirement → feature → delivery) | [`planning/13-TRACEABILITY-MATRIX.md`](planning/13-TRACEABILITY-MATRIX.md) | Duplicate per-feature matrices |
| Specification change register | [`planning/14-SPECIFICATION-UPDATE-REGISTER.md`](planning/14-SPECIFICATION-UPDATE-REGISTER.md) | — |
| What to work on next | [`planning/15-NEXT-WORK-QUEUE.md`](planning/15-NEXT-WORK-QUEUE.md) | Backlog ranking (below) |
| Prioritized engineering backlog | [`plans/PRIORITIZED_ENGINEERING_BACKLOG.md`](plans/PRIORITIZED_ENGINEERING_BACKLOG.md) | Authorization to implement |
| Task-level TDD plans | [`plans/`](plans/) | Portfolio priority |
| Superpowers campaign specs / plans / live state | [`superpowers/`](superpowers/) | Durable contracts (promote to `docs/`, never leave in `.agents/`) |
| API contracts and endpoints | [`API_CONTRACTS.md`](API_CONTRACTS.md) | `server.ts` is the executable truth — read it before trusting the table |
| Security model, tenant isolation | [`SECURITY.md`](SECURITY.md), [`engineering/domains/tenancy-and-authorization.md`](engineering/domains/tenancy-and-authorization.md) | Role facts without `firestore.rules` + `server.ts` |
| GIS provenance, licensing, freshness | [`GIS_DATA_GOVERNANCE.md`](GIS_DATA_GOVERNANCE.md), [`SOURCE_REGISTER.md`](SOURCE_REGISTER.md) | Endpoint inventory (provider registry) |
| Geospatial provider endpoints / CRS / fallbacks | [`data/gods-eye-view-provider-registry.md`](data/gods-eye-view-provider-registry.md) | Governance policy |
| Coordinates and projections contract | [`engineering/domains/spatial-and-projections.md`](engineering/domains/spatial-and-projections.md) | [`gis/`](gis/) holds reference material, not the contract |
| Municipal valuation math | [`engineering/domains/municipal-valuation.md`](engineering/domains/municipal-valuation.md) | Rate numbers in UI code — always delegate to the canonical entry point (§5 handbook) |
| Gemini / AI integration | [`ai/gemini-integration.md`](ai/gemini-integration.md) | Model claims elsewhere; §14 of the handbook |
| Agent-core, planner, MCP | [`architecture/`](architecture/) + [`agent/`](agent/) | Tool count — re-derive from the registry, never from prose |
| Testing strategy | [`TESTING.md`](TESTING.md), [`planning/12-QUALITY-GATES.md`](planning/12-QUALITY-GATES.md) | Test results; `package.json` owns the real script names |
| Deployment and operations | [`DEPLOYMENT.md`](DEPLOYMENT.md), [`OPERATIONS.md`](OPERATIONS.md), [`engineering/domains/cloud-and-deployment.md`](engineering/domains/cloud-and-deployment.md) | **Config existence ≠ a deployed or healthy service** |
| Observability | [`OBSERVABILITY.md`](OBSERVABILITY.md) | — |
| Commercial model, pricing hypotheses | [`COMMERCIAL_MODEL.md`](COMMERCIAL_MODEL.md), [`specifications/07-COMMERCIAL-FEATURE-BLUEPRINT.md`](specifications/07-COMMERCIAL-FEATURE-BLUEPRINT.md) | Released-feature claims |
| Performance findings and baselines | [`performance/00-EXECUTIVE-SUMMARY.md`](performance/00-EXECUTIVE-SUMMARY.md) (enter through §5) | — see §4.3 |
| Verified gaps and risks | [`audits/ARCHITECTURE_RISKS.md`](audits/ARCHITECTURE_RISKS.md), [`audits/IMPLEMENTATION_VERIFICATION_MATRIX.md`](audits/IMPLEMENTATION_VERIFICATION_MATRIX.md) | Severity inflation without evidence |
| Historical decisions, incidents, old audits | [`archive/`](archive/) | **Evidence, not instruction** (§4.5) |
| NotebookLM / Gemini Notebook curated corpus — manifest, provenance, upload playbook, validation questions | [`notebooklm/SOURCE_MANIFEST.md`](notebooklm/SOURCE_MANIFEST.md) | Canonical owner docs stay upstream; bundles carry provenance per section; audit never uploads |
| AUDIT-2026-10 execution records — ledger, session handoff, write-ownership register, protected-change proposals | [`audits/AUDIT-2026-10-EXECUTION-LEDGER.md`](audits/AUDIT-2026-10-EXECUTION-LEDGER.md) (family) | Machine-local session memory stays in `.ai-memory/` (§18.7); these files own campaign execution state only, not platform status |
| PermitWise module forensic evidence (depth) | [`audits/PERMITWISE_EVIDENCE_DOSSIER.md`](audits/PERMITWISE_EVIDENCE_DOSSIER.md) | Platform-wide status stays with `audits/IMPLEMENTATION_VERIFICATION_MATRIX.md` (§4.4); cross-register dispositions in `audits/DOCUMENTATION_RECONCILIATION_MATRIX.md` §5 |
| Protected-governance corrections **awaiting owner approval** (not applied policy) | [`audits/PROTECTED_FILE_PROPOSED_CORRECTIONS.md`](audits/PROTECTED_FILE_PROPOSED_CORRECTIONS.md) | **Proposal queue only** — `AGENTS.md`, nested `AGENTS.md` and ADRs are owned by their own editors (§17); nothing here is applied, and a proposal is not an instruction |

## 4. Arbitrated boundaries

### 4.1 `CW-*` vs `FEAT-*` — not duplicates, two different layers
`product/features/` holds product feature **definitions** keyed to [`product/feature-registry.md`](product/feature-registry.md);
`features/` holds **engineering** specifications (`FEAT-*`, the Level A/B/C specs the handbook places in the canonical
layer at §2/§3). Counted 2026-10-09 with `git ls-files 'docs/features/**/*.md' | wc -l` → 22 and
`git ls-files 'docs/product/features/*' | wc -l` → 58; recounted 2026-10-13 → 24 and 58
(`FEAT-ADM-002` + superseded `FEAT-COLL-001` stage-validation brief; top-level `COM-01`/`REV-01` excluded from the `**` glob).
**Rule:** never merge them on filename similarity, and never infer a `CW-` ↔ `FEAT-` identity without an explicit
mapping row in the registry. A broad product feature and a narrow engineering spec can legitimately coexist.

### 4.2 ADR identity — the collision is real and already owned elsewhere
Three `ADR-` sequences coexist and their numbers collide. [`../README.md`](../README.md) → `docs/README.md` and
[`product/decisions/README.md`](product/decisions/README.md) own the full warning, including that `ADR-0001` and
`ADR-0004` name *different* decisions across trees, that the next free number is `ADR-0017`, and that both trees must
be checked before allocating. Candidate ADRs `ADR-0017` through `ADR-0025` are allocated under [`decisions/`](decisions/) for the PermitWise expansion.
**Binding rule for this map only:** cite an ADR by **full path, never by bare number.** Do not renumber, and do not
approve a `PROPOSED` ADR by citing it.
**Unresolved, needs owner:** `product/decisions/` contains `ADR-0001` and `ADR-0016` on the same subject
(feature-registry governance) with different statuses — its own index flags this as "consolidate … pending owner
acceptance". Not decided here.

### 4.3 Performance evidence must not be collapsed
`performance/` separates baseline, findings, budgets, and before/after by design. **Do not subtract a local-preview
number from a deployed-subject number**, and do not overwrite a dated baseline with a newer one. Each report carries
the matrix it came from; read `performance/00-EXECUTIVE-SUMMARY.md` §5 first. Requirements-side numbers in
`specifications/02-TECHNICAL-REQUIREMENTS.md` are targets, not measurements.

### 4.4 Implementation status lives in one place
`VERIFIED` / `PARTIAL` / `PLANNED` / `PROPOSED` / `SUPERSEDED` / `UNKNOWN` (plus `BLOCKED`, `RESEARCH_REQUIRED` as
*workflow* states) are defined in [`AGENT_DOCUMENTATION_RULES.md`](AGENT_DOCUMENTATION_RULES.md) and applied in
[`audits/IMPLEMENTATION_VERIFICATION_MATRIX.md`](audits/IMPLEMENTATION_VERIFICATION_MATRIX.md). Navigation documents
route; they do not re-declare status.

### 4.5 Archives and memory are evidence, never instruction
`archive/**` and the gitignored `.ai-memory/**` explain past decisions and must not be followed as current policy —
a fresh clone cannot see `.ai-memory/` at all, so nothing binding may live only there.

### 4.6 "Architecture" has three claimants at three different depths
`ARCHITECTURE.md` resolves ambiguously in this tree: the root file is the v0.2 system baseline (§3 routes the
*concern* here), [`architecture/ARCHITECTURE.md`](architecture/ARCHITECTURE.md) is a Google Maps Platform / Places
integration plan that nevertheless declares `CANONICAL-SYSTEM-BASELINE: ARCHITECTURE.md` in its own header, and a
third `docs/ARCHITECTURE.md` was opened on 2026-11-03 by an unreviewed consolidation run. **Arbitration:** the root
file owns the concern; `architecture/ARCHITECTURE.md` is a plan whose filename should be read together with its
header, not as a baseline; the 2026-11-03 file was archived at
`docs/archive/2026-11-03-consolidation-duplicates/` (directory deleted on 2026-11-03 with owner approval; recoverable from
system Trash). Nothing was
renamed: renaming `architecture/ARCHITECTURE.md` was already rejected as higher-risk churn against its 6 inbound
links (`audits/DOCUMENTATION_CLEANUP_REPORT.md` §6), and this repo's rule for a new claimant is an arbitration row,
not a deletion (§5 trigger table). Cite the full path when referring to any of the three.

## 5. Update triggers for this map

General document maintenance triggers belong to [`AGENT_DOCUMENTATION_RULES.md`](AGENT_DOCUMENTATION_RULES.md)
("Update triggers and safe editing"). These two are navigation-specific:

| Trigger | Required action |
|---|---|
| You created, moved, renamed or archived a tracked document | Update the §3 row **and** run `node scripts/qa/verify-doc-links.mjs` (the gate scans tracked *and* new-untracked Markdown; absolute `file://` links are failures, not warnings). |
| A concern gained a second claimant | Add an arbitration row to §4 with the evidence that decides it. Do not delete the weaker document to "fix" the collision. |

## 6. Reading order by role

* **AI agent (default):** `../AGENTS.md` → this map's §3 row → the named document → the source file. Stop there; do not load the suite.
* **New developer:** [`../README.md`](../README.md) → [`../ARCHITECTURE.md`](../ARCHITECTURE.md) → §3 → [`audits/CURRENT_STATE_AUDIT.md`](audits/CURRENT_STATE_AUDIT.md).
* **Architect:** §4 → `../ARCHITECTURE.md` → `architecture/` → `product/decisions/README.md` → `audits/ARCHITECTURE_RISKS.md`.
* **Frontend:** `../DESIGN.md` → `DESIGN_SYSTEM.md` → `engineering/domains/design-tokens.md` → `src/index.css`, `src/App.tsx`.
* **Backend / API:** `API_CONTRACTS.md` → `server.ts` (executable truth) → `SECURITY.md` → `firestore.rules`.
* **GIS:** `GIS_DATA_GOVERNANCE.md` → `engineering/domains/spatial-and-projections.md` → `data/gods-eye-view-provider-registry.md`.
* **QA / release:** `TESTING.md` → `planning/12-QUALITY-GATES.md` → `DEPLOYMENT.md` → `../package.json` (real script names).
* **Product / commercial:** `PRODUCT.md` → `REQUIREMENTS.md` → `COMMERCIAL_MODEL.md` → `planning/15-NEXT-WORK-QUEUE.md`.

## 7. Open decisions requiring an owner

1. **ADR consolidation** — `ADR-0001` vs `ADR-0016` in `product/decisions/` (§4.2). Needs acceptance, not editing.
2. **Canonical root `README.md` vs `docs/README.md` overlap** on ADR warnings: the warning currently exists in both,
   with different wording. One should be the single source; which one is a governance call.
3. **Supplied v0.2 suite authority** — `REPOSITORY_AUDIT.md`, `TRACEABILITY.md`, and `ROADMAP.md` / `BACKLOG.md`
   overlap `audits/CURRENT_STATE_AUDIT.md` and `planning/13-TRACEABILITY-MATRIX.md`. The suite is a requirements
   baseline (§19.4); whether it stays at `docs/` root or moves is undecided and no file was moved on 2026-10-09.
