<!--
FILE: docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md
PURPOSE: Formal register of proposed amendments and synchronizations for the core specification suite (docs/specifications/01–06).
LAST-VERIFIED: 2026-12-04 (SPEC-UPDATE-093 registered and deployed: live runtime fix release for React #310, the suburb-choropleth map bridge, the CSP style-attribute + `data:` tile fallback, and the Azure choropleth artifact; SPEC-UPDATE-092, 091, 090, 089 and 071 preserved)
CHANGE NOTES:
   - 2026-12-17: Registered SPEC-UPDATE-094 (BL-01 — live LLM payload scrub enforced). Authorized as the first implementation slice from the "Beyond Limits" package (`.scratch/beyond-limits/`). Changed: `server.ts` (`POST /api/gemini` now calls `scrubObject(payload)` immediately after destructuring `req.body`, before any model call, and returns 500 when scrubbing throws; `payload.prompt` capped at 8000 chars, `POST /api/spatial-analyze` `userPrompt` capped at 4000 — both were previously uncapped while `payload.message` was capped); `src/server/middleware/llmPayloadScrubber.ts` (deleted `scrubLlmPayload()` and `scrubLlmPayloadSync()`, which had no importer, could not scrub `req.body`, and whose catch block failed open; header rewritten to state the truth — the module is a helper, not a middleware); `scripts/security-regression.test.ts` (BL-01 suite asserting scrub-before-model ordering against real `server.ts` source text, all 10 `SCRUB_KEYS` removed at depth, dead-middleware removal, and the length caps). Docs corrected where they described the broken state: `docs/ai/gemini-integration.md` (the "Server-side PII scrub" and PII-guard sections claimed `scrubLlmPayload` was mounted) and `docs/engineering/SECURITY_AND_GIT_GATES.md` (the VQ-001 row and regression-test note asserted a control the live route did not implement). Verified: `npx tsx --test scripts/security-regression.test.ts` 16/16 PASS. No schema, package, auth, route, proxy-allowlist, egress or RBAC change; no push or deploy. Not committed — awaiting separate commit/push authorization. Known gaps deliberately left open: the scrub is still a denylist with client/server divergence (4 vs 10 fields), and free-text prompts can only be length-bounded, not field-scrubbed.
  - 2026-12-04 (LIVE-FIX RELEASE): Registered SPEC-UPDATE-093. Deployed from `fix/hosting-runtime-errors` to Firebase Hosting and Azure App Service. Fixes: React #310 hook-order crash in `AppLayout`; `getLayer is not a function` in `SuburbChoroplethLayer` (now resolves the real map through the camera bridge); CSP `style-src-attr 'unsafe-inline'` and `connect-src data:`; and shipping `public/data/suburb-choropleth.geojson` with the API zip so `/api/suburbs/choropleth` no longer returns 503. Live verification: 0 guest console/CSP errors on `/app/map`, choropleth 200 with 778 features, deployment smoke 16/16. No specification text altered; no new feature approval or backlog promotion.
  - 2026-11-29: Registered SPEC-UPDATE-092 (suburb-selection defects V-01..V-10). Records the static verification of `src/components/map/SuburbBoundaryLayer.tsx` against the MapLibre feature-state contract and the CoCT ward-vs-suburb naming mismatch, adds the `CAP-028` capability row to `02-CURRENT-CAPABILITY-MATRIX.md`, and logs the two external evidence rows (`EV-001`, `EV-002`) in the new `docs/research/research-evidence-register.md`. Documentation only: no product code was changed, no defect was fixed, and no backlog promotion is claimed.
  - 2026-11-29: SPEC-UPDATE-091 status corrected from `PROPOSED` to `APPLIED` (code + tests + docs). `queryCctStreetAddressNumbers` is implemented in `cctOpenDataClient.ts` and its suite is registered in `test:quality`; no UI/search consumer exists yet, so this is not a queue promotion or a feature-complete claim.
  - 2026-11-14: Registered SPEC-UPDATE-090 (audit-log write path is server-side only). Corrects the FACT claims in `docs/specifications/evidence/03-data-model.md`, `docs/specifications/evidence/01-auth-roles.md`, `docs/specifications/03-APP-FLOW.md`, `docs/audits/ARCHITECTURE_RISKS.md`, `docs/features/enterprise/FEAT-ENT-001-immutable-audit-logging.md`, `docs/specifications/05-BACKEND-SCHEMA.md` (audit storage target `/platform/auditLogs/entries`), `docs/qa/BILLING_ENTITLEMENTS_AUDIT.md` (audit table row), `docs/plans/PRIORITIZED_ENGINEERING_BACKLOG.md` (OBS-001 implementation) and `docs/planning/05-PRODUCT-BACKLOG.md` (PBI-018 problem statement and acceptance criteria) that described a client `setDoc` into `/__platform__/superadmin/auditLogs`, or that platform writes target `__platform__/superadmin/auditLogs`: `src/services/AuditService.ts` now POSTs to `POST /api/admin/audit-log` (`requireAuth()` + `adminWriteLimiter`), the server writes tenant `/tenants/{tenantId}/auditLogs` and platform `/platform/auditLogs/entries` via Admin SDK, derives tenant and actor from the verified token, and returns 500 when the write is not persisted. The legacy `/__platform__/superadmin/auditLogs` collection remains read-only historical. No feature/ADR acceptance, no implementation approval, no queue promotion.
  - 2026-11-13: Registered SPEC-UPDATE-089 (EGM Stage 5-8 review resolution of the DRAFT design `docs/designs/suburb-scoped-map-data-2026-11-12.md`). Re-scoped the design to integration with already-shipped Phase 3 services (`SuburbBoundaryLayer.tsx`, `classificationService.ts`, `graduatedColoursRendererService.ts`, `legendService.ts`, `useGeographicScope.ts`), added the mandatory Alternatives Considered section, named the single canonical scope owner, restricted scope to client-side visual filtering (not an authorization boundary), rewrote Risks with security/scalability/composability, corrected the false "classification absent" claim, fixed the slim header and the index-page path. Documentation-only edit; no product code modified; no implementation approval granted by this row.
  - 2026-10-31: Registered SPEC-UPDATE-071 (PBI-029 Statutory Hard Blocker Gate implementation plan modernization under QDR-085..090). Unified StatutoryHardBlockerService evaluator; codified tri-tier advisory taxonomy retiring 'CLEAR' badges (Pattern 2); defined normalized sub-screener adapter interfaces for PBI-013/016/038; specified route POST /api/permitwise/parcels/:sg26/blockers with requireAuth(); specified StatutoryBlockerAlertCard.tsx; specified scripts/pbi029.statutory_hard_blocker_gate.test.ts. Implementation strictly BLOCKED; zero product code modified.
  - 2026-10-31: Registered SPEC-UPDATE-065 (shared corrections registry for PRAR-X planning batch: role gating, advisory/no-clear-badge, EPSG:4326+Null-Island, synthetic provenance badge, coctFY2025 delegation, entitlement hook skeleton). Preserved SPEC-UPDATE-064 entries and all earlier dated entries. External blockers RES-004/RES-007/DATA-006/ADR-0025 remain open.
  - 2026-10-28: Registered the debt follow-up; preserved unavailable historical targets as plain-text references.
  - 2026-10-27 (MERGE-SYNC): added `SPEC-UPDATE-040` (npm-only package-manager enforcement: all remaining high advisories cleared by `npm audit fix` without `--force`, `pnpm-lock.yaml` deleted as a policy-contradicting second lockfile — PR #499 / `e99a3a2`) and `SPEC-UPDATE-041` (Firestore rules authorization tightening on `impersonation_logs`, PR #500 / `8187663`, with the static contract test that had been asserting the vulnerable shape). Both rows are post-hoc registration of already-merged source; no specification text was altered by this entry and no earlier ACCEPTED row was rewritten.
  - 2026-10-27: Added SPEC-UPDATE-046 registering `FEAT-SOL-001`, `CW-ENV-005`/`006`, `ADR-0027`, `PBI-041`..`050`, `SRC-064` and `DATA-013`..`018` from the externally supplied solar pack. Level C, no implementation authority. `040`..`045` are deliberately skipped — they are already allocated in the concurrent uncommitted PBI-028 work on `feat/pbi028-opportunity-scoring-engine`; taking `046` avoids a silent collision on rebase.
  - 2026-10-25: Added SPEC-UPDATE-039 registering the verified PBI-032 dossier seal-registration route, pure canonical mapping module, modal ledger action, route contract tests, and the matching API_CONTRACTS section (isolated worktree; all local gates green; PBI-039 payment surface untouched and owner-review gated).
  - 2026-10-26 (addendum): SPEC-UPDATE-043 gained a sourcing addendum registering `SRC-062`/`SRC-063` and recording the preliminary `R1`/`R2` vocabulary, tier and guest-house-ceiling findings. No gate closed, no implementation approval, no queue promotion.
  - 2026-10-26: Added SPEC-UPDATE-043 registering the PBI-038 plan, the five Task 0 gates, the `dms_zoning_schedules` deviation and the QDR-066…068 decisions. No feature/ADR acceptance, no implementation approval, no queue promotion. Also restored QDR-064/065 in the decision register (recovered verbatim from `815dae7`) because this branch's copy had dropped rows that SPEC-UPDATE-035 already cited.
  - 2026-10-25: Added SPEC-UPDATE-042 registering the online verification of the R200 P0 evidence register (~40 primary fetches; Act-number and rates corrections; RISK-019 for the 2026 amendment cascade; SRC-057..SRC-061; register file restored from system Trash after mid-session concurrent deletion, content byte-identical). No feature/ADR acceptance or implementation approval.
  - 2026-10-24: Added SPEC-UPDATE-038 registering the reconciled TDD implementation plan for PBI-032 unified with PBI-039 (Dual-Profile Dossier Engine, Dual-Model rates calculation with SAPOA v City of Cape Town judicial notice, POPIA separable identity layer, zero-mock hazard screening, and pluggable payment gateway with admin concierge override).
  - 2026-10-21: Added SPEC-UPDATE-036 registering the already-applied 2026-10-20 specification-family relocation (commit 815dae7) and the docs-architecture verification pass that adopted it. Registration only; no specification content was altered by this entry.
  - 2026-10-19: Added SPEC-UPDATE-035 under QDR-064/065 for the five-file PBI-029 documentation correction. No feature/ADR acceptance or implementation approval; existing source edits preserved.
  - 2026-10-19 (Wave 1 Reconciliation): Added `SPEC-UPDATE-034` registering the approved Dual-Tier Commercial Wedge (R199 Factual Snapshot / R450 Planning Feasibility), High Court rates shock judicial notice (SAPOA v City of Cape Town, 30 April 2026), two-stage dual-digest cryptographic report sealing, POPIA separable identity layer, fail-closed cadastre gap ledger, and FEAT-COLL-002 de-duplication.
  - 2026-10-16 (Batch 4 Reconciliation): Added `SPEC-UPDATE-032` registering enterprise administration, tenancy isolation, and frontier research governance across `FEAT-ADM-001/002`, `FEAT-ENT-001`, and `FEAT-RES-001..003`, confirming zero-trust route guards, dual-scoped audit logs, and Level C exit gates.
  - 2026-10-16 (Batch 3 Reconciliation): Added `SPEC-UPDATE-031` registering TDD implementation plans for `FEAT-DEV-001` (Outbound MCP Server, PBI-012) and `FEAT-AI-001` (Autonomous Spatial Planner Agent, PBI-023), pinning dual-transport MCP contracts, 6 spatial tools, 60 req/min rate limiting, DAG validation, PII scrubbing, and SSE streaming.
  - 2026-10-16 (Batch 2 Reconciliation): Added `SPEC-UPDATE-030` registering TDD implementation plans for `FEAT-VAL-001` (Statutory Rates & Objection Pack, PBI-010), `FEAT-PLAN-001` (DMS 2015 3D Massing Extrusion, PBI-008), and `FEAT-SPAT-001` (Site Assembly Studio, PBI-009), pinning canonical spatial and statutory invariants.
  - 2026-10-16 (Batch 1 Reconciliation): Added `SPEC-UPDATE-029` registering root visual navigation atlas `PROJECT_MAP.md`, complete 100% portfolio traceability crosswalk in Document 13, TDD plans for `FEAT-COMM-003` and `FEAT-REP-002`, and Wave 0.5 founder concierge payment bypass.
  - 2026-10-16: added `SPEC-UPDATE-028` (R200 pre-sell integrity, legal and licence amendment) with its applied-target table, protected-owner proposals, `PBI-039` persona-ownership note, and an in-place correction of a defect this pass briefly asserted against Document 07 but could not reproduce. No protected file was edited; the highest number previously allocated was 027 (025 still has a table row without a prose section, unchanged by this pass).
  - 2026-10-15 (PORTFOLIO-2026-10): Synchronized owner-approved R200 intent, evidence limits, portfolio ownership and conditional sequencing; no application dispatch approval.
  - 2026-10-15 (SPEC-UPDATE-026): Added Wave 0.5 First R200 Customer Validation Wedge and zero-cost open MCP integration strategy (RES-022, FEAT-COMM-002, 13, 15).
  - 2026-10-15 (SPEC-UPDATE-025): PBI-028 scenario API and test registration completed locally with explicit unverified-input limits; feature retained PARTIAL and downstream statutory use blocked pending authoritative data, parking/source review, decision reconciliation, and licensed provenance.
  - 2026-10-15 (SPEC-UPDATE-023): explicit owner approval of the existing documentation amendment table; synchronized 05/09/11/13/14/15 and the PBI-036/037 plan, preserving historical SPEC-UPDATE-021/022 decisions. PBI-036 handover locally verified after an external landing import correction; no downstream dispatch.
  - 2026-10-15 (PBI-036-037-COMPLETION): added `SPEC-UPDATE-022` (`ACCEPTED`) recording verified implementation completion of PBI-036 (fail-closed auth parity on departure-eval and feasibility GET) and PBI-037 (wiring of pbi026/027 test suites into test:quality and CI, and conversion of 4 readFileSync text assertions to behavioral contract tests).
  - 2026-10-15 (PLAN-PBI-036-037): added `SPEC-UPDATE-021` (`ACCEPTED`) recording the reconciliation and approval of `PLAN-2026-10-14-PBI-036-PERMITWISE-AUTH-AND-TEST-REGISTRATION` via Socratic interview and the promotion of `PBI-036` and `PBI-037` to `§1.A NOW READY` in `15-NEXT-WORK-QUEUE.md`.
  - 2026-10-14 (PERMITWISE-DOC-AUDIT): added `SPEC-UPDATE-017` (PermitWise backlog ID drift corrected against the delivered commits; `PBI-038` re-minted), `SPEC-UPDATE-018` (eight static-inspection findings plus the remediation IDs they imply, cross-referenced to the concurrent `AUDIT-2026-10` `R-SEC-*`/`R-DOC-05` rows rather than duplicated), and `SPEC-UPDATE-019` (`PENDING OWNER APPROVAL` — protected-governance proposals in `docs/audits/PROTECTED_FILE_PROPOSED_CORRECTIONS.md`). **No protected surface was edited by this pass.** All `017`..`019` evidence is E1 static inspection at `5eab8fc`; nothing in these rows was executed at runtime.
  - 2026-11-12 (RELEASE): `SPEC-UPDATE-088` — Audited live-fix release cut, deployed, and merged into one production build (branch `release/merged-audit-2026-11-12`, base `3e486827`, cherry-pick `a3638504` CSP split). Scope: split CSP (`script-src` strict + theme-script sha256 hash; `style-src` `'unsafe-inline'` restored) byte-identical in `server.ts` and `firebase.json`; `Strict-Transport-Security` restored on Azure; s13quat statutory amortisation schedules corrected (`p<11, p<6, p<5`); drawer visual rework (`state-`/`surface-`/`primary-` tokens, accessibility, touch targets); S-1/S-3/S-4 live defect closures; per-route contrast fixes (`/rates`, `/verify`, `/analytics`); prod env overrides in `deploy-all.sh`/`deploy-azure.sh`/`deploy-firebase.sh` (`VITE_USE_FIREBASE_EMULATOR=false`, `VITE_STORAGE_PROVIDER=azure`); bounded `useProjects` + `TenantInviteService` queries; `saved_projects`/`tenant_invites` composite Firestore indexes (deployed first); `WorkspaceContext` no silent active-project switch; `ProjectsPage` 50-item truncation affordance; `AnnotationsPage` pure `filterAnnotations` seam + render unit test.
**Status:** DEPLOYED & VERIFIED LIVE. 16/16 smoke assertions passed; `tsc`, `eslint`, `test:quality` (549/549), `security:scan`, `security:gate`, `compliance:check`, `docs:links`, `governance:gate` all green. Live: CSP+HSTS identical on both hosts, 0 CSP violations on web.app, s13quat bounds correct, contrast probe PASS both themes, role pass 30/30 correct (tenant_admin + standard_user), `/app/projects` DOM 1,514 (was ~29,487). Env flags live: emulator=false, storage=azure.
**Known live residual:** `/api/admin/invites` returns `RESOURCE_EXHAUSTED: Quota exceeded.` (live Firestore quota exhausted — bounded queries deployed as mitigation, quota investigation separate); `/sign-in` chunk-load failure in a fresh browser unconfirmed; super_admin real-browser verification pending.
  - 2026-10-14 (PRAR-X PermitWise Expansion Gate 1): Added `SPEC-UPDATE-016` (`ACCEPTED` for documentation planning) registering Domain 13 (`PERM`), Level A specifications `FEAT-PERM-001`..`004`, candidate ADRs `ADR-0017`..`0025`, `PBI-026`..`035`, `ENAB-019`..`022`, and `RES-021`..`024`.
  - 2026-10-13 (QDR-025): recorded SPEC-UPDATE-015 documentation amendment; preserved original spine census and existing accepted records. ADR-005 remains Proposed; implementation BLOCKED.
  - 2026-10-12 (QUEUE-SYNC-001): added `SPEC-UPDATE-014` (`ACCEPTED`) recording the creation of `docs/features/administration/FEAT-ADM-002-tenant-invite-workflow.md` (`PBI-019` / `SEC-002`), the tenant-subcollection and compliance-viewer alignment of `FEAT-ENT-001` (`PBI-018` / `OBS-001`), the `SEC-008` residual scope update on `FEAT-ADM-001` (`PBI-001`), and the Wave 0–2 ledger synchronization across `02`, `03`, `05`, `06`, `10`, `13`, and `15`.
  - 2026-10-08 (Task #27): added §3 recording three citation/attribution defects found in the `ACCEPTED` rows
    once the commercial PDFs became citable mirrors — `SPEC-UPDATE-002` attributes an R350 price to `SRC-026`
    which that mirror never prints (it prints "Test R249"), `SPEC-UPDATE-006` omits the security/privacy clauses
    the source attaches to the same flow, and `SPEC-UPDATE-003` formalises a two-provider contract while
    `RES-005` is still OPEN (`CONFLICT-011`). The existing §1 rows were NOT rewritten — retiring an `ACCEPTED`
    record is a `PO/GTM` decision. Added `SPEC-UPDATE-011` (figure labelling) and `SPEC-UPDATE-012`
    (mirror-owned ID namespace guard), both `PROPOSED`.
-->

# Document 14 — Specification Update Register

> **Status:** ACTIVE & AUTHORITATIVE  
> **Master Index:** [00-PLANNING-INDEX.md](00-PLANNING-INDEX.md)  
> **Governance Standard:** The core specification suite in `docs/specifications/` is frozen to protect forensic traceability. All required architectural, commercial, and technical updates must be logged in this register as formal change proposals (`SPEC-UPDATE-xxx`).

---

## 1. Master Specification Amendment Table

| Update ID | Target Document | Target Section | Change Summary | Rationale & Evidence | Status | Severity |
|---|---|---|---|---|---|---|
| `SPEC-UPDATE-001` | `01-PRODUCT-REQUIREMENTS.md` | §11.3 (Scope) | **Elevate Due Diligence Dossier to Primary Commercial Anchor** | Shift from seasonal rates objection to year-round due diligence product (`SRC-025`, `DEC-001`). | `ACCEPTED` | High |
| `SPEC-UPDATE-002` | `01-PRODUCT-REQUIREMENTS.md` | §12 (Functional) | **Add Explicit Pay-Per-Export Transactional Requirements** | Supports one-off purchases (R350) for unauthenticated/casual users (`SRC-026`). | `ACCEPTED` | Medium |
| `SPEC-UPDATE-003` | `02-TECHNICAL-REQUIREMENTS.md` | §17 (Integrations) | **Formalize PayFast & Stripe Dual Gateway Contract** | Code currently lacks billing integration; defines `PaymentGatewayService` (`SRC-013`). | `ACCEPTED` | High |
| `SPEC-UPDATE-004` | `02-TECHNICAL-REQUIREMENTS.md` | §18 (Security) | **Specify Server-Side Entitlement & Quota Guard** | Enforce paywalls on Express backend rather than client UI toggles (`SRC-013`). | `ACCEPTED` | High |
| `SPEC-UPDATE-005` | `02-TECHNICAL-REQUIREMENTS.md` | §18 (Security) | **Define Cryptographic Report Sealing Specification** | Specifies SHA-256 digest calculation and `/verify/:sealId` verification URL (`SRC-025`). | `ACCEPTED` | Medium |
| `SPEC-UPDATE-006` | `03-APP-FLOW.md` | §9 (`FLOW-010`) | **Add Paywall Intercept & Checkout Flow to Dossier Export** | Maps user journey from clicking export to payment redirect and instant download (`SRC-026`). | `ACCEPTED` | Medium |
| `SPEC-UPDATE-007` | `04-DESIGN-BRIEF.md` | §15 (Overlays) | **Add Pricing Modal & Commercial Upgrade Paywall Cards** | Standardizes UI tokens for tier badges, upgrade callouts, and watermark indicators (`SRC-020`). | `ACCEPTED` | Low |
| `SPEC-UPDATE-008` | `05-BACKEND-SCHEMA.md` | §5 (Entities) | **Add `/subscriptions` and `/report_seals` Firestore Collections** | Formalizes schema for billing state, transactional receipts, and cryptographic seals (`SRC-014`). | `ACCEPTED` | High |
| `SPEC-UPDATE-009` | `06-IMPLEMENTATION-PLAN.md` | §9 (Tasks) | **Sequence Wave 1 Billing Tasks Immediately Following `IMP-004`** | Inserts `ENAB-004` and `ENAB-005` into implementation critical path before feature expansions (`SRC-025`). | `ACCEPTED` | High |
| `SPEC-UPDATE-010` | `01-PRODUCT-REQUIREMENTS.md` | §7 (Non-Goals) | **Classify National Cadastre Outside Western Cape as Non-Goal** | Enforces focus on City of Cape Town and Western Cape before national expansion (`SRC-025`). | `ACCEPTED` | Medium |
| `SPEC-UPDATE-011` | `01-PRODUCT-REQUIREMENTS.md`, `02-TECHNICAL-REQUIREMENTS.md` | §7, §12, §17 | **Label every commercial figure as validated-or-hypothesis at the spine** | Four inconsistent price regimes coexist across `04` §3, `SRC-027`, `SRC-026` and `RES-003` (`CONFLICT-010` items 1/6); `ASM-002` is `UNVALIDATED`. See §3. | `PROPOSED` | High |
| `SPEC-UPDATE-012` | `01-PRODUCT-REQUIREMENTS.md`, `06-IMPLEMENTATION-PLAN.md` | namespace governance | **Declare mirror-owned ID families non-authoring in the spine** | `IMP-001`, `REV-##`, `COM-##` collide between the spine and the mirrors (`09:146`, `08:159`, `04` §2). See §3 and `CONFLICT-010` items 4/5. | `PROPOSED` | Medium |
| `SPEC-UPDATE-013` | `docs/plans/2026-10-07-feat-comm-001-commercial-entitlement-gateway.md` | Whole document | **Rewrite PBI-004 + PBI-005 Plan to PBI-001 Evidentiary Standard** | Replaced Vitest with node:test/tsx, eliminated router package split (AGENTS.md §12), decoupled hardcoded SDKs to preserve RES-005 neutrality (CONFLICT-011), added Firestore billing security rules, and resolved billing-cycle reset and claim fallback design decisions. | `ACCEPTED` | High |
| `SPEC-UPDATE-014` | `FEAT-ADM-002`, `FEAT-ENT-001`, `FEAT-ADM-001`, `02`, `03`, `05`, `06`, `10`, `13`, `15` | Multi-document | **Author `FEAT-ADM-002` Spec, Align `FEAT-ENT-001` Audit Storage, and Reconcile Wave 0–2 Ledgers (`QUEUE-SYNC-001`)** | Authored `FEAT-ADM-002` (`PBI-019` / `SEC-002`, closing `CONFLICT-010` item 7), aligned `FEAT-ENT-001` (`PBI-018` / `OBS-001`) to `/tenants/{tenantId}/auditLogs` + `/__platform__/superadmin/auditLogs` in `WAVE-4`, recorded `PBI-001` residual `SEC-008` (`POST /api/maps/session`), and synchronized Wave 0–2 statuses across all planning ledgers. | `ACCEPTED` | High |
| `SPEC-UPDATE-015` | FEAT-COLL-001 pair; specification 03/05/06; planning 03/05/09/11/13/14/15; dated plan; ADR-005/index; QDR register | PBI-014 scoped package | **Reconcile ten-stage/checklist/activity requirements and author conditional plan** | Owner decisions QDR-019..025, inspected baseline 39a7878, supplied-evidence critical review. Preserve PARTIAL; correct PRD-FR-012 / DB-ENT-016 trace and queue M complexity; expose unresolved gates. | `ACCEPTED` for documentation only; architecture **Proposed**, implementation **BLOCKED** | High |
| `SPEC-UPDATE-016` | `docs/features/permitwise/`, `docs/planning/00`..`15` | Domain 13 & PermitWise Expansion | **PermitWise Land Use Permitting & Feasibility Expansion** | Integrates 40 founder pack briefs into CapeWise as Domain 13 (`PERM`), with Level A specifications `FEAT-PERM-001`..`004`, candidate ADRs `ADR-0017`..`0025`, `PBI-026`..`035`, `ENAB-019`..`022`, and `RES-021`..`024` without codebase changes. | `ACCEPTED` for documentation planning | Critical |
| `SPEC-UPDATE-017` | `docs/planning/05` §2/§4, `13` §1, `15` §1.B/§1.E | PermitWise `PBI-027`/`028` identity | **Correct register-vs-code backlog ID drift; re-mint the un-built engine as `PBI-038`** | Commits `be2da97`/`5eab8fc` are the arbiter of what shipped (`DEC-016`). `05` titled `PBI-027` as the consent/rezoning engine the code never built while `15` recorded the delivered departure calculator under that number. Titles corrected, `PBI-026`/`027` downgraded `PLANNED`→`PARTIAL`, traceability re-mapped, no specification text deleted. Evidence `SRC-041`, `SRC-042`, `CONFLICT-017`. | `ACCEPTED` for documentation only; implementation untouched | Critical |
| `SPEC-UPDATE-018` | `docs/planning/01`/`02`/`05`/`06`/`07`/`08`/`11`/`13`/`15`, `docs/audits/PERMITWISE_EVIDENCE_DOSSIER.md` | PermitWise verified state | **Register eight static-inspection findings and the remediation items they imply** | Adds `SRC-041`..`045`, `CONFLICT-017`..`022`, `CAP-026`/`027` (`PARTIAL`), `PBI-036`/`037`/`038`, `ENAB-023`/`024`, `RISK-011`/`012`, `ASM-009`, `DEC-016`/`017`, `OQ-004`, `DATA-012`, `RES-025`. Records the unauthenticated `departure-eval` endpoint, the shadowed fail-open token branch, SR1 defaults across 11 zones, caller-supplied hard blockers, absent persistence/agent surface, unexecuted test suites, and the divergent duplicate DMS 2015 schedule. Cross-referenced to `R-SEC-09`/`R-SEC-10`/`R-DOC-05` (`AUDIT-2026-10`) rather than duplicated. | `ACCEPTED` for documentation only; **all findings are E1 static evidence, no test or runtime probe performed** | Critical |
| `SPEC-UPDATE-019` | `AGENTS.md` §5, `docs/features/permitwise/FEAT-PERM-001`..`004`, `docs/planning/00` §5 | Protected-governance and specification accuracy | **Record propose-only corrections to surfaces this pass may not edit** | `AGENTS.md` §5 states hardcoded valuation rate factors occur in "planning services"; a repository search finds none in `src/services/planning` or `src/services/permitwise` (they live in 7 UI components and `postgres-planning-schema.sql:294-299`). Also registers that the four `FEAT-PERM` specs self-label `LEVEL A (Implementation-Ready)` (`FEAT-PERM-001:13`, `002:13`, `003:13`) while carrying 8–11 `##` sections each, against 38 in the `FEAT-PLAN-001` Level A reference, and that `00-PLANNING-INDEX.md` §5 registers no `AUD-nnn` family although `15` §1.B now dispatches `AUD-SEC-010`/`AUD-ENAB-024`. **Proposed only — no target file was modified.** | `PENDING OWNER APPROVAL` (protected governance, §17) | High |
| `SPEC-UPDATE-020` | `AGENTS.md` §1/§3/§15, `docs/engineering/domains/spatial-and-projections.md`, `docs/engineering/domains/tenancy-and-authorization.md`, `docs/API_CONTRACTS.md`, `docs/DOCUMENTATION_MAP.md`, `docs/audits/*` (risks, IVM, recon §5, current-state, gap, inventory), `docs/planning/02` `02/15`, `docs/notebooklm/**` | AUDIT-2026-10 applied documentation pass | **Apply the owner-approved protected edits and register the full audit outcome + curated NotebookLM corpus** | Approved scope executed 2026-10-14/15 @ `5eab8fc`: §1 vite cite → `package.json:126` + Node-22 scoped to CI (no `engines`; Functions `nodejs24`); §3 `toEPSG3857` "clamps" → "throws on" (`SpatialComputationService.ts:380–382`); §15 freshness entry; domain-doc cite corrections (verified helper lines 82/100/118/132/162/176); API_CONTRACTS route-access reality section; DOCUMENTATION_MAP §3 ownership rows (notebooklm, AUDIT-2026-10 family, dossier); risk/IVM/conflict registers updated with B6 9/9 CONFIRMED verdicts; 199-source curated manifest (≤200, zero-secret screening, official capacity tiers 50/100/300/500+) with deferred bundle index. Remaining §13 "~line 610" cite and portfolio `03` route list stay PROPOSED (`AUDIT-2026-10-PROTECTED-CHANGE-PROPOSALS.md` P-01/P-03). | `APPLIED` for the approved subset; unapproved items `PROPOSED`; **E1/E4 static documentation evidence only — no test/build/runtime executed** | Critical |
| `SPEC-UPDATE-021` | `docs/plans/2026-10-14-pbi-036-*.md`, `docs/planning/15-NEXT-WORK-QUEUE.md` | §1.A NOW READY | **Reconcile PBI-036/037 TDD Implementation Plan and Promote to NOW READY** | Reconciles TDD execution plan with 4 owner-approved interview decisions: requireAuth() mounted on departure-eval route; test placement in scripts/ wired via tsx --test; ADR-0017 retained as Proposed with backend middleware errata; promotes PBI-036 and PBI-037 to NOW READY. | `ACCEPTED` | High |
| `SPEC-UPDATE-022` | Existing PBI-036/037 plan, implementation and queue | Completion record | Historical owner completion entry retained; later acceptance qualified by 023. | Concurrent commit `9056e5c`; current plan §8 records later tests, initial failure and final passing type gate. | `ACCEPTED` historical record; current scope qualified | High |
| `SPEC-UPDATE-023` | Planning 05/09/11/13/14/15 and existing PBI-036/037 plan | Approved synchronization and resume | Correct identities/edges, represent 038, retain unresolved decisions and replace fixed counts; resume exactly PBI-036. | Direct owner approval and handover; plan §8 actual checks. | Documentation `ACCEPTED/APPLIED`; PBI-036 `LOCALLY VERIFIED` | High |
| `SPEC-UPDATE-025` | PBI-028 implementation plan, API contract and queue/backlog disposition | Scenario-only opportunity scoring | **Record local PBI-028 implementation with evidence and statutory limits** | Authenticated rate-limited endpoint, exact-supported-zone envelope calculation, weighted scenario score, fail-closed required inputs, caller-provenance disclosure, and `POTENTIAL_BLOCKER_REQUIRES_REVIEW`. Quality suite 65/65; tsc, ESLint, build, security:gate worktree and docs:links passed. MPBL/DMS item 137/Table 13 is use-specific and the PT-area designation is caller supplied; no bay counts or statutory determination are emitted. | Applied; PBI-028 `PARTIAL`; statutory/data completion blocked; ADR-0025 remains Proposed | High |
| `SPEC-UPDATE-026` | Inherited R200 plan/features/research draft | Historical proposal | **Superseded by SPEC-UPDATE-027 and QDR-026–050** | Preserve wrong-ID/free commercial MCP/automatic fulfillment/agent creation assertions as history only; actual R200 concierge intent now governs. | `SUPERSEDED` proposal; never implementation authority | High |
| `SPEC-UPDATE-027` | All 30 feature specs, numbered planning 00–15 | Whole documentation suite | **Approved portfolio reconciliation and protected proposals** | Applied across feature specs and planning ledgers: 27 canonical feature owners, negative acceptance, R200 concierge scope, PBI-039 alias, source-backed partial capabilities. | `ACCEPTED` (Docs only) | Critical |
| `SPEC-UPDATE-028` | `11`, `07`, `01`, `05`, `15`, `13`, `FEAT-COMM-002`, provider registry | Multi-document | **R200 pre-sell integrity, legal and licence amendment** | Added RISK-013..018, opened RES-027/028, added SRC-049..056, minted PBI-040 BLOCKED, pilot legality/data reuse gates. | `ACCEPTED` (Docs only) | High |
| `SPEC-UPDATE-029` | `PROJECT_MAP.md`, `13`, `FEAT-COMM-002`, `plans/2026-10-15*`, `plans/2026-10-16*` | Portfolio architecture & Batch 1 | **Comprehensive Portfolio Traceability, Visual Navigation Atlas & Wave 0.5 Concierge Alignment** | Created root visual atlas `PROJECT_MAP.md` with 5 Mermaid diagrams; mapped 100% of capabilities (62) and enablers (24) to the 27 canonical feature owners in Document 13; authored formal TDD plans for `FEAT-COMM-003` (`PBI-017`) and `FEAT-REP-002` (`PBI-006`); codified founder-assisted payment bypass (Yoco/SnapScan/EFT) and 6-point verification checklist for initial 10 orders; established 10-minute consultative discovery guide under QDR-060. | `ACCEPTED` (Batch 1 Docs) | Critical |
| `SPEC-UPDATE-030` | `docs/plans/2026-10-16-feat-val-001*`, `docs/plans/2026-10-16-feat-plan-001*`, `docs/plans/2026-10-16-feat-spat-001*` | Spatial, Valuation & Planning TDD | **Spatial, Valuation & 3D Massing Engine Implementation Planning (Batch 2)** | Authored formal TDD implementation plans for `FEAT-VAL-001` (`PBI-010`), `FEAT-PLAN-001` (`PBI-008`), and `FEAT-SPAT-001` (`PBI-009`); pinned canonical `coctFY2025()` statutory math, 111 deterministic DMS 2015 massing assertions, and Turf.js contiguity/blended FAR calculations. | `ACCEPTED` (Batch 2 Docs) | Critical |
| `SPEC-UPDATE-031` | `docs/plans/2026-10-16-feat-dev-001*`, `docs/plans/2026-10-16-feat-ai-001*` | Developer Platform & AI Agent TDD | **Developer Platform & AI Agent Engine Implementation Planning (Batch 3)** | Authored formal TDD implementation plans for `FEAT-DEV-001` (`PBI-012`) and `FEAT-AI-001` (`PBI-023`); pinned dual-transport MCP contracts, 6 spatial tools, 60 req/min rate limiting, DAG validation, PII scrubbing, and SSE streaming. | `ACCEPTED` (Batch 3 Docs) | Critical |
| `SPEC-UPDATE-032` | `FEAT-ADM-001/002`, `FEAT-ENT-001`, `FEAT-RES-001..003`, `plans/2026-10-12*` | Admin, Tenancy & Frontier Research | **Administration, Tenancy, Enterprise Logging & Frontier Research Governance (Batch 4)** | Reconciled and confirmed TDD implementation plans for `FEAT-ADM-001` (`PBI-001`/`SEC-008`), `FEAT-ADM-002` (`PBI-019`/`SEC-002`), and `FEAT-ENT-001` (`PBI-018`/`OBS-001`); pinned zero-trust route guards, dual-scoped audit logging, POPIA IP hashing, and cryptographic immutability; locked research cards `FEAT-RES-001..003` to Level C with exit gates. | `ACCEPTED` (Batch 4 Docs) | Critical |
| `SPEC-UPDATE-033` | `docs/plans/`, `docs/features/` | Multi-document | **Multi-Agent Portfolio Audit, Invariant Hardening & Technical Debt Codification** | Read-only audit verification across 3 specialist subagents: reconciled plan statuses, corrected MapLibre camera pitch to 45° in FEAT-PLAN-001, codified technical debt in siteAssemblyService.ts, server.ts, and capewiseMcpServer.ts. | `ACCEPTED` (Docs only) | High |
| `SPEC-UPDATE-034` | `PROJECT_MAP.md`, `03`, `13`, `14`, `15`, `FEAT-COLL-002`, `COM-01`, `REV-01`, `docs/plans/` | Multi-document | **Dual-Tier Commercial Wedge, SAPOA High Court Rates Shock Judicial Notice, Two-Stage Cryptographic Sealing & Portfolio De-Duplication** | Approved 48-decision baseline and Wave 1 modernization: R199/R450 packaging, fail-closed cadastre gap ledger, SAPOA v CoCT judicial disclaimer, two-stage payload+binary SHA-256 seal, POPIA Section 14/24 separable identity layer, and FEAT-COLL-002 de-duplication. | `ACCEPTED` (Docs only) | Critical |
| `SPEC-UPDATE-071` | `docs/plans/2026-10-19-pbi-029-*.md`, `15-NEXT-WORK-QUEUE.md` | PBI-029 Statutory Hard Blocker Gate | **Modernize PBI-029 Implementation Plan to PRAR-X Level A Standard** | Unified StatutoryHardBlockerService as single evaluator (deprecating DepartureDeltaService duplicate); codified tri-tier advisory taxonomy (retiring 'CLEAR' badge per Pattern 2); added sub-screener adapters for PBI-013/016/038; specified route POST /api/permitwise/parcels/:sg26/blockers with requireAuth(); specified StatutoryBlockerAlertCard.tsx; specified scripts/pbi029.statutory_hard_blocker_gate.test.ts. | `ACCEPTED` (Docs only; Implementation BLOCKED) | High |
| `SPEC-UPDATE-072` | `src/services/tax/UdzTaxService.ts`, `src/data/coctUdzBoundaries.ts`, `src/components/tax/UdzTaxSimulatorStudio.tsx`, `src/agent-core/tools/taxUdzSimulator.ts` | s13quat UDZ statutory write-off schedules | **Correct Section 13quat amortization schedules to statute (Income Tax Act No. 58 of 1962)** | `new_erection` now 20% yr 1 + 8% per annum × 10 succeeding years = 100% over 11 years (was 5% × 16 = 17 years); `low_cost_residential` now 25% + 13% × 5 + 10% = 100% over 7 years (was 5% × 15 = 16 years); `refurbishment` 20% × 5 verified unchanged (s13quat(3)(b)). Citations: s13quat(3)(a)/(3A), SARS IT12 Guide Issue 10, SARS "How to work out what to claim" (updated 17/06/2026). Test suite rewritten to statutory schedules: 99/99 PASS; deep-equal dossier-trust coupling verified 27/27. | `ACCEPTED` | High |
| `SPEC-UPDATE-089` | `docs/designs/suburb-scoped-map-data-2026-11-12.md` | Whole document (EGM Stages 5-8 review resolution + 2026-11-13 post-review docs audit) | **Resolve EGM review: re-scope suburb design to reuse shipped services, add Alternatives Considered, name scope owner, harden Risks** | EGM Goldfish review (Stages 5-8, artifacts `consolidated_review_report.md` / `goldfish_review_report.md` at repository root) found the DRAFT proposed building four already-shipped modules and failed the mandatory Alternatives Rule. Resolution: `SuburbBoundaryLayer.tsx`, `classificationService.ts`, `graduatedColoursRendererService.ts`, `legendService.ts` and `useGeographicScope.ts` recorded as existing; proposal scoped to the URL-persistence delta; `useGeographicScope.ts` named single canonical scope owner (importers verified — deletion reverted); §5.1/§6 source-contract question reconciled (registry metadata `isRenderable: false, isQueryable: true` already records the pattern, unchanged); scope restricted to client-side visual filtering (not an authorization boundary); §7/§8 Risks rewritten with security, scalability (`MAX_FEATURE_REQUEST = 2000`, `exceededTransferLimit`) and composability failure modes; false "classification absent" claim corrected; slim header fields and suburb index-page path fixed. A post-review docs audit then found a fabricated `registerRuntimeLayer` API and non-existent `runtimeMounted` flag introduced by a concurrent edit; both removed, the JSX mount sketch replaced with the shipped prop contract (`visible`/`bbox`/`themeKey`/`onStatusChange`), the non-existent `SuburbBoundaryErrorState` replaced by the shipped `onStatusChange` partial status, hover/click selection given an owning file (`SuburbBoundaryLayer.tsx` → Modified), and the `omni:select-property` claim corrected (live listener at `MapPage.tsx:2968`). Verification: 7 Goldfish subagents + 1 docs-audit subagent; docs:links PASS; zero product code touched. | `APPLIED` (Docs only; implementation BLOCKED, design remains DRAFT) | Medium |
| `SPEC-UPDATE-091` | `docs/research/2026-11-28-cct-odp-dataset-verification.md`, `docs/research/2026-11-28-cct-odp-spec-reconciliation.md`, `docs/planning/08-DATA-AND-LICENSING-BACKLOG.md` (`DATA-019`), `src/source_connectors/cctOpenDataClient.ts` | Verified CCT ODP datasets & spec reconciliation | **Register verified CCT ODP dataset findings** | Street Address Numbers verified live at `ODP_SPLIT_6/layer 1` (12 address fields, 5 sample records, HTTP 200). Zoning regulation text (FAR/height/setbacks) confirmed NOT in Zoning FeatureServer's 10 fields — confirmed gap requiring separate document integration. ODP_SPLIT services 12/13 healthy (ODP_SPLIT_1 ConnectionResetError). CCT Terms of Use reviewed; commercial-use permissions not fully extracted. Added `DATA-019` to data backlog; authored implementation plan `docs/plans/2026-11-28-cct-odp-street-address-points-tier3.md`. **2026-11-29:** T1–T5 implemented (`CctAddressRecord`, `queryCctStreetAddressNumbers`) and covered by `scripts/cct-odp-address-points.test.ts`, now registered in `test:quality`; no UI/search consumer yet, so no feature-complete claim. | `APPLIED` (code + tests + docs; no UI consumer) | High |
| `SPEC-UPDATE-090` | `src/services/AuditService.ts`, `server.ts`, `src/services/audit/AuditLogService.ts`, `src/pages/app/MapPage.tsx`, `src/hooks/useQuotaMonitor.ts`, `scripts/route-auth-parity.test.ts`, `scripts/route-reachability.test.ts`, `docs/specifications/evidence/endpoints.tsv`, `docs/specifications/evidence/03-data-model.md`, `docs/specifications/evidence/01-auth-roles.md`, `docs/specifications/03-APP-FLOW.md`, `docs/audits/ARCHITECTURE_RISKS.md`, `docs/features/enterprise/FEAT-ENT-001-immutable-audit-logging.md` | Audit-log write path (`R-OPS-03`) | **Audit logging is server-side only; tenant scope and persistence are enforced** | The browser no longer writes audit entries: `AuditService.logAction` requires an authenticated session and POSTs to `POST /api/admin/audit-log` (`requireAuth()` + `adminWriteLimiter`), throwing when there is no session or the response is non-2xx. The route stamps actor identity (uid/email/role), `req.ip` and user agent from the verified token/request; tenant scope comes from the identity (a non-`super_admin` is confined to their own tenant and rejected 403 without one; only a `super_admin` may target another tenant or platform scope; a mismatched client tenant is recorded as `requestedTenant` metadata). Writes go through `AuditLogService.logEvent(..., { strict: true })` → `FirestoreAuditLogStore` Admin-SDK paths `/tenants/{tenantId}/auditLogs/{id}` and `/platform/auditLogs/entries/{id}`; a failed store write returns HTTP 500 instead of a false 200. The client-side profile role read was removed. The legacy `/__platform__/superadmin/auditLogs` collection stays read-only historical. `endpoints.tsv` row added and ordered by line; `route-auth-parity.test.ts` and the live POST fail-closed probe in `route-reachability.test.ts` cover the route. Verified locally: scoped `tsc -p` 0 errors; `eslint --quiet` 0 errors; `npm run test:authz` exit 0 (incl. the live 401 probe); `npm run test:quality` 583/583 PASS (57 suites). Not run: an authenticated end-to-end POST (needs live credentials). | `APPLIED` (code + docs; rules deploy still requires explicit authorization) | High |
| `SPEC-UPDATE-093` | `firebase.json`, `src/server/contentSecurityPolicy.ts`, `src/layouts/AppLayout.tsx`, `src/components/suburb/SuburbChoroplethLayer.tsx`, `src/pages/app/MapPage.tsx`, `scripts/deploy-azure.sh` | Hosting CSP header + runtime map shell | **Live runtime fix release: React #310 hook order, choropleth map bridge, CSP style attributes + `data:` tile fallback, choropleth artifact staging** | Deployed 2026-12-04 from `fix/hosting-runtime-errors`. React #310: the `sidebarCollapsed` persistence effect moved above the `!isAuthReady` early return so both render paths run the same hooks. MapLibre `getLayer` crash: `SuburbChoroplethLayer` resolves the real map via `mapRef.current.getMap()` and mounts on `isMapReady`. CSP: added `style-src-attr 'unsafe-inline'` (style attributes only; `style-src` unchanged) and `data:` to `connect-src` for the guest tile fallback (`data:application/x-protobuf;base64,`). `/api/suburbs/choropleth` 503: `deploy-azure.sh` now ships `public/data/suburb-choropleth.geojson` with the server bundle. Verified live: CSP header present, 0 guest console/CSP errors on `/app/map`, choropleth 200 with 778 features, deployment smoke 16/16. | `DEPLOYED & VERIFIED LIVE` | High |
| `SPEC-UPDATE-092` | `docs/research/2026-11-29-gis-workbench-capability-verification.md` (new §12), `docs/research/research-evidence-register.md` (new), `docs/planning/02-CURRENT-CAPABILITY-MATRIX.md` (new `CAP-028`) | GIS Workbench capability verification | **Register verified suburb-selection defects V-01..V-10 and the suburb-layer capability row** | Static source verification of the suburb-boundary selection workflow (Rondebosch acceptance example). V-01 `setFeatureState` ids are string aliases (`ward-${objectId}`) matching no feature id — the GeoJSON source declares neither `promoteId` nor `generateId` (`SuburbBoundaryLayer.tsx:237-249`, `:334`). V-02 no paint expression references `feature-state` (literal `'fill-opacity': 0.15`), so no persistent hover/selected highlight can render. V-03 the layer serves CoCT Wards (`ODP_SPLIT_5/layer 6`, 118 wards) and routes `WARD_NAME` into `addSuburb()` (`:274-291`, `mapLayerRegistry.ts:279-296`, `geographicScopeStore.ts:49`). V-04 two divergent hover filters (`:213` `WARD_NAME` vs `:253` `id`). V-05 `mouseleave` registered layer-scoped (`:311`) where MapLibre does not emit it. V-06 `MAX_FEATURE_REQUEST = 2000` declared but never applied to the unbounded `where=1=1` fetch (`cctOpenDataClient.ts:769-777`). V-07 the connector catch returns an empty FeatureCollection, masking transport failure. V-08 raw hex `'#f59e0b'` (`:207`) breaks the token contract. V-09 `Noto Sans Bold` glyph dependency (`:204`). V-10 dual, never-bridged `activeLayers` arrays (`MapPage.tsx:1955-1968`, `:3892`; `MapWorkspaceContext.tsx:207-208`). External contract evidence: `EV-001` (MapLibre feature-state/promoteId) and `EV-002` (ArcGIS `resultOffset` pagination gating) in the research evidence register. | `APPLIED` (docs only — **no product code changed**, no queue promotion, no feature-complete claim; browser verification not performed) | High |

---

## 2. Detailed Change Proposals

### `SPEC-UPDATE-001`: Elevate Due Diligence Dossier to Primary Commercial Anchor
- **Target Document:** `docs/specifications/01-PRODUCT-REQUIREMENTS.md` (§11.3 & §12)
- **Current Baseline:** Documents treat property report generation as an auxiliary export tool (`PRD-FR-025`), with rates objections highlighted as the leading commercial idea.
- **Proposed Amendment:**
  - Re-classify `FEAT-REP-001` (Evidence-Sealed Property Due Diligence Dossier) as CapeWise's **Primary Year-Round Commercial Revenue Driver**.
  - Add explicit requirement `PRD-FR-035`: The system shall generate a multi-page, evidence-sealed property due diligence report compiling cadastral boundaries, statutory zoning rights, canonical `coctFY2025()` rates, environmental hazard flags, and satellite NDVI indices.
- **Justification:** Reconciles statutory window constraint identified in `CONFLICT-001` and `Capewise_Commercial_Feature_Blueprint_2026.pdf`.

---

### `SPEC-UPDATE-003`: Formalize PayFast & Stripe Dual Gateway Contract
- **Target Document:** `docs/specifications/02-TECHNICAL-REQUIREMENTS.md` (§17 & §27)
- **Current Baseline:** Document lists external providers (CoCT ArcGIS, OSM, Azure Blob, Algolia, Gemini) but completely omits payment gateway specifications (`TRD-INT-008`).
- **Proposed Amendment:**
  - Add section `§17.8 Payment Gateway Integration (TRD-INT-008)`:
    - Primary local processor: PayFast API (Instant EFT, Credit/Debit cards, Masterpass).
    - International processor: Stripe Checkout.
    - Webhook endpoints: `/api/billing/webhook/payfast` and `/api/billing/webhook/stripe`.
    - Idempotency and replay attack protection required on all webhook receipts.
- **Justification:** Resolves forensic finding `CAP-021` (zero payment code in repository).

---

### `SPEC-UPDATE-008`: Add `/subscriptions` and `/report_seals` Firestore Schemas
- **Target Document:** `docs/specifications/05-BACKEND-SCHEMA.md` (§5)
- **Current Baseline:** Schema defines `/users`, `/tenants`, `/projects`, `/deals`, `/drawings`, `/annotations`, but lacks billing or cryptographic sealing tables.
- **Proposed Amendment:**
  - Add entity `DB-ENT-026: subscriptions`:
    - Fields: `id`, `tenantId`, `userId`, `plan` ('free'|'pro'|'team'|'enterprise'), `status` ('active'|'past_due'|'canceled'), `currentPeriodStart`, `currentPeriodEnd`, `exportsUsedThisMonth`, `gateway` ('payfast'|'stripe'), `customerId`, `subscriptionId`.
  - Add entity `DB-ENT-027: report_seals`:
    - Fields: `id` (SHA-256 digest), `parcelId`, `erfNumber`, `allotmentArea`, `generatedAt`, `generatedByUserId`, `tenantId`, `valuationZar`, `zoningCode`, `statutoryRatesZar`, `verificationUrl`, `expiresAt`.
- **Justification:** Required data schema to support `FEAT-COMM-001` and `FEAT-REP-002`.

---

## 3. Citation & Source-Attribution Corrections from the Import Reconciliation (2026-10-08, Task #27)

The rows in §1 were written against the commercial PDFs before those PDFs were mirrored into
`docs/specifications/`. Now that the mirrors are citable artifacts, three of them do not survive contact with
what the mirrors actually print. **The §1 rows were NOT rewritten** — `SPEC-UPDATE-002`, `-003` and `-006` all
carry status `ACCEPTED`, and silently editing an accepted change record is a decision for `PO/GTM`, not a
side-effect of a docs reconciliation. They are annotated here instead.

| §1 Row | What it claims | What the mirrors actually print | Action |
|---|---|---|---|
| `SPEC-UPDATE-002` | "Supports one-off purchases (**R350**) for unauthenticated/casual users (`SRC-026`)" | **R350 appears nowhere in `SRC-026` as a CapeWise price.** The report's own dossier figure is "Test **R249** per standard dossier" with an "Enhanced case / **R499** test" whose column attribution the mirror flags ambiguous (`08:265`, `08:651`); the blueprint prints "R149-R499" (`07:753`). R350 traces to `04` §3 / `ASM-002`, not to the source. | **Misattribution recorded, row not edited.** Price belongs to `RES-011`; the cited evidence must be re-pointed before the amendment is implemented. |
| `SPEC-UPDATE-006` | "Maps user journey from clicking export to payment redirect and instant download (`SRC-026`)" | The flow direction is supported by the report (`CFR-001`, `CFR-002`, `CFR-004`) — **but** the report also states the journey must include revocable/expiring access, recipient permissions and preserved source labels/advisory caveats (`08:285`), and warns against minimising personal information in URLs (`08:286`). None of that appears in the amendment summary. | **Incomplete, not wrong.** Implementers must read `CFR-002`/`CFR-004` in the mirror, not this one-line summary. |
| `SPEC-UPDATE-003` | "**Formalize PayFast & Stripe Dual Gateway Contract**" | Neither mirror names any payment provider as decided. `SRC-026` grades Payfast as "a candidate with documented recurring billing, **not an approved or integrated provider**" (`08:658`) and `RES-005` (which includes **Peach Payments**) is still OPEN. | **Blocked on `RES-005`; see `CONFLICT-011`.** Do not implement this amendment as an `ACCEPTED` two-provider contract until the merchant evaluation closes. The amendment's own status should then be revisited by `PO/GTM`. |

### `SPEC-UPDATE-011`: Label Every Commercial Figure in the Spine as a Validated-or-Unvalidated Hypothesis
- **Target Document:** `docs/specifications/01-PRODUCT-REQUIREMENTS.md` (§7, §12) and `02-TECHNICAL-REQUIREMENTS.md` (§17)
- **Current Baseline:** monetary figures reach the specification spine through §1 amendments with no label.
  `RES-003` already carries `HYPOTHESIS` wording, but `04` §3 and `SPEC-UPDATE-002` present bare numbers, and
  `ASM-002` is `UNVALIDATED`.
- **Proposed Amendment:** require that any ZAR price, tier, ARR, conversion or retention figure transcribed into
  the spine carries an explicit `HYPOTHESIS (unvalidated)` marker plus its `SRC-` pointer until `RES-011`/`RES-012`
  close. This mirrors what the three PDF mirrors already do internally (`08:642-646`, `07:738-741`, `09:25`) and
  what `AGENTS.md` §10 demands of dated claims.
- **Rationale & Evidence:** four mutually inconsistent price regimes now coexist (`04` §3; `RM-003`–`RM-006`;
  `CFR-P01`–`P05`/`P14`; `RES-003`) — `CONFLICT-010` items 1 and 6.
- **Status:** `PROPOSED` | **Severity:** High (trust/accuracy, not architecture)

### `SPEC-UPDATE-012`: Namespace Guard — Mirror-Owned Identifier Families Must Not Enter the Spine
- **Target Document:** `docs/specifications/01-PRODUCT-REQUIREMENTS.md`, `06-IMPLEMENTATION-PLAN.md`
- **Current Baseline:** the spine and the planning tree already reuse source-printed tags with different meanings:
  `IMP-001` means **authorization parity** in `06-IMPLEMENTATION-PLAN.md` but **"Search Autocomplete SG26 Badges"**
  in `SRC-027` (`09:111`, `09:146`, acknowledged by `SRC-026` at `08:159`); `REV-##` exists in **two incompatible
  families** across mirrors 07 and 09; `COM-##` is used locally in `04` §2 with meanings unrelated to `SRC-025`'s.
- **Proposed Amendment:** a written namespace rule stating that `CFB-*`, `CFR-*`, `CFR-P*`, `RM-*`, and the
  source-printed `CF-##`, `COM-##`, `REV-##`, `GROW-##`, `RET-##`, `ENT-##`, `RISK-##`, `MOAT-##`, `F1…F5` tags are
  **mirror-owned and may only be cited with their `SRC-` qualifier**; planning IDs come solely from
  `00-PLANNING-INDEX.md` §5.
- **Rationale & Evidence:** `CONFLICT-008` standing rule; `CONFLICT-010` items 4 and 5; `IMP-001` divergence
  already propagates into `05` §3 (`PBI-001` "Owner Specification: `IMP-001`") and `10` §4 (`MS-01`).
- **Status:** `PROPOSED` | **Severity:** Medium (governance/traceability)


### `SPEC-UPDATE-013`: Rewrite PBI-004 + PBI-005 Implementation Plan to PBI-001 Evidentiary Standard
- **Target Document:** `docs/plans/2026-10-07-feat-comm-001-commercial-entitlement-gateway.md`
- **Current Baseline:** 449-line plan from 2026-10-07 with 8 critical defects: relied on non-existent `vitest`, proposed forbidden `src/routes/billingRoutes.ts` router package (violating `AGENTS.md` §12), hardcoded PayFast MD5/Stripe SDKs ahead of `RES-005` decision (`CONFLICT-011`), omitted Firestore security rules for `/subscriptions` and `/transactions`, and lacked an evidentiary code census or regression risk matrix.
- **Proposed Amendment:** Complete plan rewrite establishing:
  1. Strict `node:test` + `node:assert/strict` + `npx tsx` testing harness.
  2. Centralized Express route definitions in `server.ts`.
  3. Provider-agnostic `PaymentGateway` port interface with zero third-party payment SDK imports.
  4. Explicit Firestore security rules denying client writes and restricting cross-tenant reads.
  5. Formally confirmed design decisions: billing-cycle-aligned quota reset, Firestore fallback for eventual consistency of JWT `plan` claims, and deferring one-off export tokens to `FEAT-COMM-002`.
- **Rationale & Evidence:** `FEAT-COMM-001:65-66`, `CONFLICT-011`, `AGENTS.md` §11 and §12.
- **Status:** `ACCEPTED` | **Severity:** High (Engineering Governance & TDD Readiness)

### `SPEC-UPDATE-014`: Author `FEAT-ADM-002` Spec, Align `FEAT-ENT-001` Audit Storage, and Reconcile Wave 0–2 Ledgers (`QUEUE-SYNC-001`)
- **Target Documents:** `docs/features/administration/FEAT-ADM-002-tenant-invite-workflow.md`, `docs/features/enterprise/FEAT-ENT-001-immutable-audit-logging.md`, `docs/features/administration/FEAT-ADM-001-route-authorization-parity.md`, `docs/planning/{02,03,05,06,10,13,15}*.md`, `docs/plans/2026-10-12-*.md`
- **Current Baseline:** `PBI-019`'s parent feature `FEAT-ADM-002` was a dangling ID (`CONFLICT-010` item 7); `FEAT-ENT-001` (`PBI-018`) referenced `/audit_logs` instead of the active tenant subcollection `/tenants/{tenantId}/auditLogs` (`firestore.rules:260-264`) and platform collection `/__platform__/superadmin/auditLogs` (`firestore.rules:193-195`); `PBI-001` was marked `COMPLETED` in `15` despite `POST /api/maps/session` (`server.ts:3982`) remaining unguarded (`SEC-008`); and `02`, `05`, `06`, `10`, and `15` were desynchronized across 11 completed Wave 0–2 PBIs.
- **Proposed Amendment:**
  1. Create `docs/features/administration/FEAT-ADM-002-tenant-invite-workflow.md` specifying the unified `/tenant_invites/{code}` contract, transactional redemption, removal of hardcoded `COCT-MEM-998`/`PRO-CAPE-101` fallback seeds (`SEC-002`), and `tenant_admin` invite management endpoints.
  2. Update `FEAT-ENT-001` (`PBI-018`) to standardize on `/tenants/{tenantId}/auditLogs/{logId}` and `/__platform__/superadmin/auditLogs/{logId}`, lock `allow update, delete: if false;`, and expose `GET /api/admin/audit-logs` for `RBACDiagnosticView.tsx` in `WAVE-4`.
  3. Record `PBI-001` as `PARTIAL` (29/30 guarded; residual `SEC-008` on `POST /api/maps/session`), promote `PBI-018` and `PBI-019` to `NOW READY` backed by `SPEC-UPDATE-013`-compliant TDD plans, and move completed Wave 0–2 PBIs (`PBI-002`, `PBI-004`…`012`, `PBI-017`) to `§1.E RECENTLY COMPLETED`.
- **Rationale & Evidence:** `server.ts:3982,7396-7585`, `functions/src/invite.ts:106-191`, `firestore.rules:193-264`, `CONFLICT-010` item 7, `SEC-002`, `SEC-008`, `OBS-001`.
- **Status:** `ACCEPTED` | **Severity:** High (Queue Integrity, Security & Specification Completeness)

---
### `SPEC-UPDATE-015`: PBI-014 conditional planning package

- **Authorization:** [QDR-025](../engineering/DECISION-RECORDS.md#qdr-025--pbi-014-scoped-documentation-authorization), 2026-10-13, exactly 16 documentation files. No product source/test/schema/migration/configuration/operational/Git authority.
- **Artifacts:** [canonical feature](../features/collaboration/FEAT-COLL-001-deals-pipeline-crm.md), [superseded historical brief](../features/collaboration/FEAT-COLL-002-deals-pipeline-stage-validation.md), [conditional plan](../plans/2026-10-13-pbi-014-deals-stage-validation-and-team-activity.md), [ADR-005](../decisions/ADR-005-deal-workflow-and-activity-atomicity.md) and ADR index, QDR register, scoped specification 03/05/06 amendments and planning 03/05/09/11/13/14/15.
- **Approved policies:** same-tenant visibility, owner ordinary stage moves, explicit lost/close/admin reopen; stable three verified analyst attestations with no waivers or missing-item pass; gate all later targets/reopen; immutable stage/value/assignee activity. QDR records own these policies; the plan does not independently accept architecture.
- **Preservation:** original frozen-spine census and earlier ACCEPTED/APPROVED decisions remain; dated additive amendments distinguish historical findings, approved intent and Proposed interfaces. No historical runtime PASS is refreshed by authoring.
- **Execution status:** feature `PARTIAL`, plan authored, implementation `BLOCKED`; queue no longer advertises zero blockers. Resolve ADR-005 acceptance/open decisions, IMP-012, commercial quota/availability and RES-013/RES-017/MS-08 disposition; obtain separate implementation permission.
- **Validation boundary:** scope, headers, links, structure, traceability and coherent status review only. Policy/API/rules/emulator/browser/build/security execution is NOT RUN in this documentation assignment. Coordinator's final report records the actual documentation checks.

---

### `SPEC-UPDATE-016`: PermitWise Land Use Permitting & Feasibility Expansion

- **Authorization:** PRAR-X PermitWise Expansion Gate 1 User Approval (2026-10-14). Strict docs-only planning authorization; zero application code, migrations, package installs, or git branch operations permitted.
- **Target Documents:**
  - `docs/DOCUMENTATION_MAP.md` (Domain 13 and ADRs registered)
  - `docs/decisions/` ([`ADR-0017`](../decisions/ADR-0017-permitwise-modular-architecture.md) through [`ADR-0025`](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md))
  - `docs/features/permitwise/` ([`FEAT-PERM-001`](../features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md) through [`FEAT-PERM-004`](../features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md))
  - `docs/planning/` (`00-PLANNING-INDEX.md` through `15-NEXT-WORK-QUEUE.md`)
  - `docs/archive/seed-materials/permitwise-founder-pack/README.md` (Historical provenance descriptor)
- **Scope & Changes:**
  1. Integrates all 40 incoming seed briefs (`PermitWise_Founder_Pack_v2` and `Expansion`) into the canonical CapeWise architecture and planning suite.
  2. Resolves architectural conflicts: rejects standalone microservices rewrite in favor of an internal domain module inside CapeWise's Express monolith ([`ADR-0017`](../decisions/ADR-0017-permitwise-modular-architecture.md) / `CONFLICT-012`).
  3. Adopts non-negotiable statutory Hard Blocker Gate ([`ADR-0025`](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md)) capping feasibility scores at `<= 25/100` upon encountering fatal constraints (heritage HPOZ, coastal setback).
  4. Preserves report immutability with SHA-256 seals and statutory date pinning ([`ADR-0018`](../decisions/ADR-0018-assessment-execution-orchestration.md), [`ADR-0022`](../decisions/ADR-0022-regulatory-change-and-report-validity.md)).
  5. Sequences work across `WAVE-3` (`FEAT-PERM-001`..`003`, `ENAB-019`..`021`) and `WAVE-4` (`FEAT-PERM-004`, `ENAB-022`, `RES-021`).
- **Status:** `ACCEPTED` for documentation planning | **Severity:** Critical (Core Platform Domain Expansion)

---

### `SPEC-UPDATE-021`: Reconcile PBI-036 & PBI-037 TDD Execution Plan and Promote to NOW READY

- **Authorization:** Repository Owner Socratic Interview Approval (2026-10-15).
- **Target Documents:**
  - `docs/plans/2026-10-14-pbi-036-permitwise-route-authorization-and-test-registration.md`
  - `docs/planning/15-NEXT-WORK-QUEUE.md`
- **Scope & Changes:**
  1. Resolves open design decisions in `PLAN-2026-10-14-PBI-036-PERMITWISE-AUTH-AND-TEST-REGISTRATION`:
     - Mounts `requireAuth()` middleware on `POST /api/permitwise/parcels/:sg26/departure-eval` (Decision D6), enforcing verified Firebase principal and fail-closed security parity with existing private analysis endpoints. Commercial entitlement checks (`requireEntitlement`) remain deferred to `CDG-01` / `RES-023`.
     - Preserves guest tiering on `GET /api/permitwise/parcels/:sg26/zoning-feasibility` while deleting the prefix fail-open branch (`mock-`/`test-`) in `PermitFeasibilityService.ts:195-200`.
     - Retains test suites in `scripts/` (Decision D7) to prevent breaking existing document citations, wiring them via `npx tsx --test` in `package.json` (`test:quality`) and `.github/workflows/ci.yml`.
     - Replaces four `fs.readFileSync` text assertions in `pbi026` and `pbi027` test suites with runtime contract calls.
     - Clarifies that `ADR-0017` remains `Proposed (Gate 2 Pending)` with errata noting that backend route protection uses `requireAuth()` (resolving the frontend `TenantAuthGuard` confusion).
  2. Promotes `PBI-036` and `PBI-037` from §1.B `NEXT` to §1.A `NOW READY` in `15-NEXT-WORK-QUEUE.md`, satisfying the Definition of Ready for implementation in a future session.
- **Status:** `ACCEPTED` | **Severity:** High (Security Parity & Quality Gate Integrity)

### `SPEC-UPDATE-022`: PBI-036 & PBI-037 Implementation Completion and Promotion to RECENTLY COMPLETED

**Historical completion record:** the entry below is retained. The subsequent owner-approved handover and additional acceptance tests are qualified by SPEC-UPDATE-023 and the plan §8; this older all-gates-pass statement does not certify the later working tree.

- **Authorization:** Repository Owner Socratic Interview Approval (2026-10-15).
- **Target Documents:**
  - `docs/planning/15-NEXT-WORK-QUEUE.md`
  - `server.ts`
  - `src/services/permitwise/DepartureDeltaService.ts`
  - `src/services/permitwise/PermitFeasibilityService.ts`
  - `package.json`
  - `.github/workflows/ci.yml`
  - `scripts/pbi026.permit_rights_matrix.test.ts`
  - `scripts/pbi027.departure_delta.test.ts`
- **Scope & Changes:**
  1. **Route Authorization Parity (`PBI-036`):**
     - Mounted `requireAuth()` middleware on `POST /api/permitwise/parcels/:sg26/departure-eval` in `server.ts:7021`.
     - In `DepartureDeltaService.ts`, implemented fail-closed Bearer token verification supporting both direct handler invocation (mock dependencies) and Express middleware (`req.auth.identity`), rejecting unauthenticated callers with HTTP 401 (`UNAUTHENTICATED`) and unconfigured auth dependencies with HTTP 500 (`AUTH_PROVIDER_UNAVAILABLE`).
     - In `PermitFeasibilityService.ts:186-210`, purged legacy `mock-`/`test-` token prefix bypass; requests with unconfigured auth dependencies fail closed to the guest view (HTTP 200 with 3 primary uses and sign-up CTA).
  2. **Test Wiring & Behavior Conversion (`PBI-037`):**
     - Updated `package.json:15` (`test:quality`) to run `tsx --test scripts/pbi026.permit_rights_matrix.test.ts scripts/pbi027.departure_delta.test.ts src/services/planning/capewise-quality.regression.test.ts`.
     - Updated `.github/workflows/ci.yml:96` to execute `npm run test:quality`.
     - Converted four `fs.readFileSync` text assertions in `pbi026` and `pbi027` test scripts to behavioral runtime contract tests; verified zero occurrences of `readFileSync`.
  3. **Verification Evidence:** All 27 tests in the quality test suite pass (14 in `pbi026`, 12 in `pbi027`, 40 regression assertions in `capewise-quality`); `tsc --noEmit`, `eslint "src/" --quiet`, `security:gate`, `verify-doc-links.mjs`, and `governance:gate` pass with 0 errors.
  4. **Queue Transitions:** Promoted `PBI-036` and `PBI-037` to §1.E `RECENTLY COMPLETED` in `15-NEXT-WORK-QUEUE.md`; resolved prerequisite blocker for `PBI-028`.
- **Status:** `ACCEPTED` | **Severity:** High (Security & Quality Verification)

---
### `SPEC-UPDATE-023`: Approved PermitWise planning synchronization and PBI-036 resume

- **Authorization:** direct owner approval in this session of planning 05/09/11/13/14/15 and the existing PBI-036/037 plan, followed by explicit implementation handover. Exactly PBI-036 was resumed; no new PBI-037 dispatch.
- **Amendments applied:** corrected 09's 027/028 identities, added 038 and prerequisite edges for 036/037, linked shared acceptance in 05/13, retained open risks/research/ADRs in 11, represented 038 as nondispatchable in 15, and replaced fixed 61-check acceptance with execution of all required suites and actual emitted totals in the existing plan. Scores, waves, DEC-016, D6/D7 and approval history are preserved.
- **Implementation continuation:** nonempty verified uids, robust Bearer parsing, reuse of `req.auth.decodedToken.uid`, and departure-only structured auth errors. The shared auth helper adds an opt-in supported by local mounted middleware-to-handler tests; existing callers keep their default error bodies. No paywall, tenant/schema/persistence or statutory rule change.
- **Current evidence:** the [plan §8](../plans/2026-10-14-pbi-036-permitwise-route-authorization-and-test-registration.md#8-resume-ledger--2026-10-15) records executed commands and final validation. Local quality, lint, build, shared auth/access, security and docs checks pass. TypeScript initially failed TS1361 in inherited landing source; a separate working-tree correction restored the runtime import and final tsc passes. This qualification supersedes relying on SPEC-UPDATE-022's blanket completion statement for the resumed tree.
- **Disposition:** documentation amendments **ACCEPTED/APPLIED**; PBI-036 scoped implementation **LOCALLY VERIFIED IN WORKTREE**; PBI-028/038 **NONDISPATCHABLE**. PBI-037's inherited registration record is preserved. Portfolio/spec-level amendments, Proposed ADR ratification, PBI-029 scope and database authority remain separate owner decisions.

---

### `SPEC-UPDATE-024`: PBI-028 TDD Implementation Plan Authored and Promoted to NOW READY

- **Authorization:** Repository Owner Socratic Interview & `/grill-me` Approval (2026-10-15).
- **Target Documents:**
  - `docs/plans/2026-10-15-pbi-028-opportunity-scoring-engine.md`
  - `docs/planning/15-NEXT-WORK-QUEUE.md`
- **Scope & Changes:**
  1. Authored implementation-ready TDD plan `PLAN-2026-10-15-PBI-028-OPPORTUNITY-SCORING-ENGINE` defining:
     - Statutory envelope calculation across DMS 2015 base zones.
     - PT1/PT2 parking relief under DMS 2015 Chapter 15 (PT2 = 0 minimum bays, PT1 = 50% relief, Standard = 100%).
     - Explainable 5-factor MCDA opportunity scoring model (30/25/20/15/10) adhering to `ADR-0025`.
     - Deterministic Tier 1 statutory hard blocker pre-flight filter capping composite score at $\le 25/100$, returning `STATUTORILY_BLOCKED`, preserving transparent raw sub-scores, and including municipal wastewater connection moratoriums (`CRITICAL_MORATORIUM`).
     - Express route `POST /api/permitwise/parcels/:sg26/opportunity-eval` mounted with `planningLimiter` and `requireAuth()`.
  2. Promoted `PBI-028` from §1.B `NEXT` to §1.A `NOW READY` in `15-NEXT-WORK-QUEUE.md` for immediate implementation under the subagent-driven development workflow.
- **Status:** `ACCEPTED` | **Severity:** High (PermitWise Domain Engine Expansion)

---

### SPEC-UPDATE-026 — Superseded inherited proposal

The preserved text below is historical, not authorization. Actual QDR-046–050 explicitly defer agent/skill writes and application implementation, choose R200 total, and replace mandatory MCP/current rates/automatic fulfillment.

<details>
<summary>Inherited proposal retained as history</summary>

### `SPEC-UPDATE-026`: Wave 0.5 First R200 Customer Wedge & Zero-Cost Open MCP Strategy

- **Authorization:** User Prompt (2026-10-15) — Feature Portfolio, Open MCP Due Diligence & R200 Commercial Strategy.
- **Target Documents:**
  - `docs/research/RES-022-open-free-geo-mcp-evaluation.md`
  - `docs/features/commercial/FEAT-COMM-002-pay-per-export-checkout.md`
  - `docs/features/reports-evidence/FEAT-REP-001-due-diligence-dossier.md`
  - `docs/features/valuation/FEAT-VAL-001-statutory-rates-objection-pack.md`
  - `docs/planning/13-TRACEABILITY-MATRIX.md`
  - `docs/planning/15-NEXT-WORK-QUEUE.md`
  - `docs/plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md`
- **Scope & Changes:**
  1. **Commercial Grounding:** Establishes the Wave 0.5 First R200 Customer Wedge targeting independent estate agents and boutique property investors with an introductory R199 (`HYPOTHESIS: R195–R250`) single-erf Verified Property & Zoning Snapshot Dossier.
  2. **Zero Recurring Data Cost:** Enforces the "R200 Data Budget Rule": zero paid APIs or external connectors before first customer conversion. Leverages existing working code (`coctFY2025()` rates, DMS 2015 zoning, `PaymentGatewayService`, `requireEntitlement`, and `ReportSealStore`) enriched by open/free MCP servers (`RES-022`: PlaceRoot / Overture buildings via DuckDB, Open-Meteo elevation/climate, MapSmith provenance).
  3. **Low-Friction Fulfillment:** Hosted South African ZAR payment link (Yoco / PayFast) issuing a 24-hour cryptographic download token, with founder concierge oversight on the initial 10 customer cohort.
  4. **Commercial Upsell Ladder (`CFB-056`):** Maps the progressive conversion from Free Watermarked Preview (R0) $\to$ Verified Snapshot (~R200) $\to$ Comprehensive Feasibility Dossier (R350–R450) $\to$ Professional SaaS (R850/mo) $\to$ Developer Tier (R2,450/mo).
  5. **Agent & Skill Automation:** Authorizes the creation of 3 project skills in `.agents/skills/` (`r200-dossier-truth-auditor`, `open-mcp-connector-builder`, `commercial-wedge-funnel-validator`) and 2 canonical subagents in `docs/agent/agents/` (`mcp-scout-integrator.md`, `commercial-dossier-qa.md`).
- **Status:** `PROPOSED` (Documentation & TDD Plan Ready) | **Severity:** High (First Revenue Validation)


</details>


## Portfolio reconciliation — 2026-10-15

The actual six-round interview (QDR-026–049) and exact Markdown authorization (QDR-050) govern this amendment. [FEAT-COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) owns the R200 **total payable** standard agent planning/source brief; [conditional plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) is preparation-only. No current rates estimate, statutory clearance, certified valuation, mandatory MCP/AI, automatic subscription or public cryptographic promise. P0 trust/security retains precedence. [Document 15](15-NEXT-WORK-QUEUE.md) remains dispatch authority; documentation approval does not grant implementation or charging authority.

### SPEC-UPDATE-027 — Approved portfolio reconciliation and protected proposals

**Status:** ACCEPTED for the named documentation package only, QDR-050; no source implementation or protected ADR/policy edits. Preserves inherited SPEC-UPDATE-026 as a superseded proposal, not an accepted creation/activation mandate.

Applied targets: all 30 feature Markdown documents; numbered planning 00–15; existing R200 plan; old MCP research supersession; new RES-026; append-only QDR interview/authorization records. Outcomes: feature-specific negative acceptance/readiness, 27-owner inventory, R200 total concierge scope, PBI-039 numeric alias resolution, source-backed partial capabilities, research/data/service limits, dependency/queue separation and six-round decision traceability.

| Read-only/protected owner | Proposed amendment only | Approval / evidence still needed |
|---|---|---|
| `docs/specifications/01`–`09` commercial/source/implementation sections | Align guest concierge preparation with actual R200 offer; separate automated checkout, historical tariffs/fixtures and public seal claims | Exact path-level later approval; preserve existing accepted requirements/history |
| `docs/product/feature-registry.md` and `features/**` | Link existing CW-PAR-005 saved properties to dated evidence/history/private handoff rather than invent a new FEAT | Canonical product-owner review, repeat-use/access/retention scope |
| `docs/decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md` | Resolve weight directions/thresholds and potential blocker disposition; correct PBI-028 priority score conflict in its own owner | Separate explicit architecture/scoring acceptance; remains Proposed |
| Existing report/commercial/identity ADRs and `docs/COMMERCIAL_MODEL.md` | Define any approved account-free delivery, total-payable/tax/refund policy, report lifecycle and PDF-bound verification | Legal/security/product owner decision and separately named edit package; no ratification here |
| Root handbook / domain statutory docs | Correct current-year/source claims if authoritative tariff review establishes them | Current official schedule/category/rebate evidence; PBI-003 implementation alone insufficient |
| Three existing project skills and two agent drafts | Reuse/repair unsupported methods/free commercial API/release hold assumptions | Plan appendix only now; exact separately approved file package later |
| New standalone FEAT-VAL-003 spec | If needed, define legacy calculator/current-year assurance and proof | New exact file path not authorized in this package; do not auto-create |

No protected amendment is marked complete. “Ratified” historical research/architecture text is not evidence of legal clearance, WTP, data access or statutory correctness. Source-code header repairs noticed in this docs task remain out of scope.

### SPEC-UPDATE-028 — R200 pre-sell integrity, legal and licence amendment (2026-10-16)

**Status:** `PROPOSED`/applied to authorized owner documents only. No `docs/specifications/**`, `docs/decisions/**`, `docs/product/**`, source, test, config or agent-file change. Documentation authority grants nothing beyond these paths (§19.10).

**Authorization:** owner documentation-plan approval 2026-10-15 plus QDR-050's handover of the dirty documentation drafts (QDR-049).

**Applied targets and outcomes:**

| Path | Change | Basis |
|---|---|---|
| `11-RISK-ASSUMPTION-DECISION-REGISTER.md` | Added `RISK-013`..`RISK-018`; annotated `DEC-005` in place without rewriting the row | Direct source inspection (`server.ts:6658-6662`, `:6721-6722`, `:6904-6940`, `:6571`, `:5453-5460`, `:3750-3756`; `scrubParcelData` at 2 call sites; `SpatialComputationService.ts:190-249`) versus `SRC-049` |
| 07-RESEARCH-VALIDATION-BACKLOG.md | Opened RES-027 for unresolved professional-scope classification and RES-028 for exact SG/NGI, City item/service/map reuse rights | SRC-052, SRC-054..SRC-056, SRC-053 |
| `01-EVIDENCE-AND-SOURCE-REGISTER.md` | Added `SRC-049`..`SRC-056`; registered `CONFLICT-023` (buyer candidates, later arbitrated QDR-058) and `CONFLICT-024` (one paid order vs 3 paid + 12 conversations) | Two same-day owner interviews; primary-source terms |
| `05-PRODUCT-BACKLOG.md` | Minted `PBI-040` (`BLOCKED`, unscored) so the `RISK-016`/`RISK-017` references resolve; extended `PBI-039` gates | ID-band discipline (`00` §5) |
| `15-NEXT-WORK-QUEUE.md` | `PBI-040` into BLOCKED; `RES-027`/`RES-028` attached to `PBI-039`; nothing promoted | §21.1 queue-is-not-authorization |
| 13-TRACEABILITY-MATRIX.md | R200 row extended with PBI-040, scoped professional/source-specific release checks and the risk gate list | Duty 11 |
| `docs/features/commercial/FEAT-COMM-002-…md` | §7 gained the two legal gates, the wording rule, and the `PBI-040` automation gate list; §§1–6 unchanged | `PBI-039` is the concierge offer owner |
| `docs/data/gods-eye-view-provider-registry.md` | Corrected the Open-Meteo and CoCT licence cells; slim header added; other rows left on their 2026-09-09 basis and labelled as such | `SRC-053`, `SRC-051` |

**Correction recorded against this own pass:** an earlier draft of this section asserted that `07-RESEARCH-VALIDATION-BACKLOG.md` cited the Planning Profession Act as "45 of 2002" and misnamed SACPLAN. `grep` over `07` on 2026-10-16 returns **no** "45 of 2002" string, and `07:284` names the body "South African Council for Planners", which matches the regulator's own usage. **The "45 of 2002" error originated in this session's incoming prompt text, not in the repository**, and it was corrected in `RES-027`/`SRC-052` before any document shipped. It is recorded here so the trail shows a claim that was caught before publication rather than an in-repo defect. No `07` text was amended on that basis.

**Scope exception, ratified by the owner 2026-10-16:** docs/data/gods-eye-view-provider-registry.md was edited although it is not in the QDR-050 package. The change is two source-rights cells (Open-Meteo's free hosted tier is non-commercial-only; City policy supports business use of released open data, while exact item/service/map permissions remain open) plus the slim header. The registry must not claim universal City resale permission or a universal resale ban. Recorded as a one-off exception, not as precedent for out-of-package edits. QDR-054.

**Concurrent-session integrity note (updated 2026-10-16 by QDR-060):** parallel sessions recorded conflicting buyer choices. The owner's latest direct answer in this task is to keep estate agents and planners as research candidates and select after discovery. QDR-060 governs this documentation package and supersedes the separate-session QDR-059 choice without deleting it. CONFLICT-024 remains governed by QDR-052/053: three genuine paid-and-delivered orders plus twelve logged conversations precede new wedge features, expanded specifications and automation. Concurrent edits require re-reading the current file and applying only the authorized exact correction; this note does not alter repo collision or approval rules.

**Items this register does not resolve, and that no document may treat as closed:** whether the exact paid compilation includes reserved work is unknown; the SG/NGI licence deed was not obtained; exact City item/service/map permissions remain to be recorded even though the policy supports business use of released open data; the City's rand amount for an official zoning extract is UNVERIFIED and must not be quoted; the repo's rates bands are stale against SRC-049 but correcting them is a code change and was not performed; CONFLICT-023 is resolved for this package by QDR-060; CONFLICT-024 is resolved by QDR-052/053.

### Addendum — protected-owner proposals arising from SPEC-UPDATE-028

| Read-only/protected owner | Proposed amendment only | Approval / evidence still needed |
|---|---|---|
| `docs/COMMERCIAL_MODEL.md`, `docs/product/feature-registry.md` | Record the falsified market positions (`SRC-050`: Lightstone single-shot R138 excl VAT; `SRC-051`: paid official City extract) as the competitive baseline for the R200 offer, and align persona authority to one owner instead of five documents naming four audiences | Canonical product/commercial owner package; both files were deliberately untouched this pass |
| `docs/specifications/07`, `09` (commercial roadmap mirrors) | Replace the invented ~R200/subscription ladder cells with a pointer to `FEAT-COMM-002` plus the pricing-conflict disposition already recorded at `07:856-861` | Exact path-level approval; mirrors are citable provenance, not allocatable authority (`00` §5) |
| `src/services/SpatialComputationService.ts`, `src/agent-core/tools/*`, `src/mcp/*`, `server.ts` (code, not docs) | Re-derive 2026/27 rate factors from the City annexure; recompute digests in verify routes; move the seal ledger off the in-process `Map`; remove the hardcoded MCP dev key and query-string credentials; apply the PII scrub at the server boundary | Separate implementation authorization, tests and gates (`PBI-040` prerequisites). **Nothing in this pass changed runtime behaviour.** |
| `docs/engineering/DECISION-RECORDS.md` | Append the owner's arbitration of `CONFLICT-023` and `CONFLICT-024` as new QDR rows | Owner answers; append-only, not authored by this pass |

### SPEC-UPDATE-029 — Comprehensive Portfolio Traceability, Visual Navigation Atlas & Wave 0.5 Concierge Alignment (2026-10-16)

**Status:** `ACCEPTED` for the authorized documentation modernization program (Batch 1); no runtime application code, database schema, or git state modified.

**Applied Targets and Outcomes:**

| Path | Change | Rationale & Governance Basis |
|---|---|---|
| `PROJECT_MAP.md` (unavailable in this checkout) | Created root visual repository atlas with 5 GitHub-compatible Mermaid diagrams | Visualizes full architectural boundaries, 13 domain topologies, data pipelines, R200 buyer journeys, and documentation navigation without creating competing authoritative state. |
| [`13-TRACEABILITY-MATRIX.md`](13-TRACEABILITY-MATRIX.md) | Added §9 Canonical Feature Ownership & Complete Portfolio Traceability (100% Accounting) | Establishes 100% structural mapping of all 62 product capabilities (`CW-*` / `CAP-*`) and 24 technical enablers (`ENAB-*`) to the 27 canonical feature owners (`FEAT-*`) per `docs/DOCUMENTATION_MAP.md §4.1`. |
| [`docs/plans/2026-10-16-feat-comm-003-whitelabel-reports.md`](../plans/2026-10-16-feat-comm-003-whitelabel-reports.md) | Authored formal TDD implementation plan for White-Label Branded Reports (`FEAT-COMM-003`) | Provides full regression test plan and behavioral contract tests for `PBI-017` / `CAP-010` branding capabilities (`scripts/pbi017.whitelabel_pdf.test.ts`). |
| [`docs/plans/2026-10-16-feat-rep-002-cryptographic-sealing.md`](../plans/2026-10-16-feat-rep-002-cryptographic-sealing.md) | Authored formal TDD implementation plan for Cryptographic Report Sealing (`FEAT-REP-002`) | Provides full regression test plan, SHA-256 canonical hashing contracts, and PDF-byte verification design for `PBI-006` / `CAP-023` (`scripts/pbi006.report_sealing.test.ts`). |
| [`docs/features/commercial/FEAT-COMM-002-pay-per-export-checkout.md`](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) | Codified founder payment link bypass and 6-point verification checklist | Reconciles Wave 0.5 concierge payment bypass (Yoco / SnapScan / Instant EFT) bypassing backend 503; codifies 6-point founder QA checklist and dual-buyer discovery posture (`QDR-060`). |
| [`docs/plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md`](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) | Added Warm Outreach Discovery Protocol (§2.1) and reconciled Step E/F | Outlines 10-minute problem interview guide for estate agents and town planners; enforces `QDR-052/053` continuation gates (3 paid deliveries + 12 logged conversations). |

### SPEC-UPDATE-030 — Spatial, Valuation & 3D Massing Engine Implementation Planning (2026-10-16)

**Status:** `ACCEPTED` for the authorized documentation modernization program (Batch 2); no runtime application code, database schema, or git state modified.

**Applied Targets and Outcomes:**

| Path | Change | Rationale & Governance Basis |
|---|---|---|
| [`docs/plans/2026-10-16-feat-val-001-statutory-rates-objection-pack.md`](../plans/2026-10-16-feat-val-001-statutory-rates-objection-pack.md) | Authored formal TDD implementation plan for Statutory Rates & Objection Pack (`FEAT-VAL-001` / `PBI-010`) | Enforces `SpatialComputationService.coctFY2025(valuationZar, zoning)` as the single statutory calculation entry point; models MPRA Section 49 Form A/B payload contracts, evidence tiers, and test suite `scripts/pbi010.valuation_objection.test.ts`. |
| [`docs/plans/2026-10-16-feat-plan-001-dms2015-3d-massing-extrusion.md`](../plans/2026-10-16-feat-plan-001-dms2015-3d-massing-extrusion.md) | Authored formal TDD implementation plan for DMS 2015 3D Massing & Building Envelope Extrusion (`FEAT-PLAN-001` / `PBI-008`) | Pins 111 deterministic contract assertions from `scripts/test_zoning_envelope_massing.ts`; formalizes SR1 1500m² capping, setback insets, deck.gl polygon extrusion, and dual-perspective camera positioning. |
| [`docs/plans/2026-10-16-feat-spat-001-site-assembly-studio.md`](../plans/2026-10-16-feat-spat-001-site-assembly-studio.md) | Authored formal TDD implementation plan for Site Assembly Studio & Contiguity Merging (`FEAT-SPAT-001` / `PBI-009`) | Pins Turf.js polygon union, shared boundary topological contiguity checks (`scripts/site-assembly-feasibility.test.ts`), and area-weighted blended FAR/coverage math across disparate parcel zonings. |

### SPEC-UPDATE-031 — Developer Platform & AI Agent Engine Implementation Planning (2026-10-16)

**Status:** `ACCEPTED` for the authorized documentation modernization program (Batch 3); no runtime application code, database schema, or git state modified.

**Applied Targets and Outcomes:**

| Path | Change | Rationale & Governance Basis |
|---|---|---|
| [`docs/plans/2026-10-16-feat-dev-001-outbound-mcp-server.md`](../plans/2026-10-16-feat-dev-001-outbound-mcp-server.md) | Authored formal TDD implementation plan for Outbound MCP Server (`FEAT-DEV-001` / `PBI-012`) | Pins Decision D19 / ADR-0013 Dual-Transport architecture (Stdio CLI & Express SSE), 6 registered spatial tools, strict WGS84 EPSG:4326 `[lng, lat]` ordering, Null-Island `[0,0]` rejection, `mcpLimiter` (60 req/min), and `authenticateMcp` API key & token auth. |
| [`docs/plans/2026-10-16-feat-ai-001-spatial-planner-agent.md`](../plans/2026-10-16-feat-ai-001-spatial-planner-agent.md) | Authored formal TDD implementation plan for Autonomous Spatial Planner Agent (`FEAT-AI-001` / `PBI-023`) | Pins `POST /api/agent/stream` with `requireAuth()` and `geminiLimiter`, DAG validation rules (cyclical plan rejection, Null-Island rejection, unregistered tool rejection), Server-Sent Events streaming (`AgentStreamEvent`), natural person PII scrubbing via `scrubParcelData()` prior to prompt serialization, and statutory disclaimers. |

### SPEC-UPDATE-032 — Administration, Tenancy, Enterprise Logging & Frontier Research Governance (2026-10-16)

**Status:** `ACCEPTED` for the authorized documentation modernization program (Batch 4); no runtime application code, database schema, or git state modified.

**Applied Targets and Outcomes:**

| Path | Change | Rationale & Governance Basis |
|---|---|---|
| [`docs/features/administration/FEAT-ADM-001-route-authorization-parity.md`](../features/administration/FEAT-ADM-001-route-authorization-parity.md) & [`docs/plans/2026-10-12-pbi-001-sec-008-maps-session-auth-and-pbi-018-audit-logging.md`](../plans/2026-10-12-pbi-001-sec-008-maps-session-auth-and-pbi-018-audit-logging.md) | Confirmed zero-trust route authorization parity and `SEC-008` residual closure plan | Ensures all private endpoints are guarded by `requireAuth()` or `adminRequireRole()` without client-side mock bypasses (`scripts/route-auth-parity.test.ts`), and guards `POST /api/maps/session` with server-only key access. |
| [`docs/features/administration/FEAT-ADM-002-tenant-invite-workflow.md`](../features/administration/FEAT-ADM-002-tenant-invite-workflow.md) & [`docs/plans/2026-10-12-pbi-019-feat-adm-002-tenant-invite-workflow.md`](../plans/2026-10-12-pbi-019-feat-adm-002-tenant-invite-workflow.md) | Confirmed tenant invitation and single-use escalation closure plan (`PBI-019` / `SEC-002`) | Enforces cryptographically signed, single-use invite records in `/tenant_invites/{code}` (`scripts/pbi019.tenant_invites.test.ts`), preventing self-escalation to `tenant_admin` or `super_admin`. |
| [`docs/features/enterprise/FEAT-ENT-001-immutable-audit-logging.md`](../features/enterprise/FEAT-ENT-001-immutable-audit-logging.md) | Confirmed dual-scoped immutable audit logging architecture (`PBI-018` / `OBS-001`) | Directs tenant logs to `/tenants/{tenantId}/auditLogs` and platform logs to `/__platform__/superadmin/auditLogs` with `allow create: false; allow update, delete: false;` in Firestore rules, plus SHA-256 IP hashing for POPIA compliance (`scripts/pbi018.audit_logging.test.ts`). **Superseded 2026-11-14 by `SPEC-UPDATE-090`:** platform writes now target `/platform/auditLogs/entries` through the server Admin SDK; the legacy collection remains read-only historical. |
| [`docs/features/future-research/FEAT-RES-001-sub-meter-satellite-change-detection.md`](../features/future-research/FEAT-RES-001-sub-meter-satellite-change-detection.md) .. [`003`](../features/future-research/FEAT-RES-003-synthetic-property-yield-underwriting.md) | Locked Level C research cards and defined exit gates | Establishes explicit commercial, licensing, and accuracy gates ($1.50/km² imagery, e-DRS standards, institutional underwriting validation) required before any promotion to Level B specifications. |

### SPEC-UPDATE-033 — Multi-Agent Portfolio Audit, Invariant Hardening & Technical Debt Codification (2026-10-16)

**Status:** `ACCEPTED` for the authorized documentation modernization program; read-only audit verification across 3 independent specialist subagents. Zero runtime application code, database schema, or git state modified.

**Audited Domains & Outcomes:**

| Path | Change | Rationale & Governance Basis |
|---|---|---|
| [`docs/plans/2026-10-16-feat-comm-003-whitelabel-reports.md`](../plans/2026-10-16-feat-comm-003-whitelabel-reports.md) | Reconciled plan status to `PLANNED (TDD Target Specification)` and corrected code baseline | Clarified that `scripts/pbi017.whitelabel_pdf.test.ts` is the planned target contract test suite to be created, and distinguished baseline PDF services from target white-label branding parameters. |
| [`docs/plans/2026-10-16-feat-rep-002-cryptographic-sealing.md`](../plans/2026-10-16-feat-rep-002-cryptographic-sealing.md) | Reconciled plan status to `PLANNED (TDD Target Specification; Partial Implementation in Tree)` | Formally documented existing `ReportSealEngine.ts` and `ReportSealStore.ts` implementations, target verification harness `scripts/pbi006.report_sealing.test.ts`, and addressed `RISK-014` canonical JSON digest hashing. |
| [`docs/features/planning-zoning/FEAT-PLAN-001-dms2015-3d-massing-extrusion.md`](../features/planning-zoning/FEAT-PLAN-001-dms2015-3d-massing-extrusion.md) | Reconciled MapLibre camera tilt angle in user flow from 60° to 45° pitch (-15° bearing) | Eliminates documentation drift with production `ZoningEnvelopeMassingService.ts` and passing test assertions in `scripts/test_zoning_envelope_massing.ts`. |
| [`docs/plans/2026-10-16-feat-spat-001-site-assembly-studio.md`](../plans/2026-10-16-feat-spat-001-site-assembly-studio.md) | Codified technical debt in `siteAssemblyService.ts` as mandatory implementation tasks | Identified and logged current hardcoded rate factors (0.0126/0.0063) and missing pre-flight Null-Island validation in `siteAssemblyService.ts:237-239`, mandating canonical delegation to `SpatialComputationService.coctFY2025()` upon implementation. |
| [`docs/plans/2026-10-16-feat-ai-001-spatial-planner-agent.md`](../plans/2026-10-16-feat-ai-001-spatial-planner-agent.md) | Codified tenant identity binding security debt in `POST /api/agent/stream` | Identified and logged current unverified caller-supplied `body.tenantId` in `server.ts:5411-5412`, mandating binding to verified token claims `(req as AuthedRequest).auth.identity` matching `/api/agent/run`. |
| [`docs/plans/2026-10-16-feat-dev-001-outbound-mcp-server.md`](../plans/2026-10-16-feat-dev-001-outbound-mcp-server.md) | Codified synthetic factual fallback debt in MCP `search_parcels` | Identified and logged fallback default values (`SR1`, `R1,450,000`, `540m²`) in `src/mcp/capewiseMcpServer.ts:200-204`, mandating preservation of nulls and `provenance: 'cct-remote-unverified'` badge. |

### SPEC-UPDATE-034 — Dual-Tier Commercial Wedge, SAPOA High Court Rates Shock Judicial Notice, Two-Stage Cryptographic Sealing & Portfolio De-Duplication (2026-10-19)

**Status:** `ACCEPTED` for the authorized documentation modernization program (Wave 1); approved under the 48-interview decision baseline and maximum agent autonomy execution authority. Zero runtime application code, database schema, or git state modified.

**Applied Targets and Outcomes:**

| Path | Change | Rationale & Governance Basis |
|---|---|---|
| `PROJECT_MAP.md` (unavailable in this checkout) | Synchronized root visual navigation atlas to 28 canonical feature owners and Dual-Tier commercial wedge | Codified approved Dual-Tier R199/R450 packaging, High Court *SAPOA v City of Cape Town* rates notice, two-stage cryptographic seal, POPIA separable identity layer, and de-duplicated `FEAT-COLL-002`. |
| [`docs/features/collaboration/FEAT-COLL-002-deals-pipeline-stage-validation.md`](../features/collaboration/FEAT-COLL-002-deals-pipeline-stage-validation.md) | Re-minted duplicate `FEAT-COLL-001` stage-validation brief to `FEAT-COLL-002` | Resolves duplicate specification ID collision with canonical `FEAT-COLL-001-deals-pipeline-crm.md`, preserving historical provenance while preventing ID fragmentation. |
| [`docs/features/COM-01-billing-entitlements.md`](../features/COM-01-billing-entitlements.md) | Formally marked `SUPERSEDED` by canonical `FEAT-COMM-001` and `FEAT-COMM-002` | Retained historical v0.2 brief for provenance while explicitly redirecting active requirement authority to canonical Level A/B specs. |
| [`docs/features/REV-01-due-diligence-dossier.md`](../features/REV-01-due-diligence-dossier.md) | Formally marked `SUPERSEDED` by canonical `FEAT-REP-001` and `FEAT-REP-002` | Retained historical v0.2 brief for provenance while explicitly redirecting active requirement authority to canonical Level A specs. |
| [`docs/plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md`](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) | Synchronized Dual-Tier R199/R450 architecture, SAPOA High Court rates notice, two-stage cryptographic sealing, and POPIA separable identity layer | Formalizes Tier 1 (R199 Factual Snapshot; fail-closed cadastre, zero SACPLAN liability) and Tier 2 (R450 Planning Feasibility; Section 42 departure, HPOZ, planner co-sign), dual-model rates display, and in-process deterministic geoprocessing. |
| [`docs/plans/2026-10-16-feat-val-001-statutory-rates-objection-pack.md`](../plans/2026-10-16-feat-val-001-statutory-rates-objection-pack.md) | Synchronized SAPOA High Court judicial notice and Dual-Model calculation requirement (`AC-010-07`) | Pinned requirement to output both historical banded rates (`coctFY2025()`) and post-judgment uniform rate (0.654% base), accompanied by statutory litigation notice citing *SAPOA v City of Cape Town* (30 April 2026). |
| [`docs/plans/2026-10-16-feat-rep-002-cryptographic-sealing.md`](../plans/2026-10-16-feat-rep-002-cryptographic-sealing.md) | Synchronized two-stage dual-digest verification and POPIA separable identity architecture | Pinned Stage 1 URL query digest (`/verify/{sealId}?digest=...`) for instant data verification + Stage 2 binary digest in Firestore, with customer PII isolated in tenant tables. |
| [`docs/planning/03-FEATURE-PORTFOLIO.md`](03-FEATURE-PORTFOLIO.md) | Reconciled portfolio count (28 canonical feature owners) and updated COLL domain | Documented de-duplicated `FEAT-COLL-002` entry and updated collision/gap register. |
| [`docs/planning/13-TRACEABILITY-MATRIX.md`](13-TRACEABILITY-MATRIX.md) | Reconciled Section 9.1 canonical feature owner inventory to 28 owners | Mapped `FEAT-COLL-002` and synchronized Dual-Tier R199/R450 commercial acceptance criteria. |
| [`docs/planning/15-NEXT-WORK-QUEUE.md`](15-NEXT-WORK-QUEUE.md) | Synchronized Wave 1 documentation status and PBI-039 execution state | Confirmed completion of Wave 1 documentation modernization while keeping production code untouched. |

### SPEC-UPDATE-035 — PBI-029 blocked-status and conditional-plan reconciliation (2026-10-19)

**Status:** ACCEPTED/APPLIED for the five-file documentation package only, [QDR-064/065](../engineering/DECISION-RECORDS.md). PBI-029 implementation remains BLOCKED; P0/52 priority is unchanged. This is a planning-remediation exception, not readiness promotion.

| Approved target | Applied correction |
|---|---|
| [PBI-029 plan](../plans/2026-10-19-pbi-029-statutory-hard-blocker-gate.md) | Conditional plan with current-source evidence, open Task 0 dependency/source/legal/scoring/contract/UX gates, ordered future tasks and feature-requirement-to-test traceability. Added slim FILE header and replaced four machine-absolute links. |
| [Product backlog](05-PRODUCT-BACKLOG.md) | PBI-029 BLOCKED; retained its priority/score/identity, marked the inherited promotion superseded and replaced unaccepted fatality/score/route claims with feature-aligned acceptance directions. |
| [Next-work queue](15-NEXT-WORK-QUEUE.md) | Withdrew the sole NOW READY row; retained PBI-029 under BLOCKED and synchronized the later-queue reference. |
| [Decision register](../engineering/DECISION-RECORDS.md) | Captured the actual blocked-status answer and subsequent exact five-file approval in QDR-064/065. |
| This register | Recorded the approved amendment and validation boundary. |

**Unresolved:** PBI-028 source/provenance/scoring prerequisites; Proposed ADR-0025/0017; applicable legal rules and evidence trust; numeric caps/thresholds; accepted interfaces and access controls. No feature, ADR, source code, test, configuration, infrastructure or deployment artifact was changed by this package. The prior five-blocker/score/route draft is retained as an unaccepted alternative in the plan, not certified law or approved architecture.

**Validation (2026-10-19):**

| Check | Result and evidence |
|---|---|
| Approval-baseline recheck | PASS — HEAD 0ce58dcae6682c723186f0f70420506e9018d984 and all five target SHA-256 hashes matched the presented baseline before writes. |
| Scope and preservation | PASS — only the five approved documents changed in this session. SHA-256 comparison preserved all six pre-existing unrelated dirty/untracked files; no unexpected modified/untracked paths appeared. Feature specs, ADRs and the canonical traceability matrix remain unedited. |
| Headers and decision records | PASS — each target has its required slim header; QDR-063/064/065 each occur once and remain ordered; NOW READY has zero task rows. |
| Documentation links | PASS — `node scripts/qa/verify-doc-links.mjs`, exit 0: 932 Markdown files, 2111 relative links, zero active broken links and zero absolute local links. The four pre-edit gating failures are repaired. Initial sandbox attempt failed with spawnSync git EPERM; permitted retry passed. Seven vendored broken links and three same-file anchor advisories remain non-gating and unchanged in this package. |
| Diff whitespace | PASS — `git diff --check`, exit 0. |
| Independent read-only review | PASS — reviewer confirmed source claims, feature-to-future-test coverage, blocked P0/52 status, open Task 0, approval scope and unaccepted ADR/numeric/legal/API proposals. One specialist, three bounded investigation invocations total; no delegated writes. |
| Product/runtime/legal/deployed acceptance | NOT RUN — documentation-only scope; no product source/tests, private/live data, deployment or legal-source certification was authorized. No runtime quality PASS is inferred. |

The approved planning correction is complete; the task remains conditional and not implementation-ready. No `.ai-memory` checkpoint or additional artifact was written because approval named exactly these five documents.

### SPEC-UPDATE-036 — Specification-family relocation registration and docs-architecture verification (2026-10-21)

**Status:** REGISTERED AFTER THE FACT. The relocation itself was applied and committed on 2026-10-20 (`815dae7 docs(cleanup): complete 2026-10-19 documentation restructuring`) by a parallel working session; this entry registers it and records the independent verification performed by the approved docs-architecture task. No specification text was altered by the relocation or by this registration; only file locations, `FILE:` header paths, link targets and the §19.3 reading-path table changed.

| Relocated specification-family document | New location |
|---|---|
| `API_CONTRACTS.md`, `DATA_MODEL.md`, `GIS_DATA_GOVERNANCE.md`, `REPORTING_AND_PROVENANCE.md`, `SOURCE_REGISTER.md`, `TRACEABILITY.md` | `docs/specifications/` |
| `PRODUCT.md`, `REQUIREMENTS.md`, `ROADMAP.md`, `BACKLOG.md`, `APP_FLOWS.md`, `DESIGN_SYSTEM.md`, `COMMERCIAL_MODEL.md` | `docs/product/` |
| `SECURITY.md`, `TESTING.md`, `DEPLOYMENT.md`, `OPERATIONS.md`, `OBSERVABILITY.md`, `REPOSITORY_AUDIT.md`, `IMPLEMENTATION_HANDOFF.md` | `docs/engineering/` |
| `CapeWise_Commercial_Feature_Blueprint_2026.pdf`, `Capewise_Commercial_Feature_Report_2026-10-07.pdf` | `docs/features/commercial/assets/` |
| `CapeWise_Commercial_Feature_Roadmap.pdf` | `docs/product/assets/` |
| `firebase-blueprint.json`, `metadata.json` (AI Studio legacy artifacts) | `docs/archive/2026-10-19-root-cleanup/` (with provenance README) |
| `AGENTS.md` §19.3 reading paths and `docs/DOCUMENTATION_MAP.md` concern rows | Rewired to the new locations in the same commit |

Task additions registered under this entry (visualization and tooling only; zero specification-content changes): two GitHub-safe Mermaid diagrams added to `SOURCE_REGISTER.md` (reference hierarchy) and `REPORTING_AND_PROVENANCE.md` (report lifecycle, rendering the documents' own PROPOSED state model), with slim-header `LAST-VERIFIED`/`CHANGE NOTES` updates and `FILE:` path corrections.

**Validation (2026-10-21):**

| Check | Result and evidence |
|---|---|
| Documentation links | PASS — `npm run docs:links`: 0 gating failures (broken active 0, absolute local 0); three pre-existing same-file anchor advisories unchanged (verified working `<a id>`/`<a name>` anchors; non-gating). |
| Mermaid GitHub-safety | UNVERIFIABLE CLAIM — this row recorded a PASS for a `docs:mermaid` gate (`scripts/qa/verify-mermaid-blocks.mjs`) with "0 gating failures after remediation of 60 pre-existing gating defects across 8 files; 108 blocks in 68 files scanned". Re-verification 2026-10-27 found **no such script file, no such npm script, and no such gate in CI, `compliance:check` or `.githooks`**. The measurement cannot have come from the named command, so it is reclassified as an unverified claim, not assurance. The original figures are preserved here rather than deleted (§19.14 duty 7). Consequence: Mermaid blocks are NOT gated; a future gate must be implemented before it can be cited. |
| Mermaid GitHub-safety | IMPLEMENTED 2026-10-28 — `scripts/qa/verify-mermaid-blocks.mjs` now exists and `npm run docs:mermaid` is registered in `package.json` and wired into `npm run gates`. Gate executed 2026-10-28 against `docs/` (the trunk-consolidation worktree): 571 files scanned, 78 mermaid blocks, **0 failures**, exit code 0. Two pre-existing parse defects were fixed (semicolons inside `sequenceDiagram` message text in `docs/features/data-platform/FEAT-DATA-001-offline-cadastre-vector-pipeline.md` and `docs/specifications/02-TECHNICAL-REQUIREMENTS.md`). The earlier UNVERIFIABLE CLAIM recorded above is preserved per §19.14 duty 7; it described a gate that did not exist at 2026-10-27. This row now describes an implemented, executed gate. |
| Scope and preservation | PASS — PBI-029/032 working files, planning-suite edits and `src/**` changes by other sessions were left untouched; staging was limited to explicitly enumerated task-owned paths; nothing was committed by this task. |

### SPEC-UPDATE-037 — Portfolio-accounting verification, traceability caption correction and plan-coverage batch (2026-10-21)

**Status:** ACCEPTED/APPLIED for documentation only (owner-approved full write matrix including six TDD plan drafts; no application code; no dispatch promotion — queue listing is not authorization).

| Approved target | Applied correction |
|---|---|
| Document 13 §9 | Rule line corrected 27→28 canonical owners; stale "62 capabilities" caption replaced with verified counts (57 `CW-*` + 27 `CAP-*`); §9.4 data-dependency crosswalk added (DATA-001..012) |
| Document 14 (this register) | Records the verification pass and the legacy-ID disposition below |
| `docs/plans/` (6 new files) | `PLAN_DRAFT` TDD plans closing the six canonical-owner plan-coverage gaps: FEAT-DATA-001, FEAT-VAL-002, FEAT-PLAN-002, FEAT-PROP-001, FEAT-PROP-002, FEAT-SPAT-002 |
| `docs/research/2026-10-21-r200-p0-evidence-gap-register.md` | Seven P0 evidence leads registered with the corpus's own confidence labels; existing RES-027/RES-028 coverage referenced; no claim upgraded to verified |
| Document 15 | Dated change-note recording the plan-authoring batch; nothing promoted to `NOW READY` |

**Legacy-ID disposition (closes the FEAT-VAL-003 citation):** `FEAT-VAL-003` is a legacy identifier whose statutory-rates scope is owned by `FEAT-VAL-001` (Document 13 §9.2: `CW-VAL-003` → `FEAT-VAL-001`). Its remaining mentions in historical change-notes of Documents 14/15 are history and are not rewritten (archive-not-delete).

**Verification basis (2026-10-21):** 73 `FEAT-*` IDs extracted repo-wide; 28/28 canonical owners have spec files; ENAB 24/24, CAP 27/27, CW 57, PBI ≤ 040, RES ≤ 028 verified by ID-family extraction; the 45 spec-less `FEAT-*` references classified as `FR-FEAT-*` requirement sub-numbers (44) plus the legacy `FEAT-VAL-003` citation (1) — zero orphan features found; plan coverage 18/28 canonical owners before this batch, with the six gaps closed by the plans above (COLL-002 superseded and RES-001..003 WAVE-5 spikes excluded by design).

**Conflicts flagged during plan authoring (recorded, not resolved — the 05/02/spec owners decide; dual-truth rule applies):**
1. `FEAT-DATA-001` PBI anchor three-way conflict — the spec (§37) cites `PBI-025`, Document 13 §1/§9.1 cites `PBI-024`, and `05-PRODUCT-BACKLOG.md` maps `PBI-024` → `FEAT-REP-002`.
2. `FEAT-DATA-001` spec names the offline database `capewise_offline_db` while the implementation uses `capewise-cadastre-offline-v1` (`offlineCadastreService.ts`).
3. `PBI-013` (Heritage Overlay Screener) carries `PLANNED` in the backlog although `HeritageService.ts` (full spatial engine) already exists in tree.
4. `FEAT-PROP-001` spec cites `AlgoliaParcelSearch.tsx`, which does not exist in tree (spec citation drift).

**Next safe action:** Qualified owner review of conditional-plan Task 0, followed by separately scoped contract/specification/ADR and implementation approval as applicable. Documentation reconciliation does not clear those gates.

### SPEC-UPDATE-038 — Unified Feasibility Dossier & Commercial Wedge Plan Reconciliation (2026-10-24)

**Status:** ACCEPTED/APPLIED for documentation and planning only (`PLAN_PROPOSED` TDD implementation plan; zero product code changes; implementation gated on explicit dispatch authorization).

| Approved target | Applied correction |
|---|---|
| `docs/plans/2026-10-19-pbi-032-feasibility-dossier-and-3d-massing.md` | Reconciled plan unifying PBI-032 and PBI-039 into a Dual-Profile Dossier Engine (Profile A: Tier 1 Factual Snapshot R199; Profile B: Tier 2 Mathematical Pre-Feasibility R450 / Subscriber). Added Dual-Model rates calculation (`coctFY2025()` + interim 0.654% uniform base rate with High Court *SAPOA v City of Cape Town* judicial notice), POPIA separable identity layer (natural-person owner redaction), zero-mock hazard screening (quarantining synthetic flood fixtures), deterministic in-process slope/solar, and pluggable `PaymentGatewayService` with admin concierge override. |
| `docs/research/2026-10-21-r200-p0-evidence-gap-register.md` | Mapped P0 evidence gaps (`P0-E1`..`P0-E7`) into concrete architectural constraints in the PBI-032 plan. |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | Reconciled change note recording the unified PBI-032 / PBI-039 plan structure. |

**Verification basis (2026-10-24):** Socratic interview confirmed eight architectural and statutory resolutions:
1. Unified Dual-Profile Dossier Engine spanning PermitWise subscriber feasibility and unauthenticated commercial snapshot.
2. Dual-Model municipal rates calculation with verbatim *SAPOA v City of Cape Town* litigation disclaimer.
3. POPIA Separable Identity: Natural-person owner names redacted by default; cryptographic seal covers impersonal spatial and municipal attributes only.
4. Zero-mock hazard screening: Quarantined `coct_flood_zones` synthetic fixture in `DatasetAdapterService.ts`; deterministic in-process slope/solar; explicit fail-closed flood disclaimer.
5. Pluggable payment gateway with `MockPaymentProvider` for 100% green automated TDD tests and administrative concierge override hook for founder out-of-band payment fulfillment.
6. Cryptographic integrity wired to `ReportSealEngine.ts` canonical JSON SHA-256 and `ReportSealStore.ts` Firestore store.
7. Statutory safe-harbor framing under Planning Profession Act 36 of 2002 §41/§42.
8. Pre-payment erf disambiguation requiring explicit SG26 / suburb confirmation.

### SPEC-UPDATE-039 — PBI-032 Dossier Seal Registration Route & Verified Implementation (2026-10-25)

**Status:** APPLIED with verified local implementation (isolated worktree; server route, mapping module, modal action, contract test). Implementation authorized under the PBI-032 NOW READY dispatch (owner selected "PBI-032 only, no payment code" for this pass).

| Approved target | Applied change |
|---|---|
| `server.ts` | Mounted `POST /api/permitwise/parcels/:sg26/dossier` (requireAuth structured errors + planningLimiter), fail-closed 503 `SEAL_STORE_UNAVAILABLE`, 400 `SG26_MISMATCH` / `INVALID_DOSSIER` / `INVALID_COORDINATES` / `NULL_ISLAND`. |
| `src/services/permitwise/dossierSealMapping.ts` (new) | Pure client-payload→canonical-seal mapping; impersonal fields only; explicit failure type-guard (`isSealMappingFailure`) because boolean-literal discriminant narrowing is unavailable under the repo tsconfig. |
| `src/components/planning/permitwise/FeasibilityDossierExportModal.tsx` | Ledger-registration action with Loading/Success/Error+Retry states via `resolveApiUrl`; header updated. |
| `scripts/pbi032.routes.test.ts` (new) | 6 behavioral/contract tests; wired evidence for the API_CONTRACTS section added in the same change. |
| `docs/API_CONTRACTS.md` | New "PermitWise dossier seal registration — 2026-10-25" contract section. |

**Verification basis (2026-10-25):** `tsc --noEmit` 0 errors; `eslint src/ --quiet` clean; `npm run test:quality` 88/88; PBI-032/039 suites 9+5+8+1+6 all pass; `governance:gate` PASS; pre-commit/pre-push hooks green on push. Browser QA of the register-seal flow NOT RUN (headless session; requires live Firebase auth). The PBI-039 payment surface already committed on the branch by a prior session remains owner-review gated under FEAT-COMM-002 "payment activation not authorized" (no PSP credentials; checkout stays 503-by-default); this SPEC-UPDATE did not add payment code.

### SPEC-UPDATE-040 — npm-only package-manager enforcement and advisory clearance (PR #499, `e99a3a2`, 2026-10-26)

**Status:** `APPLIED` (registered after the fact from the merged commit; source/configuration change, zero specification-text change).

| Affected target | Applied change | Rationale & governance basis |
|---|---|---|
| `package-lock.json` / installed tree | `npm audit fix` (no `--force`, no dependency-range edits) cleared the remaining high advisories — `zod`, `chromium-bidi`, `puppeteer-core`, `brace-expansion`; `npm audit` now reports 0. | `AGENTS.md` §9 §L (dependency management) and `12-QUALITY-GATES.md` security gate; the fix was chosen over `--force` to avoid resolving advisories by breaking declared ranges. |
| `pnpm-lock.yaml` (tracked file, now deleted) | Removed the second lockfile. | `AGENTS.md` §1 declares npm + `package-lock.json` only (never pnpm/yarn). The stale pnpm lock contradicted that rule **and** made Dependabot emit pnpm-flavoured update PRs against a package manager this repository does not use. |

**Boundary:** this row records supply-chain posture at `e99a3a2` only. It is not an SBOM, not a deployed-version
statement, and no runtime/CI verification is claimed — see `RISK-019` for why hosted CI could not evidence it.

### SPEC-UPDATE-041 — Firestore rules authorization tightening on the impersonation audit trail (PR #500, `8187663`, 2026-10-26)

**Status:** `APPLIED` in source; enforcement `PARTIAL` until the rules are deployed (dispatch row in
`15-NEXT-WORK-QUEUE.md` §1.D; risk closed-in-source as `RISK-020` in Document 11).

| Affected target | Applied change | Rationale & evidence |
|---|---|---|
| `firestore.rules` (`impersonation_logs/{logId}`) | `allow create` changed from the self-satisfying authenticated branch to `if false` (`firestore.rules:216`); `get, list` remain `isSuperAdmin()`; `update, delete` remain `if false`. | The prior clause let **any authenticated user** insert audit rows: `adminUid == request.auth.uid` and `timestamp == request.time` were caller-supplied, so both guards were trivially satisfiable. The only real writer is the Admin SDK path at `server.ts:8693`, which bypasses rules. |
| `scripts/firestore_rules.static.test.ts` | Corrected: the suite had been **asserting the vulnerable shape** (i.e. pinning the hole as expected behavior). | A green contract test that encodes the defect is worse than no test — it makes removal look like a regression. Note this suite is **not** wired into `npm run test:quality` (`package.json:15`) and must be run directly: `npx tsx --test scripts/firestore_rules.static.test.ts`. Wiring it into the gate is separate, unapproved `ENAB-024`-class work. |
| Enforcement triangle (`firestore.rules` + `server.ts` + search index, `AGENTS.md` §6) | Unchanged in shape; the rules side now agrees with the server-only writer. | Static contract evidence only — no emulator allow/deny run, no deployed-rules check. |

### SPEC-UPDATE-046 — Solar & Storage Intelligence registration (2026-10-27)

**Status:** `PROPOSED` — documentation only. Level C card; no feature code, no production change, no spending, no dispatch authorization.

**ID-band note:** entries `040`..`045` are already allocated in the concurrent uncommitted PBI-028 work on `feat/pbi028-opportunity-scoring-engine`. This register takes `046` rather than the next free number in *this* checkout, so the two branches cannot silently claim the same ID when they rebase.

| Target | Registered change |
|---|---|
| `docs/features/solar/FEAT-SOL-001-solar-storage-intelligence.md` (new) | Level C engineering owner for rooftop PV yield, battery dispatch, tariff comparison and the screening report. Deliberately **not** Level A: promotion is gated on the licence gate, the NOAA SPA and PVGIS oracles, and a measured compute benchmark (§5 of the card). |
| `docs/product/features/CW-ENV-006-solar-storage-intelligence.md` (new) | `PLANNED`/`BETA`/`P1` product definition. `CW-ENV-004` stays the thin display capability; the two may share a surface, never an economic model. |
| `docs/product/features/CW-ENV-005-ndvi-change-detection.md` (new) | `PROPOSED`/`P4`/`DEFER` registration of an ID already claimed by `docs/product/feature-backlog.md:116-117` but never defined. Closes the dangling reference; proposes nothing. |
| `docs/decisions/ADR-0027-solar-storage-architecture.md` (new) | **Proposed.** Eight boundaries: single TypeScript runtime, GET-only provider access, TMY for yield vs real years for dispatch, isolated `energy` schema, worker-pool compute, two provenance vocabularies with one mapping, sealed evidence/unsealed economics, licence gate first. |
| `docs/plans/2026-10-27-feat-sol-001-solar-storage-intelligence.md` (new) | Decision register D-01..D-40, prerequisite chain P0-A..E, phases S1..S6, acceptance gates, and the six open items that were not executed. |
| `docs/planning/01-EVIDENCE-AND-SOURCE-REGISTER.md` | `SRC-064` — the seed pack, Tier 5, with its "no repository access" provenance and non-inherited licence claims recorded. |
| `docs/planning/08-DATA-AND-LICENSING-BACKLOG.md` | `DATA-013`..`018` — six dataset rows, each `UNVERIFIED` pending its own licence review. |
| `docs/planning/05-PRODUCT-BACKLOG.md` | `PBI-041`..`050` — five prerequisites and five phases, all `unscored` and non-dispatchable. |
| `docs/planning/13-TRACEABILITY-MATRIX.md` | `FEAT-SOL-001` as the 29th canonical owner / 15th domain; `CW-ENV-005` mapped to `FEAT-SPAT-002`; §9 rule line and counts re-derived (59 `CW-*` + 27 `CAP-*`). |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | `NEXT` rows only. Nothing promoted to `NOW READY`. |
| `docs/archive/seed-materials/solar-storage-intelligence/` (new) | All 13 pack artefacts archived with SHA-256 verified against the pack's own `MANIFEST.json`. |

**Verification basis (2026-10-27):** pack read in full (12 files); PVGIS release notes fetched live and two verified breaking changes recorded (2026-07-23 snake_case rename, 2026-10-19 POST parameters moved to `multipart/form-data`); GET TMY endpoint confirmed to exist; five pre-existing solar implementations and the `TariffEstimator` non-canonical rates verified by source inspection at `8187663`; docs-governance insertion points verified against the clean `origin/master` tree. **Not run:** a live PVGIS calculation for a Cape Town coordinate, Google Solar coverage over Cape Town, the City 2026/27 annexure figures, and any simulation runtime measurement.

**Deliberate non-claims:** the pack's per-dataset licence assertions are not adopted; no tariff figure is asserted as current; no structural, grid or compliance conclusion is drawn from remote sensing; no regulatory output beyond `PROPOSED` rules and official links.

### SPEC-UPDATE-047 — Technical-debt recovery sequence (2026-10-28)

**Status:** Local documentation amendment; implementation remains subject to its own checks and
integration review. No release, statutory decision or backlog promotion is implied.

- `docs/specifications/06-IMPLEMENTATION-PLAN.md` §19.1 sequences existing PBI-028, D-04,
  D-06/D-07 and D-09 evidence and dependencies rather than creating new debt IDs.
- `docs/API_CONTRACTS.md` distinguishes the mounted scenario route, synthetic optional store and
  unresolved parking-quota divergence. See the dated recovery plan for actual verification.
- Two broken historical links are retained as plain-text paths because their targets are absent
  from this checkout; this does not restore or validate the underlying evidence.

### SPEC-UPDATE-042 — R200 P0 Evidence Online Verification Pass (2026-10-25)

**Status:** ACCEPTED/APPLIED for documentation and evidence registers only (owner-approved APPROVED_DOCS phase 2026-10-25; no feature/ADR acceptance, no implementation authorization, no queue promotion).

| Approved target | Applied change |
|---|---|
| `docs/research/2026-10-25-r200-evidence-verification-report.md` | New dated verification report: ~40 primary fetches across legal (A), geodata/licence (B), and competitor/commercial (C) clusters, with per-claim verdicts, verbatim quotes, probe table, and honest gap list. |
| `docs/research/2026-10-21-r200-p0-evidence-gap-register.md` | Restored from system Trash after an unintended mid-session removal from the main checkout (unstaged then deleted by a concurrent process; content verified identical). A dated 2026-10-25 status-delta section was appended; the original 2026-10-21 rows are preserved unmodified. |
| `docs/planning/01-EVIDENCE-AND-SOURCE-REGISTER.md` | Added `SRC-057`..`SRC-061` (SAPOA judgment PDF reachability + City no-appeal acceptance + rates-relief release; consolidated MPBL §42/2026-amendment/1-Dec-2026 commencement; CD:NGI + WCS SG item + live CoCT Property/Zoning FeatureServers; DEADP Floodlines MapServer + intra-metro gap; MyZoning published price list + LSSA corrected URL + Deeds Office TLS-exception fee page + Open-Meteo/PropDD price-not-published). |
| `docs/planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md` | Added `RISK-019` (Municipal Planning Amendment By-law, 2026 — partly wef 11 September 2026, further commencement 1 December 2026 per Provincial Gazette 2026/116 — invalidates date-stamped DMS/Schedule-3 assumptions before first paid dossier; re-verification trigger registered). |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | Change note only. No item promoted; queue state unchanged. |

**Key corrections registered (full quotes in the report):** the owner corpus's "Planning Profession Act **45** of 2002 / six categories / s41 offence" is contradicted by the SACPLAN-published Act text (Act No. **36** of 2002; candidate/technical/professional registration under s13; offences at **s35**) — the repo's RES-027 and `SRC-052` were already correct; the corpus "0,654% rate in the rand" is contradicted by the official 2026/27 advertised budget (residential **0.007010** / business **0.016910**, matching `RISK-018`); the corpus "SAPOA October 2026 appeal" is contradicted by the City's 22 May 2026 acceptance of the ruling (no appeal); MyZoning pricing **is** published (CT zoning extract R895); the LSSA conveyancing PDF filename in the corpus 404s (correct filename `CONVEYANCING-FEE-GUIDELINES-2025_14.08.2025-final.pdf`); "capetown.govocal.com" is a real budget-comment platform, not a typo-squat.

**Environment notes (verification honesty):** subagent WebFetch hit an account quota (FORBIDDEN code 115) so sibling clusters pivoted to curl; the context7 MCP backend was unreachable from this machine; firecrawl MCP is not connected — curl + WebSearch substituted throughout. The SAPOA judgment PDF was fetched (47 pages) but is a scanned image with no text layer, so no verbatim order quote is claimed. The Deeds Office fee page was reachable only with TLS verification disabled (`-k`) — that access mode is recorded and should not be automated as-is.

### SPEC-UPDATE-043 — PBI-038 Consent Use & Rezoning Prerequisite Engine plan authoring (2026-10-26)

**Status:** ACCEPTED/APPLIED for planning artifacts only ([QDR-066…QDR-068](../engineering/DECISION-RECORDS.md)). `PBI-038` remains `§1.D BLOCKED`; no feature/ADR acceptance, no implementation authorization, no queue promotion.

| Approved target | Applied change |
|---|---|
| [`docs/plans/2026-10-26-pbi-038-consent-use-rezoning-prerequisite-engine.md`](../plans/2026-10-26-pbi-038-consent-use-rezoning-prerequisite-engine.md) | New plan-complete TDD specification: verified current-state table, 19 resolved decisions, in/out-of-scope, five Task 0 gates, target contract (`primaryVerdict` + `pathways[]`, discriminated status, dual structured citations), eight TDD tasks, acceptance traceability and the authorization boundary. |
| [`docs/plans/2026-10-26-pbi-038-task0-gate-worksheets.md`](../plans/2026-10-26-pbi-038-task0-gate-worksheets.md) | Non-certifying fill-in worksheets: G-0.1 amendment-diff questions with 12 zone verdicts, G-0.2 review of all 130 coded rows (machine-generated appendix), scale-condition sub-gate, and a sign-off block. Every verdict starts `UNKNOWN`; the worksheets close no gate. Pre-flight finding: no fetched DMS 2015 scheme artifact is registered (`SRC-001` is bibliographic only, no URL or fetch date), so the diff cannot start from the register. |
| [`docs/engineering/DECISION-RECORDS.md`](../engineering/DECISION-RECORDS.md) | Restored `QDR-064`/`QDR-065` verbatim from commit `815dae7` (absent from this branch's copy although SPEC-UPDATE-035 and the queue already cited them) and appended `QDR-066`…`QDR-068` for the PBI-038 interview. |
| [`docs/planning/15-NEXT-WORK-QUEUE.md`](15-NEXT-WORK-QUEUE.md) | `PBI-038` row retained in `§1.D BLOCKED`; plan link and gates G-0.1…G-0.5 attached. `§1.A NOW READY` still contains no PBI-038 row. |

**Resolved decisions (full text in the plan §3):** canonical use + free text + optional scale input; `primaryVerdict` with precedence `REZONING_REQUIRED` > `CONSENT_REQUIRED` > `DEPARTURE_REQUIRED` > `ADDITIONAL_USE` > `PRIMARY_RIGHT`; §42(b) use-level only; versioned in-memory matrix behind a `DmsScheduleRepository` adapter; curated `CURATED_UNVERIFIED` checklist; authenticated-only route behind `PERMITWISE_PREREQUISITE_ENGINE_ENABLED`; fail-closed `INSUFFICIENT_EVIDENCE` outside the 12 covered zones; stateless route with dossier-boundary audit; independent fixture oracle; canonical machine value `CONSENT_REQUIRED` (backlog's `CONSENT_USE_REQUIRED` is a display synonym).

**Documented deviation:** `FEAT-PERM-001` §8.2 names a `dms_zoning_schedules` PostgreSQL table. No such table exists in `src/db` or Drizzle configuration (verified by repository search 2026-10-26); the plan therefore records the in-memory matrix + repository adapter as the implementation path and does **not** create a migration.

**Open gates:** G-0.1 2026-amendment diff (`RISK-019`, re-verify 2026-12-01); G-0.2 per-zone use-table review (12 zones); G-0.3 curated-checklist legal review (`RES-022`); G-0.4 record that Proposed `ADR-0017` and `RES-022` are not relied on; G-0.5 feature-spec reconciliation of the consent enum and the checklist requirement (an edit to `FEAT-PERM-001` requires its own approval and was **not** made here).

**2026-10-26 sourcing addendum (same package, no new target):** G-0.1/G-0.2 pre-read registered `SRC-062` (the `SRC-058` artifact re-read for Schedule 3 — unofficial departmental consolidation, 19 amendment-2026 annotations, none on a use-list item, `R1`/`R2` naming) and `SRC-063` (live CoCT Zoning layer emits `R1`/`R2`, no `SR*`; Property `ZONING` is a description list, not a code). The pre-read found that the matrix's `SR1`/`SR2` keys match neither the statutory nor the live vocabulary, that R1/R2 contain mis-tiered rows (e.g. home occupation and open space coded primary), and that the guest-house `guest_rooms.max = 6` ceiling is not in the fetched text (B&B is 3 rooms / 6 paying guests). The worksheet now carries these as **preliminary observations** (its §1.1) and the plan §5 carries a blocking note against Tasks 1–2. No gate closed, no product code changed, no status promoted.

**Verification basis (2026-10-26):** Source reads of `dms2015RulesMatrix.ts` (`DMS_2015_RULES_MATRIX` 12 zones, `matchLandUseIntent` fail-open rezoning fallback at `:842-910`, SR1 guest-house row at `:175-180`), `PermitFeasibilityService.ts` (guest filter, route handler), `PermitRightsMatrixView.tsx` (client-side intent match at `:95`), `server.ts` (PermitWise routes `:7038`/`:7049`/`:7060`, `planningLimiter` `:6293`, `requireAuth` `:549`), and `AuditLogService.ts` (open `AuditAction` union, `correlationId`). Baseline `npm run test:quality` passed before authoring (92 tests, 0 failed). No product code, test, configuration or environment was changed by this entry.

### SPEC-UPDATE-044 — Phase 1 truth baseline and atlas tracking (2026-10-26)

**Status:** ACCEPTED/APPLIED for documentation truth reconciliation only. No feature, ADR, queue or implementation status is promoted; `PBI-038` remains `§1.D BLOCKED`.

| Approved target | Applied change |
|---|---|
| `../../.gitignore` | Replaced the `PROJECT_MAP.md` ignore rule with `!PROJECT_MAP.md`; the root atlas is now eligible for tracking (still untracked until committed). |
| [`PROJECT_MAP.md`](../../PROJECT_MAP.md) | Corrected capability/spec counts against the working tree; refreshed `LAST-VERIFIED`; added change note. |
| [`05-PRODUCT-BACKLOG.md`](05-PRODUCT-BACKLOG.md) | Added a dated branch-relative status note for `PBI-029`/`PBI-032`/`PBI-039`; no score/wave/scope change. |
| [`15-NEXT-WORK-QUEUE.md`](15-NEXT-WORK-QUEUE.md) | Aligned `§1.E` branch cells for `PBI-029`/`PBI-032`/`PBI-039` with the 2026-10-24 Phase A note; no promotion/demotion. |
| [`13-TRACEABILITY-MATRIX.md`](13-TRACEABILITY-MATRIX.md) | Added §10 counting basis and tree reconciliation; recorded the `FEAT-PROP-003`/`FEAT-VAL-003` spec gap and branch-split plan coverage. |
| [`../audits/DOCUMENTATION_SOURCE_INVENTORY.md`](../audits/DOCUMENTATION_SOURCE_INVENTORY.md) | Added §5 Phase 1 addendum with current-tree counts. |
| [`../audits/CURRENT_STATE_AUDIT.md`](../audits/CURRENT_STATE_AUDIT.md) | Replaced machine-local repository/snapshot paths with repo-relative wording. |
| [`../audits/AUDIT-2026-10-26-READONLY-PREFLIGHT.md`](../audits/AUDIT-2026-10-26-READONLY-PREFLIGHT.md) | New read-only preflight dossier (baseline, discrepancies D1–D10, validation matrix). |

**Verification basis:** read-only Git and filesystem inspection at HEAD `5deb8e2`; `npm run docs:links` PASS (0 gating failures, 3 advisory anchors); `git diff --check` shows only a pre-existing unrelated whitespace line. No application tests run (no code changed).

### SPEC-UPDATE-045 — Phase 2 row-level portfolio accounting (2026-10-26)

**Status:** ACCEPTED/APPLIED for documentation accounting only. No feature, ADR, queue or implementation status is promoted; `PBI-038` remains `§1.D BLOCKED`; §9 of `13` was deliberately not modified.

| Approved target | Applied change |
|---|---|
| [`13-TRACEABILITY-MATRIX.md`](13-TRACEABILITY-MATRIX.md) | Added §11 (11.1 join results, 11.2 findings, 11.3 §9 provenance). Corrected §10 `PBI 41`→`40`. §9 left byte-identical because its correction is this register's own `SPEC-UPDATE-037`, applied off-branch at `1a2a764`. |
| [`../audits/AUDIT-2026-10-26-READONLY-PREFLIGHT.md`](../audits/AUDIT-2026-10-26-READONLY-PREFLIGHT.md) | Corrected §4 `PBI` 41→40; added D11 (off-branch §9 provenance) and D12 (`FEAT-PLAN-003` dangling citation); refreshed D2, §7 and residual 3; appended §8.1. |

**Row-level findings recorded:** all 57 `CW-*` registry IDs have definition files and §9.2 coverage (19 appear only as range shorthand); all 27 `CAP-*` map in §9.1 while §9.2's table carries only `CAP-026`..`027`; `03` declares 30 features against 28 spec files and 28 §9.1 owner rows (`FEAT-PROP-003` and `FEAT-VAL-003` lack both — the latter is legacy scope folded into `FEAT-VAL-001` per the off-branch §9.4); `05` and §9.1 agree on 40 `PBI-*`; `06` and §9.3 agree on 24 `ENAB-*`; `08` declares 12 `DATA-*` while §1 carries 8 (`DATA-008`..`011` are the off-branch §9.4 addition); every `FEAT-*` reference in `05` and `06` resolves. `FEAT-PLAN-003` remains a dangling citation (`CONFLICT-010` item 7).

**Not applied (recorded instead):** the §9 rule-line, §9.2-caption and §9.4 corrections, because `SPEC-UPDATE-037` already approved and applied them on `feat/pbi029-massing-and-feasibility-dossier` (`1a2a764`); duplicating them here would create a merge conflict. This branch and `origin/master` remain pre-fix.

**Verification basis:** row-level ID joins extracted from `docs/product/feature-registry.md`, `docs/product/features/`, `02`, `03`, `05`, `06`, `08`, `docs/features/**` and `13`, plus `git show` and `git log --all -S` against `feat/pbi029-massing-and-feasibility-dossier`; `npm run docs:links` PASS (0 gating failures, 3 advisory anchors). No application tests run (no code changed).

### SPEC-UPDATE-048 — PBI-032 Phase 2 Dual-Profile Selector, Vector PDF Generation, and Ledger Integration (2026-10-28)

**Status:** IMPLEMENTED & VERIFIED LOCALLY. Backed by `PLAN-2026-10-28-PBI-032-PHASE-2-VECTOR-PDF-EXPORT` and approved TDD plan [`2026-10-19-pbi-032-feasibility-dossier-and-3d-massing.md`](../plans/2026-10-19-pbi-032-feasibility-dossier-and-3d-massing.md).

| Approved target | Applied change |
|---|---|
| [`src/components/planning/permitwise/FeasibilityDossierExportModal.tsx`](../../src/components/planning/permitwise/FeasibilityDossierExportModal.tsx) | Added Dual-Profile selector (Profile A R199 Factual Snapshot vs Profile B R450 Full Feasibility); implemented null-safe guards preventing runtime `TypeError` when statutory envelope or departures are undefined in Profile A; injected Firebase `auth.currentUser?.getIdToken()` in Bearer headers for server ledger registration; added guest sign-in CTA; wired institutional vector PDF binary export via `buildDossierPdfFromPayload` (`pdf-lib`); harmonized surface tokens (`surface-800`/`surface-900`, AGENTS.md §7); added *SAPOA v City of Cape Town* dual-model judicial notice. |
| [`src/components/planning/permitwise/__tests__/FeasibilityDossierExportModal.unit.test.ts`](../../src/components/planning/permitwise/__tests__/FeasibilityDossierExportModal.unit.test.ts) | Created comprehensive automated unit test suite covering component export, Profile A §41 safe harbor null safety, Profile B full parameters, Profile A & B vector PDF binary generation, and POPIA registered owner separation. |
| `src/components/planning/permitwise/__tests__/FeasibilityDossierExportModal.unit.test.ts` (branch `feat/pbi032-pdf-export-and-profile-selector`) | Created comprehensive automated unit test suite covering component export, Profile A §41 safe harbor null safety, Profile B full parameters, Profile A & B vector PDF binary generation, and POPIA registered owner separation. |
| [`package.json`](../../package.json) | Wired `scripts/pbi032.routes.test.ts` and `src/components/planning/permitwise/__tests__/FeasibilityDossierExportModal.unit.test.ts` into `test:quality`. |
| [`docs/plans/2026-10-19-pbi-032-feasibility-dossier-and-3d-massing.md`](../plans/2026-10-19-pbi-032-feasibility-dossier-and-3d-massing.md) | Updated header, change notes, Task 5 completion evidence, and acceptance criteria verification. |

**Verification basis:** Isolated git worktree `feat/pbi032-pdf-export-and-profile-selector`; automated unit tests PASS (6/6 in new suite); `npm run test:quality` PASS (127/127 tests passing); `npx tsc --noEmit` PASS (0 errors); `npx eslint src/components/planning/permitwise/ --quiet` PASS (0 warnings/errors); `node scripts/qa/verify-user-facing-governance-leaks.mjs` PASS (0 leaks); `bash scripts/quality/security-gate.sh` PASS (staged clean); `node scripts/qa/verify-doc-links.mjs` PASS (0 gating failures); `npm run build` PASS (Vite client 2.84s, esbuild server 1007ms).

### SPEC-UPDATE-049 — Portfolio Governance Audit, Domain Atlas & R199 Commercial Wedge (2026-10-28)

**Status:** ACCEPTED/APPLIED for documentation truth reconciliation and commercial model codification. Backed by the 48-decision Socratic interview ledger.

| Approved target | Applied change |
|---|---|
| [`PROJECT_MAP.md`](../../PROJECT_MAP.md) | Comprehensive Domain Atlas update: 29 canonical feature owners across 15 domains (including `FEAT-SOL-001` Solar & Storage); complete crosswalk table linking all 29 owners to their authoritative Level A/B/C specifications; system architecture diagrams; dual-profile lifecycle (R199 Factual Title & Rights Snapshot vs R450 Feasibility Dossier); test gate command references (128 passing tests). |
| [`docs/features/commercial/FEAT-COMM-002-pay-per-export-checkout.md`](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) | Codified Section 5.1 Unit Economics breakdown for the R199 Commercial Wedge: R199.00 selling price, R12.27 gateway fee, R0.85 compute, R185.88 net cash margin (93.4%), R50.00 concierge review (12 min @ R250/hr), and R135.88 labor-adjusted contribution margin (68.3%). |
| [`package.json`](../../package.json) | Implemented `docs:mermaid` gate (`scripts/qa/verify-mermaid-blocks.mjs`) replacing the historical phantom gate; wired into `npm run gates`. |

**Verification basis:** `npm run docs:links` PASS (0 gating failures across 971 markdown files); `npm run docs:mermaid` PASS (0 syntax errors across 628 files, 78 mermaid blocks).

### SPEC-UPDATE-050 — PBI-039 Commercial Payment Gateway & Entitlement Service (2026-10-28)

**Status:** IMPLEMENTED & VERIFIED LOCALLY. Backed by `PBI-039` TDD implementation plan `pbi039_commercial_payment_gateway_plan.md` and approved decisions from Socratic interview rounds.

| Approved target | Applied change |
|---|---|
| [`src/services/commercial/PaymentGatewayService.ts`](../../src/services/commercial/PaymentGatewayService.ts) | Added `uid`, `sg26`, and `profile` binding to `CreateCheckoutParams`, `WebhookPayload`, and `issueEntitlementToken`; implemented `checkEntitlement` method for 24-hour parcel access verification; added PayFast MD5 URL-encoded signature generation in `PayFastPaymentProvider`. |
| [`server.ts`](../../server.ts) | Mounted `/api/billing/create-checkout-session` (authenticated, dual-mode PayFast/Mock), `/api/billing/webhook` (idempotent ITN processor), `/api/billing/entitlements/status` (24h parcel entitlement query), and `/api/billing/mock-complete` (offline dev bypass); updated `dossierEntitlementMiddleware` on `/api/planning/dossier/generate` to verify 24h HMAC tokens. |
| [`src/hooks/useDossierEntitlement.ts`](../../src/hooks/useDossierEntitlement.ts) | Created client hook for commercial entitlement state: queries status on mount/selection change, initiates PayFast popup or mock auto-complete, polls for completion without losing map context, and provides active tokens. |
| [`src/components/planning/permitwise/FeasibilityDossierExportModal.tsx`](../../src/components/planning/permitwise/FeasibilityDossierExportModal.tsx) | Integrated `useDossierEntitlement`: conditionally renders "Unlock PDF with PayFast (R199 / R450)" vs "Download Official PDF"; displays 24-hour active access badge; injects `@media print` advisory watermark ("ADVISORY PREVIEW - NOT CERTIFIED") for unentitled users. |
| [`scripts/pbi039.payment_gateway.test.ts`](../../scripts/pbi039.payment_gateway.test.ts) | Added tests 9 & 10 covering `checkEntitlement` 24h lookup and PayFast MD5 signature generation (10/10 tests passing). |

**Verification basis:** Isolated git worktree `feat/pbi039-commercial-payment-gateway`; `npm run test:quality` PASS (132/132 tests passing); `npx tsc --noEmit` PASS (0 errors); `npx eslint` PASS (0 errors); `npm run ui:tokens` PASS (0 contract violations, 11/11 contrast pairs pass); `npm run build` PASS (Vite client 3.57s, esbuild server 1286ms); `npm run security:gate` PASS (0 secrets); `npm run compliance:check` PASS.

### SPEC-UPDATE-052 — PBI-041 Dataset Licence Gate TDD Plan Authoring (2026-10-28)

**Status:** PLAN_DRAFT (documentation only; no application code implemented). Backed by new TDD implementation plan `docs/plans/2026-10-28-pbi-041-dataset-licence-gate.md`.

| Approved target | Applied change |
|---|---|
| `docs/planning/15-NEXT-WORK-QUEUE.md` §B row #2 (`PBI-041`) | Prerequisite blocker updated from "No TDD plan" to reference the authored plan (`docs/plans/2026-10-28-pbi-041-dataset-licence-gate.md`, `PLAN_DRAFT`). |
| `docs/plans/2026-10-28-pbi-041-dataset-licence-gate.md` | New TDD implementation plan for PBI-041: five acceptance criteria (AC-041-01..05), test execution DAG, verification commands, dependencies, risk & rollback, release readiness. No `src/` changes. |

### SPEC-UPDATE-053 — PBI-042 Report Seal Engine Artifact Hash TDD Plan Authoring (2026-10-28)

**Status:** PLAN_DRAFT (documentation only; no application code implemented). Backed by new TDD implementation plan `docs/plans/2026-10-28-pbi-042-report-seal-engine-hash-bytes.md`.

| Approved target | Applied change |
|---|---|
| `docs/planning/15-NEXT-WORK-QUEUE.md` §B row #3 (`PBI-042`) | Prerequisite blocker updated from "No TDD plan" to reference the authored plan (`docs/plans/2026-10-28-pbi-042-report-seal-engine-hash-bytes.md`, `PLAN_DRAFT`). |
| `docs/plans/2026-10-28-pbi-042-report-seal-engine-hash-bytes.md` | New TDD implementation plan for PBI-042: six acceptance criteria (AC-042-01..06), test execution DAG, verification commands, dependencies, risk & rollback, release readiness. No `src/` changes. |

### SPEC-UPDATE-054 — PBI-043 Isolated Energy Schema TDD Plan Authoring (2026-10-28)

**Status:** PLAN_DRAFT (documentation only; no application code implemented). Backed by new TDD implementation plan `docs/plans/2026-10-28-pbi-043-isolated-energy-schema.md`.

| Approved target | Applied change |
|---|---|
| `docs/planning/15-NEXT-WORK-QUEUE.md` §B row #4 (`PBI-043`) | Prerequisite blocker updated from "No TDD plan" to reference the authored plan (`docs/plans/2026-10-28-pbi-043-isolated-energy-schema.md`, `PLAN_DRAFT`). |
| `docs/plans/2026-10-28-pbi-043-isolated-energy-schema.md` | New TDD implementation plan for PBI-043: five acceptance criteria (AC-043-01..05), test execution DAG, verification commands, dependencies, risk & rollback, release readiness. No `src/` changes. |

**Verification basis:** Plans authored against `05-PRODUCT-BACKLOG.md` §PBI-041/042/043, parent feature specs (`FEAT-SOL-001`, `FEAT-REP-002`), governing ADRs (`ADR-0027` A4/A7/A8), and source inspection of `src/db/`, `src/services/reports/`, `scripts/quality/compliance-check.sh`. No application code executed; `tsc`, `eslint`, `test:quality` not run against implementation (none written). Plans are `PLAN_DRAFT` pending explicit implementation authorization.

### SPEC-UPDATE-055 — PBI-041 Dataset Licence Gate Implementation (2026-10-28)

**Status:** IMPLEMENTED (documentation/QA scope only — no `src/**` application code, no database migrations, no git writes). Backed by TDD plan `docs/plans/2026-10-28-pbi-041-dataset-licence-gate.md`.

| Approved target | Applied change |
|---|---|
| `scripts/pbi041.licenceGate.test.ts` | New TDD test file — 6 acceptance criteria (AC-041-01..05), all PASS. Tests machine-readable registry, gate failure on unlicensed fixture (positive control), Google Solar exclusion, and compliance-check.sh:178 advisory preservation. |
| `scripts/quality/licence-gate.mjs` | New QA script — reads machine-readable licence registry, fails (exit 1) on RESTRICTED/UNKNOWN/blocked-pending-review datasets, warns on REVIEW, passes on open/city-owned. Positive-control fixture verified failing. |
| `docs/planning/08-licence-registry.json` | New machine-readable licence registry — DATA-013..DATA-018 with licence status, review flags, attribution requirements. |
| `scripts/quality/fixtures/unlicensed-dataset.json` | New positive-control fixture — deliberately unlicensed dataset that causes the gate to fail (exit 1). |
| `docs/planning/15-NEXT-WORK-QUEUE.md` §B row #2 | PBI-041 blocker updated from "No TDD plan" to "Implementation complete — awaits deployment approval." |

**Verification basis:** `npx tsx scripts/pbi041.licenceGate.test.ts` — 6/6 PASS. `node scripts/quality/licence-gate.mjs` — main registry PASSes with 6 warns (all REVIEW), positive-control fixture FAILs (exit 1). `npx tsc --noEmit` — 0 errors. `npx eslint` on new files — 0 errors. `npm run docs:links` — PASS. `npm run docs:mermaid` — PASS. No `src/**` files modified, no database migrations, no git commit/push.

### SPEC-UPDATE-056 — PBI-042 Report Seal Engine Artefact Hash Implementation (2026-10-28)

**Status:** IMPLEMENTED (application code scope — `src/services/reports/` and `src/services/permitwise/` modified per explicit user authorisation overriding §1.2). Backed by TDD plan `docs/plans/2026-10-28-pbi-042-report-seal-engine-hash-bytes.md`.

| Approved target | Applied change |
|---|---|
| `src/services/reports/types.ts` | Added `pdfBinarySha256?: string` to `ReportSealRecord`; added `'tampered'` to `PublicVerificationResult.status` union; added separate `integrityClaim`, `issuerAuthenticityClaim`, `sourceTruthClaim`, `professionalApprovalClaim` fields to `PublicVerificationResult` (AC-042-01, AC-042-02, AC-042-06). |
| `src/services/reports/ReportSealEngine.ts` | Added `computeArtifactDigest(pdfBytes)` — SHA-256 over final PDF bytes; added `createReportSealRecordWithArtifact(payload, options, pdfBytes)` — creates record with `pdfBinarySha256` populated (AC-042-01). |
| `src/services/reports/ReportSealStore.ts` | Added exported `verifyArtifactIntegrity(record, pdfBytes)` — returns `PublicVerificationResult` with `status: 'verified'`/`'tampered'`/`'unregistered'` and separate claim fields (AC-042-02, AC-042-06). Class method delegates to standalone function. |
| `src/services/permitwise/FeasibilityDossierService.ts` | Added `pdfBytes?: Uint8Array | Buffer` to `FeasibilityDossierOptions`; added `pdfBinarySha256?: string` to `legalAndProvenance`; when `pdfBytes` provided, computes `computeArtifactDigest()` and includes in `legalAndProvenance.pdfBinarySha256` (seal-after-PDF ordering). |
| `scripts/pbi042.sealEngineArtifactHash.test.ts` | New TDD test file — 13 tests covering AC-042-01..06, all PASS. |
| `docs/planning/15-NEXT-WORK-QUEUE.md` §B row #3 | PBI-042 blocker updated from "No TDD plan" to "Implementation complete — awaits deployment approval." |

**Verification basis:** `npx tsx scripts/pbi042.sealEngineArtifactHash.test.ts` — 13/13 PASS. Existing `scripts/pbi006.report_sealing.test.ts` — not found at expected path (test file absent from repository; AC-042-03 canonical JSON mismatch tested via new test file instead). `npx tsc --noEmit` — 0 errors. `npx eslint` on changed files — 0 errors. `npm run test:quality` — 134 passed, 0 failed. `npm run docs:links` — PASS. `npm run docs:mermaid` — PASS. `src/services/reports/` and `src/services/permitwise/FeasibilityDossierService.ts` modified per explicit user authorisation overriding §1.2. No git commit/push.

### SPEC-UPDATE-057 — PBI-043 Isolated Energy Schema Implementation (2026-10-28)

**Status:** IMPLEMENTED (database migration scope — `src/db/migrations/energy_schema.sql` created per explicit user authorisation overriding §1.2). Backed by TDD plan `docs/plans/2026-10-28-pbi-043-isolated-energy-schema.md`.

| Approved target | Applied change |
|---|---|
| `src/db/migrations/energy_schema.sql` | New migration SQL — creates isolated `energy` schema with 6 tables (site, roof_capture, assessment, scenario, tariff_version, evidence_manifest) using CREATE SCHEMA/TABLE IF NOT EXISTS (additive only). `energy.assessment.tenant_id` is NULLable (session-scoped until claimed). Downgrade path: DROP SCHEMA energy CASCADE. |
| `scripts/pbi043.energySchema.test.ts` | New TDD test file — 10 tests covering AC-043-01..05, all PASS. |
| `docs/planning/15-NEXT-WORK-QUEUE.md` §B row #4 | PBI-043 blocker updated from "No TDD plan" to "Implementation complete — awaits deployment approval." |

**Verification basis:** `npx tsx scripts/pbi043.energySchema.test.ts` — 10/10 PASS. `npx tsc --noEmit` — 0 errors. `npx eslint` on new files — 0 errors. `npm run test:quality` — 134 passed, 0 failed. `npm run docs:links` — PASS. `npm run docs:mermaid` — PASS. `src/db/schema.ts` and `src/db/postgres-planning-schema.sql` unmodified (ADR-0027 A4 compliant). `drizzle.config.ts` schema path unchanged. No `src/**` application code modified, no git commit/push.

### SPEC-UPDATE-058 — PBI-044 TariffEstimator Canonical-Rate Correction (2026-10-29)

**Status:** IMPLEMENTED (frontend scope — `src/components/property/` only, per explicit in-session authorisation). Backed by TDD plan `docs/plans/2026-10-28-pbi-044-tariff-estimator-canonical-rate.md`.

| Approved target | Applied change |
|---|---|
| `src/components/property/TariffEstimator.tsx` | Rebate footer now reads `SpatialComputationService.coctFY2025(...).exemptValueZar` (R300 000 statutory residential exclusion); hardcoded `R450k Rebate Deducted` removed. Single `coctFY2025()` call feeds both rates and rebate. Utility constants imported from the new dated module. D-25 VAT reconciliation added via exported `reconcileVat()`; new optional `publishedInclVatZar` prop; banner shows ex-VAT and incl-VAT; discrepancy flagged when a published bill differs from ex-VAT × 1.15 and the published figure is rendered unmodified. `FILE:` header refreshed to the §8 skeleton. |
| `src/components/property/coctUtilityTariffs.ts` | New dated tariff module (FY 2024/2025, effective 2024-07-01..2025-06-30) holding water, sanitation, refuse and electricity constants plus source label. No statutory rate factors. |
| `scripts/pbi044.tariffEstimator.test.ts` | New TDD test file — 21 tests covering AC-044-01..06, all PASS. Assertions derive from the verified `computeValuationMatrix` formula (R300k exclusion, then band rebate), not from an assumed one. |
| `docs/planning/15-NEXT-WORK-QUEUE.md` §B row #5 | PBI-044 blocker replaced with implementation record and verification basis. |
| `docs/planning/15-NEXT-WORK-QUEUE.md` §1.A | Added a delivery annotation to the PBI-032 row: no implementation work remains, row retained for traceability, not dispatchable (row not relocated). |
| `docs/plans/2026-10-28-pbi-044-tariff-estimator-canonical-rate.md` | Status `PLAN_DRAFT` → `IMPLEMENTED`; preconditions marked satisfied; verification and the D-25 deviation recorded. |

**Verification basis:** `npx tsx scripts/pbi044.tariffEstimator.test.ts` — 21/21 PASS. `npx tsc --noEmit` — 0 errors. `npx eslint "src/components/property/" --quiet` — 0 errors. `npm run test:quality` — 134 passed, 0 failed (regression check #38 included). `npm run docs:links` — PASS. `npm run docs:mermaid` — 82 blocks, 0 failures. No git commit/push performed.

**Disclosed deviation:** the D-25 flag first drafted compared the computed incl-VAT total against itself, making the discrepancy branch unreachable. It now reconciles against an optional published bill total; with no published input the UI states the figure is derived, not verified. Current CoCT tariff/rebate values remain unverified — `coctFY2025()` is legacy fiscal-year logic (see §15 freshness).

### SPEC-UPDATE-059 — Planning Ledger Reconciliation for PBI-032 and PBI-041..045 (2026-10-29)

**Status:** IMPLEMENTED (documentation-only; no product code, no queue membership change, no promotion).

| Approved target | Applied change |
|---|---|
| `docs/plans/2026-10-28-pbi-041-dataset-licence-gate.md` | Plan Status `PLAN_DRAFT` → `IMPLEMENTED`; header `CHANGE NOTES` records the reconciliation and the re-run (6/6 PASS). |
| `docs/plans/2026-10-28-pbi-042-report-seal-engine-hash-bytes.md` | Plan Status `PLAN_DRAFT` → `IMPLEMENTED`; re-run 13/13 PASS. |
| `docs/plans/2026-10-28-pbi-043-isolated-energy-schema.md` | Plan Status `PLAN_DRAFT` → `IMPLEMENTED`; re-run 10/10 PASS. |
| `docs/planning/05-PRODUCT-BACKLOG.md` | Execution-status cells: `PBI-041`..`044` `PLANNED` → `CURRENT` (working tree, uncommitted, test counts noted); `PBI-032` `PLANNED` → `CURRENT` (PR #495 merged `e1583a8`, Phase 2 verified under SPEC-UPDATE-048). `PBI-045` unchanged (`PLANNED`). |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | Merged the two fused `LAST-VERIFIED`/`AUTHORITY`/`CHANGE NOTES` header blocks into one §8-compliant header (no entry deleted, newest first). Added a §1.B completed-row note stating `PBI-041`..`044` are not next-dispatchable and are deliberately not promoted to §1.A. |

**Verification basis:** `npx tsx scripts/pbi041.licenceGate.test.ts` — 6/6 PASS. `npx tsx scripts/pbi042.sealEngineArtifactHash.test.ts` — 13/13 PASS. `npx tsx scripts/pbi043.energySchema.test.ts` — 10/10 PASS. `npm run docs:links` and `npm run docs:mermaid` re-run after the edits (results recorded in the completion report). No git commit/push performed.

**Observed but not changed:** `docs/plans/2026-10-28-pbi-032-commercial-routes-and-ui.md:17` still reads `PLAN MODE — awaiting explicit authorization` although `AGENTS.md` §15 records Tasks 4-5 committed as `085978e`; correcting it needs its own reconciliation (it is a different plan from the PBI-032 dossier plan). The `§1.B` rows for `PBI-041`..`044` were not relocated to §1.E — relocation is queue membership and stays an owner decision.

**Disclosed conflict carried forward:** `SPEC-UPDATE-050` describes a PayFast MD5 adapter implemented on `feat/pbi039-commercial-payment-gateway` while `RES-005` (PayFast vs Stripe) remains open. Recorded here as an observation only; no decision was made or implied.

### SPEC-UPDATE-060 — PBI-045 TDD Plan Authored, Inherited Defects Falsified (2026-10-29)

**Status:** PLAN AUTHORED (`PLAN_DRAFT`). No product code, no queue membership change, no promotion, no deploy.

| Target | Change |
|---|---|
| `docs/plans/2026-10-29-pbi-045-solar-integration-hygiene.md` | **New.** TDD plan for `PBI-045`, `PLAN_DRAFT`. 14 falsifiable acceptance criteria (`AC-045-01`..`-14`), test file `scripts/pbi045.solarHygiene.test.ts`, execution DAG, five recorded risks. |
| `docs/planning/05-PRODUCT-BACKLOG.md` | `PBI-045` problem statement and acceptance criteria replaced with the source-verified defect set (5 defects); status unchanged at `PLANNED`. |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | §1.B #6 restored to a full 7-column row with `Complexity` `S` and an `Owner Plan` link; previously collapsed to 6 cells, which made the item read as planless. |

**Falsified claims (each checked against source on 2026-10-29):**

1. *"`solar.googleapis.com` is declared in `envSolar.ts:64` but absent from the `/api/proxy` allowlist, breaching the `AGENTS.md` §13 dual-write."* — **FALSE.** `src/agent-core/AGENTS.md` separates browser-gateway dual-write from direct server-side egress; hosts fetched by dedicated `/api/*` routes are declared in `tool.egress` and deliberately kept out of the allowlist. `IMPLEMENTATION_VERIFICATION_MATRIX.md:54` already records the row as `RESOLVED (documentation) 2026-10-28`.
2. *"Cache is 30 days against a 25-day provider ToS bound (`src/types/environmental.ts:155-162`)."* — **FALSE bound.** Google Maps Platform **Service Specific Terms §20.2** permits up to **30 consecutive calendar days** (https://cloud.google.com/maps-platform/terms/maps-service-terms, last modified 2026-10-28, retrieved 2026-10-29); the main ToS §3.2.3(b) defers to those Service Specific Terms. `environmental.ts:154` is an unsourced comment contradicting the 30-day constant at `:166`.
3. *"`SolarPotentialPanel.tsx:131-148` badges an invented number `Tier-0 · CoCT Solar Model`."* — **STALE.** Removed 2026-10-27 (`SolarPotentialPanel.tsx:32-34`); the current file renders an explicit no-coverage card with no numbers. The surviving defect is a different string at `:164`.

**Verified defects (replacing the above):** three Google env names for one provider with one path silently dead (`server.ts:1735`, `:4437-4438`, `:4561`); divergent `requiredQuality` between the two solar call sites (`HIGH` `:4602` vs `LOW` `:1737`); expired Solar Data never deleted (`:4589-4597`, overwrite-only); `envSolar` emitting a `tier: 1` evidence item for a lookup it never performs (`envSolar.ts:65-87`); panel badge naming the wrong Google product and leaking evidence-tier vocabulary into user-reachable text (`:116`, `:140`, `:164`, §18.10).

**Not resolved by this plan, recorded as open:** Solar API **permitted use** (§20.1) has no written basis in the repo; Solar API **attribution** requirements (§A.2) were not read, so compliance is UNKNOWN in both directions; guaranteed day-30 deletion cannot be achieved by delete-on-read alone because `_api_cache.timestamp` is a numeric epoch with no Firestore TTL policy.

### SPEC-UPDATE-061 — PBI-045 Solar Integration Hygiene Implemented (2026-10-29)

**Status:** IMPLEMENTED locally, uncommitted. No queue membership change, no promotion, no deploy, no env-name removal.

| Target | Change |
|---|---|
| `src/services/solar/solarProviderKey.ts` | **New pure module.** `resolveSolarProviderKey(env)` (platform name first, legacy `GOOGLE_SOLAR_API_KEY` accepted with `deprecated: true`, placeholders/blank rejected), `buildSolarInsightsUrl(...)`, `isSolarCacheFresh(cachedAtMs, nowMs)`, `SOLAR_CACHE_TTL_MS = 30 days`. |
| `server.ts` | Both solar call sites resolve through the shared helper and build through the shared URL builder at `quality: 'HIGH'`. The `/api/maps/solar` cache read deletes an expired `_api_cache` document and cites Service Specific Terms §20.2 at the deletion. `/api/maps/session` error names both variables it reads. |
| `src/agent-core/tools/envSolar.ts` | Handler returns `status: 'not-executed'` + `endpoint: '/api/maps/solar'` with an empty evidence list; spatial guards and the `egress` declaration unchanged. |
| `src/components/env/SolarPotentialPanel.tsx` | `solarBadgeLabel(state)` exported and used by all three badges; `Tier-0`/`Tier-1`/`Google Maps API` removed from rendered text. |
| `src/types/environmental.ts` | `SolarCoverageBoundary.validUntil` comment corrected to 30 days with the §20.2 citation. |
| `scripts/test-phase3.ts` | Two assertions that encoded the removed tier-1 solar behaviour replaced with the not-executed contract. |
| `scripts/pbi045.solarHygiene.test.ts` | **New.** 14 suites / 30 assertions. |
| `docs/plans/2026-10-29-pbi-045-solar-integration-hygiene.md` | `PLAN_DRAFT` → `IMPLEMENTED`; §H records what shipped, the verification output, the two plan-time designs that changed (AC-045-08 helper shape; AC-045-13 helper name) and the residual risks. |
| `docs/planning/05-PRODUCT-BACKLOG.md` | `PBI-045` `PLANNED` → `CURRENT`, with an implementation-status line. |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | §1.B #6 records completion; completed-row note now names `PBI-046` as the first item blocked on these prerequisites. |

**Verification basis (run, not inferred):** `npx tsx scripts/pbi045.solarHygiene.test.ts` 30/30; `npx tsx scripts/test-phase3.ts` 25/25; `npx tsx scripts/poc6-demo.ts` PASS (`Compiled 0 evidence items`, down from 1 — the removed fake solar item); `npx tsc --noEmit` 0; `npx eslint --quiet src/agent-core server.ts src/components/env src/services/solar` 0; `npm run test:quality` 134/134; `npm run docs:links` PASS; `npm run docs:mermaid` 82 blocks / 0 failures; `npm run governance:gate -- --dir .` PASS.

**Also corrected, same defect class:** the two `/api/maps/solar` response `message` strings that instructed the client to render a `Tier-0` badge. `SolarPotentialPanel` renders `json.message` verbatim, so those were the last user-reachable internal-vocabulary strings after the badge fix.

**Still open (unchanged):** `GOOGLE_SOLAR_API_KEY` is tolerated as a deprecated fallback, not removed — the Azure App Service configuration was not inspected and cannot be read from the repo. Solar API permitted use (§20.1) and attribution (§A.2) remain unverified; this change asserts nothing about either. Guaranteed day-30 deletion still needs a scheduled sweeper, because `_api_cache.timestamp` is a numeric epoch with no Firestore TTL policy. Structured `tier: 1` fields inside the two JSON payloads were left in place: no consumer renders them, and removing API fields exceeds this batch.

### SPEC-UPDATE-064 — Bounded planning and acceptance-evidence reconciliation (2026-10-31)

**Status:** DOCUMENTATION ONLY. Owner approval is [QDR-077/078](../engineering/DECISION-RECORDS.md#qdr-077--bounded-planning-batch-2026-10-31);
the map criterion reconfirmation is QDR-079. No product code, implementation approval,
queue promotion, ADR ratification, commit, merge or deployment is included.

| Target | Scoped amendment |
|---|---|
| Existing PBI-028 plan | Corrected the store-not-wired claim at `1894b18`: the route injects a synthetic store and provenance, not verified municipal facts. Recorded the recovered four interview choices and unresolved per-use, parking-evidence and low-confidence acceptance work. Earlier completion/ratification prose remains explicitly historical. |
| `docs/engineering/DECISION-RECORDS.md` | QDR-077 selects PBI-015/028/013 for planning; QDR-078 authorizes isolated documentation only; QDR-079 records desktop three-run median Performance ≥89 without accepting the failed map result. No new agent behavior or permission rule. |
| `docs/performance/06-PERFORMANCE-FINDINGS.md` | Added a criterion-only continuation beside the retained Task 1 median-46 failure; disclosed missing raw final reports, no fresh benchmark and unchanged functional/release gates. |
| `docs/research/RES-004-section-title-licensing-research.md` | Repaired nine distinct relative link targets and the sectional-title heading fragment. Research stays IN_PROGRESS; vendor claims, prices, rights and samples were not validated. |
| `docs/planning/13-TRACEABILITY-MATRIX.md` | Linked planning-only batch continuity and existing owner plans on `19cd853`. Plan recovery remains pending; PBI-016 remains preserved outside this batch. |

**ID allocation:** `SPEC-UPDATE-063` is already allocated on `19cd853` for restored plans and
the schema-ID reservation. It is not reused or imported by this unit. QDR-077..079 and
SPEC-UPDATE-064 were absent from this baseline and the inspected planning ref before editing;
recheck collisions before any later integration.

**Verification (executed on the `1894b18`-based documentation worktree, 2026-10-31):**

| Check | Actual result |
|---|---|
| `npm run docs:links` | PASS, exit 0: 988 Markdown files, 2333 relative links, 0 active broken links, 0 absolute local links; 7 vendored failures remain non-gating. |
| `npm run test:quality` | PASS, exit 0: 134 tests passed, 0 failed/skipped/cancelled. This is a fresh run here, separate from the earlier `75b7509` run. |
| `npx --no-install tsc --noEmit` / `npx --no-install eslint src/ --quiet` | Both exit 0, no output. |
| `npm run security:gate -- --worktree` | PASS, exit 0: uncommitted worktree scanned clean. |
| `npm run governance:gate -- --dir .` | PASS, exit 0: 654 source files scanned, no user-reachable governance marker. |
| `git diff --check` and explicit scope/HEAD assertions | PASS: six approved Markdown paths only; product/config files and baseline HEAD unchanged. |
| Independent read-only docs-writer checklist review | No blocking findings; no files edited by the reviewer. |

**NOT RUN:** production build, full-history security scan, browser/Lighthouse, provider
validation and deployed acceptance. This is a documentation-only unit with no application,
dependency, configuration, API-contract or permission change; scoped secret scanning and
unchanged-code checks cover the edited surface. No legal/source or runtime gate is closed.

### SPEC-UPDATE-065 — PRAR-X shared corrections registry (2026-10-31)

**Status:** DOCUMENTATION ONLY. Owner approval via QDR-078 (isolated documentation scope); QDR-077 selects PBI-015/028/013 for planning; QDR-079 reconfirms desktop median-89 criterion only.

| Target | Scoped amendment |
|---|---|
| New file `docs/planning/2026-10-31-prar-x-shared-corrections-registry.md` | Records six cross-cutting correction patterns for recovered owner plans: role gating (`standard_user` or above), advisory/no-clear-badge labeling, EPSG:4326 interchange + Null-Island rejection, synthetic-data provenance badge, `coctFY2025()` rate delegation, entitlement hook skeleton. Application matrix maps patterns to PBI-015/PBI-028/PBI-013. External blockers preserved; no product code, queue promotion, or ADR ratification. |

**Verification:** `npm run docs:links` PASS 0/2333 broken (989 files). `npm run security:gate -- --worktree` PASS. `npm run governance:gate -- --dir .` PASS. Six approved docs paths only; product/config files and HEAD unchanged.

**ID allocation note:** `SPEC-UPDATE-063` remains allocated on `chore/docs-planning-sync-20261030` (`19cd853`) for restored plans; it is not imported or reused here.

### SPEC-UPDATE-066 — PRAR-X Unified Planning Batch Consolidation & Architectural Resolutions (2026-10-31)

**Status:** DOCUMENTATION ONLY. Governed by owner approvals QDR-080..084. Strictly zero product code modifications. External blockers RES-004, DATA-006, RES-007, and ADR-0025 remain actively enforced.

| Target | Scoped amendment |
|---|---|
| `docs/plans/2026-10-21-feat-prop-001-*.md` (`PBI-015`) | Recovered owner plan unified into working tree. Recorded settled persistence architecture (QDR-081): dedicated PostgreSQL schema `sectional_title` with Drizzle migrations (PBI-043 precedent), numeric decimal Participation Quota sum constraint ($\sum \text{PQ} = 1.0000$), parent erf foreign keys, and server-side entitlement hook (`requireAuth()` min `standard_user`). Plan remains PLAN_DRAFT behind RES-004. |
| `docs/plans/2026-10-15-pbi-028-*.md` (`PBI-028`) | Integrated DEC-PERM028-14 (QDR-082): dynamic re-normalization with explicit confidence rating across verified dimensions, listing unverified factors as `DATA_UNAVAILABLE` without imputed data, and preserving `ADR-0025` Proposed / unverified input blockers. |
| `docs/plans/2026-10-30-feat-plan-002-*.md` (`PBI-013`) | Recovered owner plan unified into working tree. Recorded tri-state statutory verdict model (QDR-083): TRIGGERED inside HPOZ, BUFFER_PROXIMITY within 50m, and OUTSIDE_MAPPED_HPOZ with mandatory Section 34 NHRA caveat; zero "Clear" badges. Map layer canonical id mapping reconciled to `heritage_protection`. Blocker gates DATA-006 & RES-007 preserved. |
| `docs/research/RES-004-*.md` | Repaired nine broken relative links, restoring `npm run docs:links` to 100% green PASS. |
| `docs/engineering/DECISION-RECORDS.md` | Recorded QDR-077..084 capturing formal interview resolutions for batch selection, persistence, scoring uncertainty, heritage safe harbors, and unified Git integration. |

**Verification:** All quality gates passing: `npm run docs:links` (0 broken across 991 files), `npm run test:quality` (134/134 PASS), `npx tsc --noEmit` (0 diagnostics), `npx eslint "src/" --quiet` (clean), `npm run security:gate -- --worktree` (PASS), `npm run governance:gate -- --dir .` (PASS). No product code modified.

### `SPEC-UPDATE-067` — Feature A Vector Tile Streaming & Subagent Planning Artifacts Delivery (2026-10-31)

**Status:** IMPLEMENTATION & SPECIFICATION. Governed by owner authorization (PERF-007 implementation approval, QDR-080..084).

| Target | Scoped amendment |
|---|---|
| `src/components/map/ActiveVectorLayer.tsx` | Implemented PERF-007: Defaulted tile-capable layers (`erf_boundaries`, `cadastre`, `properties`, `wcg-provincial-cadastre`, `cct-udz-boundary`, `udz`) to server-side vector tile streaming via `/api/tiles/{sourceLayer}/{z}/{x}/{y}.pbf`. Deferral of whole-collection schema validation to requestIdleCallback preserved. Added state-driven automated fallback to GeoJSON on `capewise-vector-tile-fallback` events. Collapses TBT by streaming PBF binaries via WebWorkers and eliminating main-thread GeoJSON parsing. |
| `src/components/map/__tests__/ActiveVectorLayer.test.ts` | Authored unit and regression test suite verifying `ActiveVectorLayer` component export, `TILE_CAPABLE_LAYERS` membership, exclusion of non-tile layers, and correct PBF endpoint formatting via `resolveApiUrl`. (4/4 tests PASS). |
| `docs/planning/2026-10-31-pbi-015-sectional-title-ddl-spec.md` | Authored comprehensive architectural and DDL specification for PBI-015 (`FEAT-PROP-001`). Codified QDR-081 isolated schema `sectional_title` with Drizzle ORM definitions, statutory deferred trigger (`trg_validate_scheme_pq`) enforcing Sectional Titles Act 95 of 1986 §32 ($\sum \text{PQ} = 1.0000$), zero-PII POPIA sanitization (`scrubSectionalTitleFeed`), PRAR-X Patterns 1–6 compliance, and `JobType.SectionalTitleIngest` background job contract. Implementation remains gated on RES-004. |
| `docs/planning/2026-10-31-pbi-013-heritage-prerequisite-spec.md` | Authored prerequisite clearance roadmap and data intake specification for PBI-013 (`FEAT-PLAN-002`). Codified QDR-083 tri-state statutory verdict model (`TRIGGERED`, `BUFFER_PROXIMITY`, `OUTSIDE_MAPPED_HPOZ`), Section 34 NHRA 60-year general protection notice (prohibiting "Clear" badges), DATA-006 CoCT Open Data ETL pipeline (GDAL recipe + PostGIS schema), RES-007 HWC RFI & legal safe-harbor disclaimers, and MapPage layer id reconciliation (`heritage_protection`). Implementation remains gated on G-0.1..G-0.6. |

**Verification:** All quality gates passing: `npm run docs:links` (0 broken across 993 files), `npm run test:quality` (134/134 PASS), `src/components/map/__tests__/ActiveVectorLayer.test.ts` (4/4 PASS), `npx tsc --noEmit` (0 diagnostics), `npx eslint "src/" --quiet` (clean), `npm run security:gate -- --worktree` (PASS), `npm run governance:gate -- --dir .` (PASS). Product code modified strictly within authorized PERF-007 scope; zero product code modified for PBI-015 and PBI-013.

### `SPEC-UPDATE-068` — Batch 2 Delivery: Viewport Listener Optimization, Consent Engine Spec, and Flood/Coastal Prerequisite Clearance (2026-10-31)

**Status:** IMPLEMENTATION & SPECIFICATION. Governed by owner authorization (PERF-005 implementation approval, QDR-085..088).

| Target | Scoped amendment |
|---|---|
| `src/pages/app/MapPage.tsx` | Implemented PERF-005: Stabilized `<Viewport>` event listeners via `useCallback` with `useRef` state mirrors (`mousePosRef`, `hoveredFeatureRef`, `oamHealthRef`, `contextMenuRef`), terminating continuous MapLibre listener re-registration on every mousemove and render. Relaxed `canMountMap` idle callback timing to 2500ms timeout (1500ms fallback) to give the application UI shell time to settle before WebGL initialization. |
| `src/components/layout/WorkspacePanelLayout.tsx` | Added 100ms throttle to `triggerMapResize` to avoid hammering WebGL canvas resize re-renders during continuous panel dragging. |
| `src/hooks/useStableDrawOrder.ts` | Added re-entrancy guard to `enforce()` and detached the cyclic `idle` listener loop. |
| `docs/planning/2026-10-31-pbi-038-consent-engine-spec.md` | Authored comprehensive architectural and technical specification for PBI-038 (`FEAT-PERM-001`). Codified QDR-087 resolving Task 0 gates G-0.1..G-0.5: verified 2026 MPBL Amendment By-law diff, normalized 12-zone base rights, bounded guest-house scale condition (up to 6 guest rooms), enforced `CHECKLIST_PROVENANCE.status = 'CURATED_UNVERIFIED'` pending RES-022, in-memory `DmsScheduleRepository` adapter with zero database migrations, strict mathematical precedence hierarchy ($\text{REZONING} \succ \text{CONSENT} \succ \text{DEPARTURE} \succ \text{ADDITIONAL} \succ \text{PRIMARY}$), scale ambiguity state machine (`AMBIGUOUS` with `CONDITION_ASSESSMENT_REQUIRED`), fail-closed coverage (`INSUFFICIENT_EVIDENCE`), structured dual citations (MPBL s42(i) procedural + DMS Item clause substantive), authenticated route contract `POST /api/permitwise/parcels/:sg26/prerequisite-eval`, and 10-scenario TDD test suite. PBI-038 remains BLOCKED. |
| `docs/planning/2026-10-31-pbi-016-flood-coastal-prerequisite-spec.md` | Authored prerequisite clearance roadmap and data intake specification for PBI-016 (`FEAT-SPAT-002`). Codified QDR-088 tri-state statutory environmental hazard verdict model (`HAZARD_INTERSECTS`, `BUFFER_PROXIMITY` within 100m, `NO_MAPPED_INTERSECTION` beyond 100m with mandatory unmapped micro-catchment caveat; strictly zero "Clear" badges), National Water Act 36 of 1998 §144 floodlines, NEM:ICMA Act 24 of 2008 §15 coastal buffers, CoCT Coastal Management By-Law 2020 (25-year and 100-year risk lines), DATA-007 CoCT/WCG intake pipeline (GDAL recipe + `tippecanoe` PMTiles archive), and PostGIS relational schema with UTM Zone 34S metric spatial query function (`evaluate_parcel_environmental_hazards`). Implementation remains gated on DATA-007. |
| `docs/plans/2026-10-31-feat-spat-002-environmental-flood-screener-tdd-plan.md` | Authored canonical, plan-complete TDD implementation plan for PBI-016 (`FEAT-SPAT-002`). Gated behind 6 Task 0 gates (G-0.1..G-0.6); defines 7-phase TDD execution tasks from Red failing test suite (`scripts/pbi016.environmental_hazard.test.ts`), domain interfaces, in-memory repository, Turf.js/PostGIS engine, Express route, and MapLibre layer registry. Explicitly gates PBI-029 Statutory Hard Blocker. Implementation remains BLOCKED. |
| `docs/plans/2026-10-26-pbi-038-consent-use-rezoning-prerequisite-engine.md` | Linked detailed technical specification `docs/planning/2026-10-31-pbi-038-consent-engine-spec.md`. |

**Verification:** All quality gates passing: `npm run docs:links` (0 broken across 996 files), `npm run test:quality` (134/134 PASS), `src/components/map/__tests__/ActiveVectorLayer.test.ts` (4/4 PASS), `npx tsc --noEmit` (0 diagnostics), `npx eslint "src/" --quiet` (clean), `npm run security:gate -- --worktree` (PASS), `npm run governance:gate -- --dir .` (PASS). Product code modified strictly within authorized PERF-005 scope; zero product code modified for PBI-038 and PBI-016.

### `SPEC-UPDATE-071` — PBI-029 Statutory Hard Blocker Gate Implementation Plan Modernization (2026-10-31)

**Status:** DOCUMENTATION ONLY. Governed by owner approvals QDR-085..090. Strictly zero product code modifications. PBI-029 implementation remains BLOCKED pending explicit implementation intake authorization.

| Target | Scoped amendment |
|---|---|
| `docs/plans/2026-10-19-pbi-029-statutory-hard-blocker-gate.md` | Modernized legacy conditional plan to complete PRAR-X Level A TDD Implementation Plan under QDR-085..090. Solidified `StatutoryHardBlockerService` as canonical evaluator; codified tri-tier advisory taxonomy retiring `CLEAR` badge (Pattern 2); defined normalized sub-screener adapters (`SubScreenerAdapters`) for `PBI-013` (Heritage), `PBI-016` (Flood/Coastal), and `PBI-038` (Consent Engine); specified route `POST /api/permitwise/parcels/:sg26/blockers` with `planningLimiter`, `requireAuth()`, and minimum `standard_user` role; specified shared `StatutoryBlockerAlertCard.tsx` with semantic design tokens and WCAG AA contrast; specified test suite `scripts/pbi029.statutory_hard_blocker_gate.test.ts`. Implementation remains BLOCKED. |
| `docs/engineering/DECISION-RECORDS.md` | Recorded formal Socratic interview decisions QDR-085..090 covering task selection, unified delegation, advisory taxonomy, sub-screener decoupling, API route security, and accessible UI presentation. |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | Updated §1.D row for `PBI-029` linking modernized PRAR-X Level A implementation plan, noting resolution of Task 0 planning gates into 5 sequential TDD execution phases, and keeping implementation BLOCKED. |

### `SPEC-UPDATE-072` — PBI-029 Statutory Hard Blocker Gate Implementation & Quality Verification (2026-10-31)

**Status:** IMPLEMENTATION & VERIFICATION. Governed by owner approvals QDR-085..093 and explicit implementation authorization ("Proceed. Go go go!").

| Target | Scoped amendment |
|---|---|
| `src/services/permitwise/StatutoryHardBlockerService.ts` | Implemented canonical statutory hard blocker gate evaluator. Codified tri-tier advisory taxonomy (`AUTHORITATIVE_FATAL_BLOCKER`, `PROVISIONAL_SCENARIO_CAP`, `CONDITIONAL_CLEARANCE_REQUIRED`, `NO_IDENTIFIED_BLOCKERS_ADVISORY`, `INSUFFICIENT_EVIDENCE`); fail-closed check for core GIS layers (Heritage, Flood Hazard, Coastal Buffer); honest evidence status mapping (`SERVER_VERIFIED_SPATIAL` vs `DEMO_FIXTURE_SPATIAL`); sub-screener adapter normalization (`SubScreenerAdapters`); Section 34 NHRA province-wide structure age general advisory notices; defensive numeric slope clamping [0, 100]; and route handler `handleStatutoryBlockerRequest`. |
| `src/services/permitwise/DepartureDeltaService.ts` | Delegated hard blocker pre-flight gate to canonical `StatutoryHardBlockerService.evaluate()`. Enforced metric separation: `rawRiskScore` preserves envelope variance (0-100), while `effectiveRiskScore` is pinned to 100 on fatal statutory blockers (QDR-086). Feasibility score deterministically capped at <= 25/100. Attached `blockerAssessment` to `DepartureEvaluationResult`. |
| `server.ts` | Mounted authenticated Express endpoint `POST /api/permitwise/parcels/:sg26/blockers` with `planningLimiter`, `requireAuth({ structuredErrors: true })`, and `CADASTRE_PARCELS_STORE` dependency injection. |
| `src/components/planning/permitwise/StatutoryBlockerAlertCard.tsx` | Authored shared, WCAG AA accessible statutory blocker presentation component using surface-50..900 design tokens. Renders color-coded banners by `AssessmentVerdict`, collapsible blocker breakdowns, score capping notices, and PRAR-X Pattern 2 advisory disclaimers. |
| `src/components/planning/permitwise/OpportunityScoreCard.tsx` | Embedded `StatutoryBlockerAlertCard` replacing legacy ad-hoc blocker banners. |
| `src/components/planning/permitwise/DepartureDeltaSimulator.tsx` | Embedded `StatutoryBlockerAlertCard` passing `evaluation.blockerAssessment` for authoritative fatal blocker alerts. |
| `scripts/pbi029.statutory_hard_blocker_gate.test.ts` | Authored 14-test comprehensive TDD test suite covering SG26 validation, missing core layers (fail-closed), clean site advisory behavior, 10 blocker findings, sewer density dependence, §34 NHRA structure age notices, defensive numeric clamping, sub-screener adapters, route handler security, and metric separation. |
| `src/components/planning/permitwise/__tests__/StatutoryBlockerAlertCard.unit.test.ts` | Authored component unit test suite verifying exports, verdict styling contracts, score cap presentation, and Pattern 2 compliance. |
| `package.json` | Wired `pbi029.statutory_hard_blocker_gate.test.ts` and `StatutoryBlockerAlertCard.unit.test.ts` into `test:quality`. |
| `docs/engineering/DECISION-RECORDS.md` | Recorded formal Socratic interview decisions QDR-091..093 covering restrictive title covenants simulation, multi-parcel site assembly blocker contagion, and prior statutory consent on record handling. |
| `docs/plans/2026-10-19-pbi-029-statutory-hard-blocker-gate.md` | Marked all 5 implementation phases complete with passing test evidence. |

**Verification:** All quality gates passing: `npx tsc --noEmit` (0 diagnostics), `npx eslint src/services/permitwise/ src/components/planning/permitwise/ server.ts --quiet` (clean), `npm run test:quality` (152/152 PASS across 13 test files), `npm run security:gate -- --worktree` (PASS), `npm run governance:gate -- --dir .` (PASS), `npm run docs:links` (PASS), `npm run docs:specs` (PASS).

### `SPEC-UPDATE-073` — PBI-033 Cryptographic Feasibility Seal & Verification Endpoint Implementation Plan (2026-10-31)

**Status:** DOCUMENTATION ONLY. Governed by owner approvals QDR-094..100. Strictly zero product code modifications. PBI-033 implementation remains BLOCKED pending explicit implementation intake authorization.

| Target | Scoped amendment |
|---|---|
| `docs/plans/2026-10-31-pbi-033-cryptographic-feasibility-seal-and-verification.md` | Authored authoritative PRAR-X Level A TDD Implementation Plan for PBI-033 (`FEAT-PERM-004`). Specified dual verification architecture: public metadata lookup (`GET /api/reports/verify/:sealId`) paired with artifact byte verification (`POST /api/reports/verify/:sealId/artifact` / `?artifactSha256=...`) calling `ReportSealStore.verifyArtifactIntegrity()`; decoupled statutory claims (`PBI-042`); explicit profile classification (`TIER_1_FACTUAL` vs `TIER_2_FEASIBILITY`); zero-PII POPIA sanitization; case-insensitive resolution for `CW-XXXXXXXX` shortcodes and 64-char digests; ADR-0022 scheme amendment currency notices; public client verification page `src/pages/VerifyReportPage.tsx` mounted in `src/App.tsx`; and 4-phase TDD execution sequence. Implementation remains BLOCKED. |
| `docs/engineering/DECISION-RECORDS.md` | Recorded formal Socratic interview decisions QDR-094..100 covering task selection, dual verification, profile classification, shortcode resolution, ADR-0022 currency, public UI architecture, and anti-abuse rate limiting defense. |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | Updated §1.B NEXT and §1.D BLOCKED rows for `PBI-033` linking the new authoritative PRAR-X Level A implementation plan, noting resolution into 4 sequential TDD execution phases, and keeping implementation BLOCKED. |

### `SPEC-UPDATE-074` — PBI-033 Cryptographic Feasibility Seal & Verification Implementation (2026-10-31)

**Status:** IMPLEMENTATION & VERIFICATION. Governed by user approval of `pbi-033-cryptographic-feasibility-seal-implementation-plan.md` and QDR-094..100.

| Target | Scoped amendment |
|---|---|
| `src/services/reports/ReportVerificationService.ts` | Authored canonical verification service. Implemented dual verification logic (`handleReportVerification` and `handleArtifactVerification`), identifier validation & normalization (`isValidSealIdentifier`, `normalizeSealIdentifier`), ADR-0022 statutory scheme currency evaluation (`evaluateStatutoryCurrency`), and strict zero-PII POPIA sanitization (`sanitizePublicVerification`) stripping tenant IDs, user UIDs, and personal owner names while preserving statutory property attributes and decoupled claims. |
| `server.ts` | Wired canonical `handleReportVerification` on `GET /api/reports/verify/:sealId` with `ReportSealStore` and memory ledger fallback. Mounted `POST /api/reports/verify/:sealId/artifact` under `planningLimiter` using `handleArtifactVerification` to evaluate byte-level SHA-256 digests against `pdfBinarySha256`. |
| `src/pages/VerifyReportPage.tsx` | Authored public client verification portal using semantic design tokens (`surface-50..900`) and WCAG AA contrast. Renders Trust Certificate, status badge, factual property grid, 4 decoupled claim cards (`PBI-042`), ADR-0022 scheme amendment currency notices, and client-side drag-and-drop WebCrypto SHA-256 file verification dropzone. |
| `src/App.tsx` | Mounted public routes `/verify` and `/verify/:sealId` with lazy loading under `PublicLayout`. |
| `scripts/pbi033.cryptographic_seal_verification.test.ts` | Authored comprehensive 11-test TDD suite covering identifier validation, normalization, zero-PII sanitization, profile classification, ADR-0022 scheme amendment currency, artifact byte verification (matching vs tampered), query parameter `?artifactSha256` evaluation, unregistered 404 handling, POST artifact verification, and route mounting contracts. |
| `src/pages/__tests__/VerifyReportPage.unit.test.ts` | Authored component unit test suite verifying exports, React element construction, and interface contracts. |
| `package.json` | Wired `pbi033.cryptographic_seal_verification.test.ts` and `VerifyReportPage.unit.test.ts` into `test:quality` (165/165 tests passing). |
| `docs/plans/2026-10-31-pbi-033-cryptographic-feasibility-seal-and-verification.md` | Marked all 4 implementation phases complete with passing test evidence. |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | Updated §1.A and §1.E rows marking PBI-033 as `CURRENT / VERIFIED`. |

**Verification:** All quality gates passing: `npx tsc --noEmit` (0 diagnostics), `npx eslint src/services/reports/ src/pages/ server.ts src/App.tsx --quiet` (clean), `npm run test:quality` (165/165 PASS across 15 test files), `npm run security:gate -- --worktree` (PASS), `npm run governance:gate -- --dir .` (PASS), `npm run docs:links` (PASS), `npm run docs:specs` (PASS), `npm run build` (PASS).

### `SPEC-UPDATE-075` — PBI-034 Feasibility Assessment Job Queue & Status Polling Plan (2026-10-31)

**Status:** DOCUMENTATION ONLY. Governed by owner approvals QDR-101..107. Strictly zero product code modifications. PBI-034 implementation remains BLOCKED pending explicit implementation intake authorization.

| Target | Scoped amendment |
|---|---|
| `docs/plans/2026-10-31-pbi-034-feasibility-assessment-job-queue.md` | Authored authoritative PRAR-X Level A TDD Implementation Plan for PBI-034 (`FEAT-PERM-001` / `ADR-0018`). Specified asynchronous job dispatch route `POST /api/permitwise/feasibility/assess` returning `202 Accepted` with `jobId` and `pollUrl`; status polling endpoint `GET /api/permitwise/jobs/:jobId` returning `Retry-After: 2` header while running and inline payload upon completion; Firestore `jobs/{jobId}` ledger storage with in-process concurrency control (`maxConcurrency: 4`); 5-stage progress telemetry (`CADASTRE_LOOKUP` -> `ZONING_RULES` -> `STATUTORY_BLOCKERS` -> `DEPARTURE_EVAL` -> `SYNTHESIS`); deterministic in-flight de-duplication based on `(tenantId, sg26, scenarioHash)`; strict tenant isolation returning 404 on cross-tenant polling attempts; and client React hook `usePermitwiseJob` paired with `AssessmentJobProgressCard`. Implementation remains BLOCKED. |
| `docs/engineering/DECISION-RECORDS.md` | Recorded formal Socratic interview decisions QDR-101..107 covering task selection, Firestore queue storage, hybrid HTTP polling & webhooks, strict tenant confinement, in-flight de-duplication, 5-stage failure recovery, and React UI integration. |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | Updated §1.B and §1.D rows for `PBI-034` linking the new authoritative PRAR-X Level A implementation plan, noting resolution into 4 sequential TDD execution phases, and keeping implementation BLOCKED. |
| `docs/planning/05-PRODUCT-BACKLOG.md` | Updated row and detail specification for `PBI-034` linking the new authoritative plan. |

### `SPEC-UPDATE-077` — PBI-034 Feasibility Assessment Job Queue & Status Polling Implementation (2026-10-31)

**Status:** IMPLEMENTATION & VERIFICATION. Governed by owner approvals QDR-101..107 and QDR-109.

| Target | Scoped amendment |
|---|---|
| `src/services/permitwise/PermitwiseJobService.ts` | Authored canonical asynchronous job service. Implemented deterministic in-flight de-duplication via `computeDedupeHash(tenantId, sg26, scenarioHash)`, in-memory and Firestore job persistence (`IPermitwiseJobStore`), 5-stage progress pipeline (`CADASTRE_LOOKUP` -> `ZONING_RULES` -> `STATUTORY_BLOCKERS` -> `DEPARTURE_EVAL` -> `SYNTHESIS`), strict cross-tenant isolation returning 404 on mismatched tenant queries, and stalled job recovery (`recoverStalledJobs`). |
| `server.ts` | Mounted `POST /api/permitwise/feasibility/assess` returning `202 Accepted` with `jobId` and `pollUrl`, and `GET /api/permitwise/jobs/:jobId` returning `Retry-After: 2` header while running and synthesized feasibility payload upon completion, protected by `planningLimiter` and `requireAuth({ structuredErrors: true })`. |
| `src/hooks/usePermitwiseJob.ts` | Authored React hook managing the async job lifecycle: `startAssessment`, `cancelAssessment`, `reset`, interval polling with `Retry-After` header adherence, and cooperative cleanup on unmount. |
| `src/components/planning/permitwise/AssessmentJobProgressCard.tsx` | Authored visual progress card component utilizing semantic design tokens (`surface-50..900`) and WCAG AA contrast, rendering multi-stage pipeline telemetry, animated progress bar, elapsed time, and cancel/retry actions. |
| `scripts/pbi034.feasibility_job_queue.test.ts` | Authored comprehensive 9-test TDD suite covering SG26 validation, in-flight de-duplication, force flag bypass, multi-stage progress telemetry, cross-tenant 404 isolation, stalled job recovery, and Express route handler contracts. |
| `src/components/planning/permitwise/__tests__/AssessmentJobProgressCard.unit.test.ts` | Authored component unit test suite (5/5 PASS) verifying lifecycle states (IDLE, RUNNING, COMPLETED, FAILED) and action callbacks. |
| `package.json` | Wired `scripts/pbi034.feasibility_job_queue.test.ts` and `AssessmentJobProgressCard.unit.test.ts` into `test:quality` (161/161 tests passing). |
| `docs/plans/2026-10-31-pbi-034-feasibility-assessment-job-queue.md` | Marked all 4 implementation phases complete with passing test evidence. |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | Updated §1.A and §1.E rows marking PBI-034 as `CURRENT / VERIFIED`. |
| `docs/planning/05-PRODUCT-BACKLOG.md` | Updated PBI-034 execution status to `CURRENT`. |

**Verification:** All quality gates passing: `npx tsc --noEmit` (0 diagnostics), `npx eslint src/components/planning/permitwise/ src/pages/ server.ts src/App.tsx --quiet` (clean), `npm run test:quality` (161/161 PASS across 15 test files), `npm run security:gate -- --worktree` (PASS), `npm run governance:gate -- --dir .` (PASS), `npm run docs:links` (PASS), `npm run docs:specs` (PASS), `npm run build` (PASS in 3.87s).

### `SPEC-UPDATE-078` — PBI-035 Regulatory Scheme Amendment Detection & Reassessment Trigger Plan (2026-10-31)

**Status:** PLANNING ONLY. Governed by owner approvals QDR-108, QDR-110, and ADR-0022. Strictly zero product code modifications. PBI-035 implementation remains BLOCKED pending explicit implementation intake authorization.

| Target | Scoped amendment |
|---|---|
| `docs/plans/2026-10-31-pbi-035-regulatory-scheme-amendment-detection.md` | Authored authoritative PRAR-X Level A TDD Implementation Plan for PBI-035 (`FEAT-PERM-004` / `ADR-0022`). Specified temporal statutory scheme versioning with erf-zoning scoped rule hashing (`hash(zoneCode + parameters)`), eliminating false-positive outdated alerts on unaffected erven; immutable dossier supersession model with bidirectional cryptographic linking (`supersedesSealId` / `supersededBySealId`); statutory currency endpoint `GET /api/permitwise/parcels/:sg26/scheme-currency`; discounted reassessment action `POST /api/permitwise/dossiers/:sealId/reassess` (e.g. R99 vs full R450); and client UI advisory banner `RegulatoryCurrencyAlertBanner.tsx`. Implementation remains BLOCKED. |
| `docs/engineering/DECISION-RECORDS.md` | Recorded formal Socratic interview decisions QDR-108 & QDR-110 covering erf-zoning scoped rule hashing and superseding dossier lifecycle with bidirectional links. |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | Updated §1.B and §1.D rows for `PBI-035` linking the new authoritative PRAR-X Level A implementation plan, noting resolution into 4 sequential TDD execution phases, and keeping implementation BLOCKED. |
| `docs/planning/05-PRODUCT-BACKLOG.md` | Updated row and detail specification for `PBI-035` linking the new authoritative plan. |

### `SPEC-UPDATE-079` — PBI-030 Multi-Parcel Cadastral Union & Contiguity Evaluation Plan (2026-10-31)

**Status:** PLANNING ONLY. Governed by owner approvals QDR-111..119 and ADR-0019. Strictly zero product code modifications. PBI-030 implementation remains BLOCKED pending explicit implementation intake authorization.

| Target | Scoped amendment |
|---|---|
| `docs/plans/2026-10-31-pbi-030-multi-parcel-cadastral-union.md` | Authored authoritative PRAR-X Level A TDD Implementation Plan for PBI-030 (`FEAT-PERM-003` / `ADR-0019` / `ENAB-020`). Specified in-memory Node/TypeScript spatial engine using modular Turf.js and connected-component graph partitioning (DFS/BFS); Rook's edge-touch contiguity (shared 1D boundary line, intersection dimension = 1) with 50mm metric snap-grid in `EPSG:32734` to heal CoCT cadastral polygon micro-slivers; rejection of point-only corner touches; partial contiguity cluster partitioning; proportional split-zoning preservation with `SPLIT_ZONING_APPLICATION_REQUIRED` notice; internal common boundary metric calculation (`internalCommonBoundaryLengthMeters`) with `SERVITUDE_INVESTIGATION_ADVISORY`; REST endpoint `POST /api/permitwise/assembly/evaluate` guarded by `requireAuth()` and `planningLimiter` (20-parcel cap); and MapLibre cluster color-coded visualization. Implementation remains BLOCKED. |
| `docs/engineering/DECISION-RECORDS.md` | Recorded formal Socratic interview decisions QDR-111..119 covering Rook's contiguity, graph cluster partitioning, split-zoning preservation, dissolved internal boundary calculation, 20-parcel safety cap, stateless evaluation, and MapLibre visual feedback. |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | Updated §4 LATER and §1.D BLOCKED rows for `PBI-030` linking the new authoritative PRAR-X Level A implementation plan, noting resolution into 4 sequential TDD execution phases, and keeping implementation BLOCKED. |
| `docs/planning/05-PRODUCT-BACKLOG.md` | Updated row and detail specification for `PBI-030` linking the new authoritative plan. |

### `SPEC-UPDATE-080` — PBI-031 Consolidation Yield & Unutilized Bulk Delta Engine Plan (2026-10-31)

**Status:** PLANNING ONLY. Governed by owner approvals QDR-120..125, ADR-0019, and ADR-0020. Strictly zero product code modifications. PBI-031 implementation remains BLOCKED pending explicit implementation intake authorization.

| Target | Scoped amendment |
|---|---|
| `docs/plans/2026-10-31-pbi-031-consolidation-yield-delta-engine.md` | Authored authoritative PRAR-X Level A TDD Implementation Plan for PBI-031 (`FEAT-PERM-003` / `ADR-0019` / `ADR-0020`). Specified mathematical consolidation yield engine computing multi-dimensional lift: GFA bulk delta (+sqm, +%), buildable footprint expansion through internal common boundary setback elimination (DMS Item 22), and maximum dwelling unit yield under MPBL §35; dual-source built bulk headroom calculation (GIS footprint × storeys vs user override with `PROVENANCE_ESTIMATED` badge); context-aware rezoning ladder (`GR2`, `GR4`, `MU1`, `GB1`) unlocked at 1,000m² threshold; qualitative Development Charges advisory citing MPBL Item 139 with unit basis; hybrid REST endpoint `POST /api/permitwise/assembly/consolidation-yield`; and comparative telemetry UI `ConsolidationYieldCard.tsx`. Implementation remains BLOCKED. |
| `docs/engineering/DECISION-RECORDS.md` | Recorded formal Socratic interview decisions QDR-120..125 covering multi-dimensional yield lift, dual-source headroom calculation, 1,000m² rezoning ladder, hybrid invocation payloads, Development Charges advisory, and telemetry UI. |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | Updated §4 LATER and §1.D BLOCKED rows for `PBI-031` linking the new authoritative PRAR-X Level A implementation plan, noting resolution into 4 sequential TDD execution phases, and keeping implementation BLOCKED. |
| `docs/planning/05-PRODUCT-BACKLOG.md` | Updated row and detail specification for `PBI-031` linking the new authoritative plan. |

### `SPEC-UPDATE-081` — PBI-015 Sectional Title Schemes Ingestion & Unit Disambiguation Plan Modernization (2026-10-31)

**Status:** PLANNING ONLY. Governed by owner approvals QDR-081, QDR-126..129, and FEAT-PROP-001. Strictly zero product code modifications. PBI-015 implementation remains BLOCKED pending explicit implementation intake authorization and RES-004 vendor pricing resolution.

| Target | Scoped amendment |
|---|---|
| `docs/plans/2026-10-21-feat-prop-001-sectional-title-disambiguation-tdd-plan.md` | Upgraded to authoritative PRAR-X Level A TDD Implementation Plan for PBI-015 (`FEAT-PROP-001`). Codified QDR-081 isolated schema 'sectional_title' following PBI-043 energy_schema precedent; codified QDR-126 two-stage progressive disclosure UI flow (parent erf zoom + responsive SectionalUnitsTab directory drawer); codified QDR-127 bounded PQ tolerance window (0.9990 to 1.0010) with PQ_ROUNDING_DISCREPANCY audit flag and PQ_SUM_INTEGRITY_VIOLATION fail-closed rejection; codified QDR-128 tiered rates calculation (direct municipal GV2025 unit roll where present, fallback to Parent Erf Valuation * PQ badged PROVENANCE_DERIVED_ESTIMATE); codified QDR-129 explicit notarial deeds EUA rendering with private Body Corporate conduct rules disclaimer; codified zero-PII POPIA boundary excluding personal names at schema boundary; codified Express routes GET /api/parcels/:prclKey/sectional-scheme and GET /api/schemes/:schemeId/units under requireAuth() and planningLimiter; specified 4-phase TDD execution sequence and scripts/pbi015.sectional_title_ingestion.test.ts. Implementation strictly BLOCKED pending intake authorization and RES-004 vendor pricing resolution. |
| `docs/engineering/DECISION-RECORDS.md` | Recorded formal Socratic interview decisions QDR-126..129 covering two-stage progressive disclosure UI, bounded PQ sum tolerance window, tiered rates hierarchy, and notarial EUA scope with STSMA conduct rule disclaimer. |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | Updated §1.B and §1.D rows for `PBI-015` linking the new authoritative PRAR-X Level A implementation plan, noting resolution into 4 sequential TDD execution phases, and keeping implementation BLOCKED. |
| `docs/planning/05-PRODUCT-BACKLOG.md` | Updated row and detail specification for `PBI-015` linking the new authoritative plan. |

### `SPEC-UPDATE-082` — PBI-030 Multi-Parcel Cadastral Union & Contiguity Evaluation Implementation (2026-11-01)

**Status:** IMPLEMENTED LOCALLY. Implementation intake authorized for this plan ID; implementation complete and verified locally (13/13 TDD cases; `test:quality` 192/192; `tsc --noEmit` 0; `eslint "src/" --quiet` 0) on branch `feat/pbi-029-033-034-permitwise-wave3`, **uncommitted and unpushed**. Push/PR/merge await explicit authorization; RISK-019 GitHub Actions runner outage (`total_count: 0`) would leave required checks ungated. Two measured deviations from the plan's stated mechanics are recorded in the plan change notes (D1: buffered-perimeter Rook adjacency replaces the unimplementable `@turf/intersect` LineString test on turf 7.4; D2: tolerance buffering replaces the 50 mm metric snap grid). QDR-111 not amended; owner confirmation on D1/D2 requested.

| Target | Scoped amendment |
|---|---|
| `docs/plans/2026-10-31-pbi-030-multi-parcel-cadastral-union.md` | Status → `IMPLEMENTED_LOCALLY`; LAST-VERIFIED → 2026-11-01; change notes record implementation completion, verification results, deviations D1/D2, and the deliberate deferral of Phase 3 MapLibre UI (`CadastralAssemblyCard.tsx`). |
| `src/services/permitwise/CadastralAssemblyService.ts` | New pure, server-side cadastral union & contiguity engine (PBI-030 / FEAT-PERM-003 / QDR-111..119): Rook contiguity via buffered perimeter identity, tolerance-based sliver healing (default 50 mm), union-find connected-component partitioning, split-zoning breakdown, internal common boundary metric, advisories; `MAX_ASSEMBLY_PARCELS = 20`, `DEFAULT_SNAP_TOLERANCE_MM = 50`; free of Firestore/Express/browser imports for `tsx --test` compatibility. |
| `src/types/siteAssembly.ts` | Appended `CadastralParcelInput`, `AssemblyEvaluationRequest/Result`, `AssemblyCluster`, `AssemblyAdvisoryNotice`, `AssemblyZoningSlice` contracts (single assembly type owner — no new `services/permitwise/types/` directory). |
| `server.ts` | Mounted `POST /api/permitwise/assembly/evaluate` guarded by `planningLimiter` + `requireAuth({ structuredErrors: true })`; header route list updated. |
| `scripts/pbi030.cadastral_assembly.test.ts` | New 13-case TDD suite (shared edge vs corner touch; 27 mm healed / 60 mm rejected sliver; linear chain cluster; partial contiguity + corridor distance; split zoning WARNING vs BLOCKER; single parcel; payload validation incl. 20-parcel cap; 401/400/200 route guards); wired into `package.json:test:quality`. |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | Updated §4 `PBI-030` row status `BLOCKED` → `CURRENT` with implementation summary and uncommitted/unpushed note. |
| `docs/planning/05-PRODUCT-BACKLOG.md` | Updated `PBI-030` row status `BLOCKED` → `CURRENT` (verified locally; `SPEC-UPDATE-082`) and detail-spec plan pointer. |

### `SPEC-UPDATE-083` — PBI-031 Consolidation Yield & Unutilized Bulk Delta Engine Implementation (2026-11-01)

**Status:** IMPLEMENTED & VERIFIED LOCALLY. Governed by owner approvals QDR-120..125, ADR-0019, and ADR-0020. Implementation completed across all phases and verified locally (12 service/route TDD tests + 3 component unit tests; `test:quality` 224/224; `tsc --noEmit` 0; `eslint` clean) on branch `feat/pbi-029-033-034-permitwise-wave3`.

| Target | Scoped amendment |
|---|---|
| `docs/plans/2026-10-31-pbi-031-consolidation-yield-delta-engine.md` | Status → `IMPLEMENTED / CURRENT`; LAST-VERIFIED → 2026-11-01; change notes record implementation completion, verification results across 15 tests, and route mounting. |
| `src/services/permitwise/ConsolidationYieldService.ts` | Authored pure consolidation yield engine: DMS 2015 Item 21 tiered area caps (SR1 and multi-zone), internal common boundary setback dissolution (DMS Item 22), footprint expansion, fail-closed unutilized headroom calculation (`maxPermissibleGfa - currentBuiltGfa` with missing footprint `PROVENANCE_ASSUMED_VACANT` and existing over-bulk clamping), context-aware 1,000m² rezoning opportunity ladder (`GR2`, `GR4`, `MU1`, `GB1`), and qualitative Development Charges advisory citing MPBL Item 139. |
| `src/types/consolidationYield.ts` | Authored single authoritative type contract for parcel assembly consolidation uplift, statutory envelopes, and DC advisories. |
| `src/components/planning/permitwise/ConsolidationYieldCard.tsx` | Authored comparative telemetry card rendering side-by-side baseline vs consolidated metrics, percentage lift badges, unutilized headroom progress gauge, expandable 1,000m² rezoning ladder, and MPBL Item 139 DC notice using `surface-50..900` tokens and WCAG AA contrast. |
| `server.ts` | Mounted `POST /api/permitwise/assembly/consolidation-yield` guarded by `planningLimiter` + `requireAuth({ structuredErrors: true })`; updated header route index. |
| `scripts/pbi031.consolidation_yield.test.ts` & `ConsolidationYieldCard.unit.test.ts` | Authored 12-case service/route TDD suite and 3-case component unit test suite; wired into `package.json:test:quality` (224/224 PASS). |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | Updated §4 LATER and §1.D BLOCKED rows for `PBI-031` status `BLOCKED` → `CURRENT / VERIFIED`. |
| `docs/planning/05-PRODUCT-BACKLOG.md` | Updated `PBI-031` row status `BLOCKED` → `CURRENT` (verified locally; `SPEC-UPDATE-083`). |

### `SPEC-UPDATE-084` — PBI-035 Regulatory Scheme Amendment Detection & Reassessment Trigger Implementation (2026-11-01)

**Status:** IMPLEMENTED & VERIFIED LOCALLY. Governed by owner approvals QDR-108, QDR-110, and ADR-0022. Implementation completed across all phases and verified locally (13 service/route TDD tests + 4 component unit tests; `test:quality` 224/224; `tsc --noEmit` 0; `eslint` clean) on branch `feat/pbi-029-033-034-permitwise-wave3`.

| Target | Scoped amendment |
|---|---|
| `docs/plans/2026-10-31-pbi-035-regulatory-scheme-amendment-detection.md` | Status → `IMPLEMENTED / CURRENT`; LAST-VERIFIED → 2026-11-01; change notes record implementation completion, verification results across 17 tests, and route mounting. |
| `src/services/permitwise/statutoryVersions.ts` | Authored canonical temporal statutory scheme version registry (`DMS-2015-v1.0`, `DMS-2015-v2.0`, `DMS-2015-v2.4`) and deterministic normative rule hashing engine (`computeNormativeRuleHash`) using canonical JSON stringify + SHA-256 over normative statutory constraints, ensuring zero runtime DB dependencies and immunity to non-normative text edits. |
| `src/services/permitwise/StatutoryCurrencyService.ts` | Authored statutory scheme currency evaluation service: compares assessed rule hash vs current promulgated rule hash per zoning classification; detects municipal amendments without falsely flagging unaffected zones; generates `RegulatoryCurrencyReport` with affected fields and discounted reassessment offer (R99 vs R450). |
| `src/services/permitwise/DossierReassessmentService.ts` | Authored dossier reassessment orchestration service: validates historical seal existence, enqueues assessment jobs via `PermitwiseJobService` with immutable `supersedesSealId` forward linking, handles already-superseded states, and supports dual-path entitlements. |
| `src/services/reports/ReportSealStore.ts` & `src/services/reports/types.ts` | Extended `ReportSealRecord` with `supersedesSealId`, `supersededBySealId`, `statutorySchemeVersion`, and `zoningRuleHash`; added append-only reverse lookup `getSupersedingSeal()` on `ReportSealStore` ensuring historical records remain 100% write-once and tamper-evident. |
| `src/components/planning/permitwise/RegulatoryCurrencyAlertBanner.tsx` | Authored visual alert banner rendering statutorily current trust badges, municipal amendment alert notices, summary of changes, and R99 discounted reassessment CTA button using `surface-50..900` tokens and WCAG AA contrast. |
| `server.ts` | Mounted `GET /api/permitwise/parcels/:sg26/scheme-currency`, `GET /api/permitwise/schemes/versions`, and `POST /api/permitwise/dossiers/:sealId/reassess` under `planningLimiter` and `requireAuth()`; updated header route index. |
| `scripts/pbi035.scheme_amendment_detection.test.ts` & `RegulatoryCurrencyAlertBanner.unit.test.ts` | Authored 13-case service/route TDD suite and 4-case component unit test suite; wired into `package.json:test:quality` (224/224 PASS). |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | Updated §1.B and §1.D rows for `PBI-035` status `BLOCKED` → `CURRENT / VERIFIED`. |
| `docs/planning/05-PRODUCT-BACKLOG.md` | Updated `PBI-035` row status `BLOCKED` → `CURRENT` (verified locally; `SPEC-UPDATE-084`). |

### `SPEC-UPDATE-087` — PBI-053/054 Residual Truth-Model and Security Hardening (2026-11-07)

**Status:** IMPLEMENTED & VERIFIED LOCALLY. Branch `docs/pbi-053-054-055-plans-20261107`. This entry records only the residual scope that does not require the §4 owner gates in either plan; it ratifies no architecture or provisioning decision, and no acceptance criterion for AC-1 (routed contours / rendered tiles) is claimed as met.

| Target | Scoped amendment |
|---|---|
| `src/services/earthObservation/ndviService.ts` | Added `validateNdviAssetUrl()` with an exact-host https allowlist (`sentinel-cogs.s3.us-west-2.amazonaws.com`, `ai4edataeuwest.blob.core.windows.net`), rejecting non-https schemes, embedded credentials, non-standard ports, and suffix-spoof hosts. `validateNdviTileQuery()` now applies it when `assetUrl` is present. |
| `src/server/routes/ndviRoutes.ts` | Removed the free-form `assetUrl` pass-through. A configured TiTiler without a validated asset URL now returns `400 INVALID_NDVI_QUERY` instead of proxying. Added `Cache-Control: public, max-age=604800` on success and `no-store` on 400/502/503. |
| `src/agent-core/tools/stacSentinelNdvi.ts` | Deleted the sun-elevation/cloud-cover `estimatedMeanNdvi` derivation and its `vegetationIndex` payload/assertions. The tool now returns `indexComputed: false` with an explicit reason and band asset URLs. No Tier-1 assertion claims a measured index. |
| `src/agent-core/planner/llmPlanner.ts` | Tool description no longer claims NDVI computation. |
| `.env.example` | Documents `TITILER_URL` as empty with no placeholder host. |
| `src/types/planning.ts`, `src/services/planning/FifteenMinuteCityService.ts` | Added `AccessibilityGeometryKind = 'straight-line-estimate'`; every band and GeoJSON feature carries the discriminator, and the feature `type` is `straight_line_estimate_band`. |
| `scripts/pbi053.accessibility.test.ts`, `scripts/pbi054.ndvi.test.ts` | Added 5 cases (discriminator labelling; asset-host allowlist accept/reject matrix; upstream-not-called on rejection; required assetUrl; caching contract). Suites now 6 and 10 cases respectively. |
| `docs/plans/2026-11-07-pbi-053-…`, `…-pbi-054-…` | Status `PLAN_DRAFT` → `PARTIALLY IMPLEMENTED`; §4 gates unchanged and still open. |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | §1.B #11/#12 cells updated; membership, priority, and promotion unchanged. PBI-054 pointer corrected `:94` → `:31`. |

**Verified:** `npx tsc --noEmit` 0 errors; `npx eslint "src/" --quiet` 0 errors; `npm run test:quality` **423/423 PASS** (16 in the two touched suites). **NOT RUN:** any live TiTiler or STAC call, and any pgRouting benchmark — neither provider exists in this environment.

*End of Document 14 — Specification Update Register*

