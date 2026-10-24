<!--
FILE: docs/audits/DOCUMENTATION_RECONCILIATION_MATRIX.md
PURPOSE: Row-per-item record of documentation reconciliation decisions made during the 2026-10-09, 2026-10-12 and 2026-10-13 documentation
refactoring and reconciliation passes — what was changed, what was archived, redirected, or retained.
LAST-VERIFIED: 2026-10-14
CHANGE NOTES: 2026-10-14 (AUDIT-2026-10, audited revision 5eab8fc): added §5 conflict register for findings of the repository-verified documentation audit. 2026-10-13 addendum (§1 PBI-014 rows, FEAT-* recount 23→24); docs:specs script registration row; body otherwise unchanged.
              2026-10-12: comprehensive update documenting all duplicate resolutions, architectural disambiguations,
              traceability cross-links, capability updates, link/anchor repairs, governance synchronization,
              and 2026-10-12 post-implementation synchronization (PBI-001/PBI-018/PBI-019, SPEC-UPDATE-014, DOC-004).
-->

# Documentation Reconciliation Matrix

Statuses follow [`../AGENT_DOCUMENTATION_RULES.md`](../AGENT_DOCUMENTATION_RULES.md) §Status classification.
"Action" uses the KEEP / UPDATE / MERGE / MOVE / ARCHIVE / REDIRECT / ADD vocabulary of the documentation governance rules.

---

## 1. Reconciled in This Pass

| Original Path | Canonical Destination | Action | Reason | Related IDs | Code / Evidence Citation | Reference Updates | Validation |
|---|---|---|---|---|---|---|---|
| *(did not exist)* | [`../DOCUMENTATION_MAP.md`](../DOCUMENTATION_MAP.md) | **ADD** | System lacked a central authoritative domain router; competing claims went unarbitrated. Established canonical source-of-truth across 17 domains. | — | `docs/DOCUMENTATION_MAP.md` created with reading paths & Mermaid graph | Referenced in `AGENTS.md` §19.3/§19.14, `CLAUDE.md`, `GEMINI.md`, `README.md`, `docs/README.md`, `AGENT_DOCUMENTATION_RULES.md` | **VERIFIED** (0 broken links, 0 local file:// links) |
| `docs/gods-eye-view-provider-registry.md` | `docs/data/gods-eye-view-provider-registry.md` | **ARCHIVE & REDIRECT** | Exact duplicate of `docs/data/gods-eye-view-provider-registry.md` in root `docs/`. Preserved historical copy in archive; root file replaced with pointer tombstone. | `FEAT-DATA-001`, `GEV-001` | Copied to `docs/archive/historical-audits/stale-root-docs/gods-eye-view-provider-registry.md`; replaced root file with redirection banner | Zero broken citations; preserves incoming links | **VERIFIED** |
| `docs/security/24-hour-architectural-security-audit-report.md` | `docs/security/24-hour-architectural-security-audit.md` | **ARCHIVE & REDIRECT** | Competing audit report draft in same directory. Preserved historical draft in archive; file converted to pointer tombstone. | `SEC-001`, `AUD-001` | Copied to `docs/archive/historical-audits/24-hour-architectural-security-audit-report.md`; replaced file with redirection banner | Inbound links now resolve to canonical security audit | **VERIFIED** |
| `docs/architecture/ARCHITECTURE.md` | `docs/architecture/ARCHITECTURE.md` (disambiguated vs root `ARCHITECTURE.md`) | **UPDATE (header & banner)** | Contended filename with root `ARCHITECTURE.md`. Added canonical header & warning banner clarifying that root `ARCHITECTURE.md` governs system architecture, while this file details specialized Google Maps Platform / Places integration. | `FEAT-MAP-001`, `ADR-0002` | Root `ARCHITECTURE.md:1-120` vs `docs/architecture/ARCHITECTURE.md:1-25` | Document header + cross-reference to root `ARCHITECTURE.md` | **VERIFIED** |
| `docs/architecture/system-overview.md` & `docs/architecture/service-boundaries.md` | same | **UPDATE (historical banners)** | Documented early conceptual proposals (Next.js, Laravel 11, FastAPI, Supabase) contradicting actual production codebase (React 19, Vite 6, Express 5, PostGIS, Drizzle, Firestore). Added prominent historical architecture disclaimer. | `ARCH-001`, `ARCH-002` | `package.json:dependencies`, `server.ts:1-200`, `src/App.tsx:1-80` | Added `HISTORICAL / CONCEPTUAL ARCHITECTURE PROPOSAL` banners | **VERIFIED** |
| `docs/features/COM-01-billing-entitlements.md` | `docs/features/commercial/FEAT-COMM-001-subscription-entitlement-gateway.md` | **UPDATE (cross-links)** | Supplied v0.2 brief needed explicit crosswalk to Level A specification and execution plans to ensure traceability. | `COM-01`, `FEAT-COMM-001` | Crosswalk block added linking to `docs/features/commercial/FEAT-COMM-001*` and `docs/plans/` | Inbound and outbound links resolve cleanly | **VERIFIED** |
| `docs/features/REV-01-due-diligence-dossier.md` | `docs/features/reports-evidence/FEAT-REP-001-due-diligence-dossier.md` | **UPDATE (cross-links)** | Supplied v0.2 brief needed explicit crosswalk to Level A dossier and pack specifications (`FEAT-REP-001`, `FEAT-REP-002`). | `REV-01`, `FEAT-REP-001`, `FEAT-REP-002` | Crosswalk block added linking to Level A specs | Inbound and outbound links resolve cleanly | **VERIFIED** |
| `docs/planning/02-CURRENT-CAPABILITY-MATRIX.md` | same | **UPDATE (capability evidence)** | Stale claims regarding `CAP-016` (RBAC), `CAP-017` (Multi-Tenancy), and `CAP-018` (Audit Logging). Updated with verified `SEC-001`, `SEC-008`, `OBS-001`, and `SEC-002` enforcement evidence. | `CAP-016`, `CAP-017`, `CAP-018`, `SEC-001`, `SEC-002`, `SEC-008`, `OBS-001` | `server.ts:4156-4217, 7560-8135`, `AuditLogService.ts`, `TenantInviteService.ts`, 40/40 quality suites passing | Status updated to `CURRENT` with precise code line citations | **VERIFIED** |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | same | **UPDATE (queue status)** | Reconciled completed items (`PBI-001`, `PBI-018`, `PBI-019`, `PBI-002`, `PBI-010`–`PBI-013`, `PBI-015`–`PBI-017`) into `§1.E RECENTLY COMPLETED` and promoted `PBI-014` to `#1` in `§1.A NOW READY`. | `PBI-001`, `PBI-018`, `PBI-019`, `SPEC-UPDATE-014` | 40/40 quality test suites passing (`npm run test:quality`) | Queue synchronized across `03`, `05`, `06`, `10`, `13`, `14`, `15` | **VERIFIED** |
| *(did not exist)* | [`../features/administration/FEAT-ADM-002-tenant-invite-workflow.md`](../features/administration/FEAT-ADM-002-tenant-invite-workflow.md) | **ADD** | Created authoritative Level A/B feature specification for Multi-Seat Tenant Invitation Workflow & Atomic Redemption (`PBI-019` / `SEC-002`) and updated status to `CURRENT` after verified implementation. | `FEAT-ADM-002`, `PBI-019`, `SEC-002` | `src/services/tenancy/TenantInviteService.ts`, `server.ts:7560-8030`, `functions/src/invite.ts:106-250`, `scripts/pbi019.tenant_invites.test.ts` (7/7 PASS) | Linked from `03-FEATURE-PORTFOLIO.md`, `05-PRODUCT-BACKLOG.md`, `13-TRACEABILITY-MATRIX.md`, `15-NEXT-WORK-QUEUE.md` | **VERIFIED** |
| `docs/decisions/ADR-001-identity-and-tenancy.md` & `docs/decisions/ADR-002-spatial-coordinate-contract.md` | same | **UPDATE (`DOC-004` reconciliation)** | Reconciled ADR file bodies from `"Proposed direction (not yet adopted)"` to `"Adopted Decision"` with decision maker, effective commit, migration path, and verification test citations (`DOC-004`). | `ADR-001`, `ADR-002`, `DOC-004` | `docs/decisions/README.md`, `ADR-001`, `ADR-002` | Synchronized with `PRIORITIZED_ENGINEERING_BACKLOG.md` and `DOCUMENTATION_SOURCE_INVENTORY.md` | **VERIFIED** |
| `docs/audits/ARCHITECTURE_RISKS.md`, `IMPLEMENTATION_VERIFICATION_MATRIX.md`, `CURRENT_STATE_AUDIT.md`, `docs/plans/PRIORITIZED_ENGINEERING_BACKLOG.md` | same | **UPDATE (2026-10-12 post-implementation sync)** | Updated `R-SEC-03` / `SEC-002` (`PBI-019`), `SEC-008` (`PBI-001` `/api/maps/session`), `OBS-001` (`PBI-018` immutable audit logging), and `DOC-004` from `PARTIAL`/`PLANNED`/`VERIFIED-ABSENT` to `VERIFIED source + contract test` / `IMPLEMENTED in source`. | `SEC-002`, `SEC-008`, `OBS-001`, `DOC-004` | `scripts/route-auth-parity.test.ts` (3/3), `scripts/pbi018.audit_logging.test.ts` (6/6), `scripts/firestore_rules.static.test.ts` (4/4), `scripts/pbi019.tenant_invites.test.ts` (7/7) | All 4 audit/backlog ledgers synchronized with `2026-10-12` implementation evidence | **VERIFIED** |
| `docs/product/CAPEWISE_PROJECT_DOCUMENTATION.md` | same | **UPDATE (anchor & link repair)** | Table of Contents contained 11 broken internal anchor references and 1 invalid relative path to `specifications/`. Updated TOC to point to verified headings and canonical specs. | `PRD-001` | Line 35: `../specifications/` path fixed; lines 15-25: TOC headings repaired | 0 broken link errors reported by `verify-doc-links.mjs` | **VERIFIED** |
| `docs/audits/DOCUMENTATION_SOURCE_INVENTORY.md` | same | **UPDATE (link targets & catalog)** | 471 Markdown link targets were authored relative to repo root rather than `docs/audits/`, producing 471 broken links. Updated paths to resolve correctly; cataloged all 475 files across 17 domains (including `2026-10-12` additions). | `DOC-001` | `verify-doc-links.mjs` before: 471 broken; after: 0 broken | All 475 inventory rows link to valid target files | **VERIFIED** |
| `docs/AGENT_DOCUMENTATION_RULES.md` | same | **UPDATE (governance policy)** | Missing explicit 14-duty documentation governance policy and definition of done validation scripts. Added §Documentation Source-of-Truth and Maintenance Policy. | `GOV-001` | Cross-links `docs/DOCUMENTATION_MAP.md` and mandates `verify-doc-links.mjs` in DoD | Synchronized with `AGENTS.md` §19.14 | **VERIFIED** |
| `AGENTS.md` (§19.3, §19.14, §15) | same | **UPDATE** | Wired `docs/DOCUMENTATION_MAP.md` into primary routing instructions; added 14-rule documentation governance contract to §19.14; dated §15 manifest refresh. | `GOV-001` | Primary agent routing instructions | Cross-referenced across all agent adapters | **VERIFIED** |
| `docs/features/collaboration/FEAT-COLL-001-deals-pipeline-stage-validation.md` | same (supersession pointer) | **UPDATE (supersede-in-place)** | Owner-approved remediation of the PBI-014 brief: historical body retained under a supersession record; current authority redirected to canonical [`FEAT-COLL-001-deals-pipeline-crm.md`](../features/collaboration/FEAT-COLL-001-deals-pipeline-crm.md) and the conditional plan. Same-ID coexistence is deliberate — not a renumber case. | `FEAT-COLL-001`, `PBI-014`, `PRD-FR-012`, `FLOW-008`, `DB-ENT-016` | `src/pages/app/DealsPage.tsx`, `src/types/domain.ts` (`DEAL_STAGES_ORDERED`) | Traceability §8, spec register `SPEC-UPDATE-015`, queue §1.D | **VERIFIED** |
| *(did not exist)* | [`../decisions/ADR-005-deal-workflow-and-activity-atomicity.md`](../decisions/ADR-005-deal-workflow-and-activity-atomicity.md) | **ADD (Proposed)** | New architectural proposal for deal/activity atomicity from the PBI-014 package (QDR-019..025). Registered as `Proposed`; must never be cited as approved. | `PBI-014`, `ADR-005` | `docs/engineering/DECISION-RECORDS.md` (QDR-019..025) | Cited by full path only (map §4.2) | **VERIFIED** |
| *(did not exist)* | [`../plans/2026-10-13-pbi-014-deals-stage-validation-and-team-activity.md`](../plans/2026-10-13-pbi-014-deals-stage-validation-and-team-activity.md) | **ADD (conditional plan)** | Task-level TDD plan for PBI-014 with open Task 0 gates; implementation stays `BLOCKED`. Documentation-only acceptance. | `PBI-014`, `IMP-016` | Plan Task 0 gates | Linked from queue §1.D, traceability §8, `SPEC-UPDATE-015` | **VERIFIED** |
| *(did not exist)* | `package.json` `docs:specs` script | **ADD (script registration)** | `scripts/qa/verify-specification-suite.mjs` was cited in audit docs and evidence README as a validation gate but had no `package.json` entry (phantom-script hazard class, `AGENTS.md` §11). Registered as `docs:specs` beside the sibling `docs:links`. | `DOC-001` | `package.json:21` (`docs:specs` → `node scripts/qa/verify-specification-suite.mjs`) | None needed — docs cite the bare node command, which remains accurate | **VERIFIED** (`npm run docs:specs` → OK 345/345; `verify-documented-scripts.mjs` PASS) |
| `CLAUDE.md`, `GEMINI.md`, `README.md`, `docs/README.md` | same | **UPDATE (hub references)** | Added `docs/DOCUMENTATION_MAP.md` to mandatory onboarding and documentation navigation tables. | — | Top-level entry points for humans and AI agents | Prominently displayed in Core reading lists | **VERIFIED** |

---

## 2. Deliberately Retained As-Is (Non-Conflicting or Distinct Scopes)

| Item | Apparent Conflict | Why Retained As-Is | Owner Action Needed |
|---|---|---|---|
| `docs/features/` (`FEAT-*`, 24 files) vs `docs/product/features/` (`CW-*`, 58 files) | Two feature families with overlapping domains | Different layers of abstraction: `docs/product/features/` contains high-level product definitions and business capabilities, while `docs/features/` contains granular Level A (37-section), Level B, and Level C engineering specifications. Merging would destroy technical depth. | Maintain crosswalk in `docs/product/feature-registry.md`. |
| Three colliding `ADR-` sequences (`docs/decisions/ADR/`, `docs/product/decisions/`, `docs/decisions/ADR-00*.md`) | Colliding numbers (e.g. `ADR-0001` and `ADR-0004` mean different things) | Historical records and distinct sequences. Renumbering would break inbound code citations and git history. The system contract mandates citing ADRs by full path (`AGENTS.md` §19.7). | Keep indexed by their respective directory READMEs. |
| `ADR-0001` vs `ADR-0016` in `docs/product/decisions/` | Same subject (feature registry governance), different statuses | `ADR-0001` is `IMPLEMENTED`; `ADR-0016` is `PROPOSED`. Both records represent legitimate historical progression. | Product Architecture Lead can formally supersede `ADR-0001` in a future governance review. |
| Supplied v0.2 root files (`REPOSITORY_AUDIT.md`, `TRACEABILITY.md`, `ROADMAP.md`, `BACKLOG.md`) | Overlap with `docs/audits/` and `docs/planning/` | They represent the approved requirements and proposal baseline (v0.2). Per `AGENTS.md` §19.4, historical requirements are preserved and not silently overwritten. | Keep as baseline requirements reference. |
| Performance probe artifacts (`docs/performance/artifacts/`) | Large volume of individual test and audit outputs | Immutable historical audit evidence from optimization benchmarks. Collapsing would falsify verification history. | Retain as read-only audit evidence. |
| `.agents/skills/**` internal links | 7 unresolved skill-internal references | Upstream vendored skill content. Edited skills are forbidden without vendor update (`AGENTS.md` §16). Excluded from repo documentation gating. | Upstream skill pack maintainer. |

---

## 3. Instruction-Adapter Reconciliation Summary

- **Thin Adapter Architecture**: Per `AGENTS.md` §2 and §16, adapters (`CLAUDE.md`, `GEMINI.md`, `.github/instructions/*`, `.claude/rules/*`) are compressed pointers and must not duplicate full rule blocks.
- **Hub Routing**: Added `docs/DOCUMENTATION_MAP.md` to `CLAUDE.md`, `GEMINI.md`, `README.md`, and `docs/README.md`.
- **Governance Alignment**: `docs/AGENT_DOCUMENTATION_RULES.md` and `AGENTS.md` §19.14 now share the exact 14-duty documentation maintenance and source-of-truth contract, and `docs/planning/AGENTS.md` indexes all 16 canonical planning documents plus `AGENT_TASK_PROTOCOL.md`.

---

## 4. Verification and Validation Results

All validation suites executed and passing (`2026-10-12`):

```bash
# 1. Documentation Link Gate
node scripts/qa/verify-doc-links.mjs
# RESULT: PASS (0 gating failure(s)) across 878 files and 1,450+ relative links checked

# 2. Specification Suite Consistency
node scripts/qa/verify-specification-suite.mjs
# RESULT: PASS (345/345 distinct specification IDs verified across PRD, TRD, NFR, ARCH, FEAT, ADR, IMP, DATA, QA)

# 3. Documented Scripts Verification
node scripts/qa/verify-documented-scripts.mjs
# RESULT: PASS (27/27 documented package.json scripts verified)

# 4. Full Quality & Compliance Check
bash scripts/quality/compliance-check.sh && git diff --check
# RESULT: PASS (0 errors, 0 whitespace/conflict issues)
```

---

## 5. AUDIT-2026-10 conflict register (2026-10-14, audited revision 5eab8fc)

Both competing claims are recorded for every row; nothing was silently rewritten. Dispositions follow §19.4 source-of-truth precedence (code decides implementation claims; owners decide intent/policy). **Concurrent sibling pass (same day, same revision):** another repository-verified audit batch registered `CONFLICT-017`..`021` in [`../planning/01-EVIDENCE-AND-SOURCE-REGISTER.md`](../planning/01-EVIDENCE-AND-SOURCE-REGISTER.md) §3 plus `PERMITWISE_EVIDENCE_DOSSIER.md` over the same PermitWise findings — this register's CONFLICT-2026-10-01 corresponds to their CONFLICT-018 and RISK-011 ⇔ our R-SEC-09. Neither file supersedes the other: the dossier owns module depth, this matrix owns the cross-register disposition log. `CAP-026`/`CAP-027` in `02` follow the sibling numbering (rights matrix / departure delta) to keep one vocabulary.

| ID | Sev | Affected files | Competing claims (doc vs evidence) | Disposition | Owner action | Blocker status |
|---|---|---|---|---|---|---|
| CONFLICT-2026-10-01 | P0 | `docs/decisions/ADR-0017-permitwise-modular-architecture.md:43–61` (Proposed) vs `server.ts:7010,7021`, `src/services/permitwise/DepartureDeltaService.ts:492–582`, `DepartureDeltaSimulator.tsx:136` | ADR requires RequireAuth+TenantAuthGuard on every PermitWise endpoint and server-side-only verdicts; code registers limiter-only public routes that never verify tokens and computes verdicts client-side. ADR is intent (never approved); code is E1 fact. | Recorded as risks R-SEC-09/R-SEC-10 + IVM rows; ADR left untouched (Proposed). | Ratify or reject ADR-0017 and gate SEC-010/011 remediation; do not release paywall/statutory-verdict features until closed. | BLOCKING for PermitWise release-trust; non-blocking otherwise. |
| CONFLICT-2026-10-02 | P2 | `docs/planning/03-FEATURE-PORTFOLIO.md:369,383,397` vs `server.ts:7010,7021` | Portfolio claims three permitwise POST routes that do not exist; actual surface differs in verb and path. | Registered via `SPEC-UPDATE` in `14-SPECIFICATION-UPDATE-REGISTER.md` (portfolio body outside audit edit scope); cross-referenced by R-DOC-05. | Owner corrects the portfolio route list. | None. |
| CONFLICT-2026-10-03 | P1 | `AGENTS.md` §13 + `src/agent-core/AGENTS.md:37–45` + `registry.ts:55–57` vs `envSolar.ts:64`, `neighborhoodProfile.ts:156`, `server.ts:702–720,1674,4349` | Rule states the proxy allowlist is the egress enforcement boundary and missing hosts "break production"; code reaches both hosts by direct fetch, so calls succeed and the allowlist is not their boundary. | Recorded as R-OPS-02 + IVM row; wording correction proposed in `AUDIT-2026-10-PROTECTED-CHANGE-PROPOSALS.md`. | Reconcile lists and amend the rule's enforcement wording, or re-scope the rule to proxied hosts. | None (contract drift, no observed breakage). |
| CONFLICT-2026-10-04 | P2 | `AGENTS.md:238` ("~line 610") vs `server.ts:702` | Dual-write pointer cites a stale anchor. | Proposed cite fix in PROPOSALS file (§13 not in approved edit scope). | Owner applies cite fix. | None. |
| CONFLICT-2026-10-05 | P2 | `AGENTS.md:29` vs `package.json:126` (+no `engines` anywhere; `firebase.json:10` nodejs24; `ci.yml:80` Node 22) | Vite cite pointed at the tailwindcss line; "Node 22" is CI-only, not a manifest-declared runtime. | RESOLVED in B5-P approved edit (cite corrected, caveat added). | — | Closed. |
| CONFLICT-2026-10-06 | P2 | `AGENTS.md:56` + `docs/engineering/domains/spatial-and-projections.md:36–40` vs `SpatialComputationService.ts:380–382` | Docs said `toEPSG3857` "clamps" latitude; code throws on out-of-range values (a rejection guard, not a clamp). | RESOLVED in B5/B5-P edits (both docs corrected; guard intent preserved). | — | Closed. |
| CONFLICT-2026-10-07 | P2 | `docs/engineering/domains/tenancy-and-authorization.md:33–43` vs `firestore.rules:82,100,118,132,162,176` | Helper line cites drifted (e.g. `isSelfEscalatingCreate()` cited at 183, actual 176; `isPrivilegedRoleValue` cited at 166, actual 162). | Verified helper definitions corrected (82/100/118/132/162/176); guard-block cites (198–235) and Algolia server cites left UNVERIFIED, flagged for next pass. | Re-verify remaining line anchors. | None. |
| CONFLICT-2026-10-08 | P1 | `src/db/schema.ts` (Drizzle tables) vs `src/db/postgres-planning-schema.sql` (raw SQL tables); `src/db/drizzle.config.ts:61` `out:"./drizzle"` with no such dir | Two disjoint PostgreSQL table vocabularies, zero overlap, no migration record; system of record unknown per entity. | Recorded as CONFLICTING in IVM; NOT a documentation defect to "fix" — an architectural ownership question. | Owner declares authority per entity; until then no doc may assert either as THE schema. | Blocks any migration-planning claim; none else. |
| CONFLICT-2026-10-09 | P3 | Interim investigator claim (`arcGisQuery.ts` orphaned) vs `cctFeatureTools.ts:65` import | First-pass claim retracted by second-pass evidence within AUDIT-2026-10 before publication. | IVM row marked SUPERSEDED; retraction logged in the execution ledger — example of §10 discipline. | — | Closed. |
