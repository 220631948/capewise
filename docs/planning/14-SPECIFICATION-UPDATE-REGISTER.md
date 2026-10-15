<!--
FILE: docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md
PURPOSE: Formal register of proposed amendments and synchronizations for the core specification suite (docs/specifications/01–06).
LAST-VERIFIED: 2026-10-15 (`SPEC-UPDATE-023` current qualification added)
AUTHORITY: High (Specification Change Control)
CHANGE NOTES:
  - 2026-10-15 (SPEC-UPDATE-025): PBI-028 scenario API and test registration completed locally with explicit unverified-input limits; feature retained PARTIAL and downstream statutory use blocked pending authoritative data, parking/source review, decision reconciliation, and licensed provenance.
  - 2026-10-15 (SPEC-UPDATE-023): explicit owner approval of the existing documentation amendment table; synchronized 05/09/11/13/14/15 and the PBI-036/037 plan, preserving historical SPEC-UPDATE-021/022 decisions. PBI-036 handover locally verified after an external landing import correction; no downstream dispatch.
  - 2026-10-15 (PBI-036-037-COMPLETION): added `SPEC-UPDATE-022` (`ACCEPTED`) recording verified implementation completion of PBI-036 (fail-closed auth parity on departure-eval and feasibility GET) and PBI-037 (wiring of pbi026/027 test suites into test:quality and CI, and conversion of 4 readFileSync text assertions to behavioral contract tests).
  - 2026-10-15 (PLAN-PBI-036-037): added `SPEC-UPDATE-021` (`ACCEPTED`) recording the reconciliation and approval of `PLAN-2026-10-14-PBI-036-PERMITWISE-AUTH-AND-TEST-REGISTRATION` via Socratic interview and the promotion of `PBI-036` and `PBI-037` to `§1.A NOW READY` in `15-NEXT-WORK-QUEUE.md`.
  - 2026-10-14 (PERMITWISE-DOC-AUDIT): added `SPEC-UPDATE-017` (PermitWise backlog ID drift corrected against the delivered commits; `PBI-038` re-minted), `SPEC-UPDATE-018` (eight static-inspection findings plus the remediation IDs they imply, cross-referenced to the concurrent `AUDIT-2026-10` `R-SEC-*`/`R-DOC-05` rows rather than duplicated), and `SPEC-UPDATE-019` (`PENDING OWNER APPROVAL` — protected-governance proposals in `docs/audits/PROTECTED_FILE_PROPOSED_CORRECTIONS.md`). **No protected surface was edited by this pass.** All `017`..`019` evidence is E1 static inspection at `5eab8fc`; nothing in these rows was executed at runtime.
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
- **Artifacts:** [canonical feature](../features/collaboration/FEAT-COLL-001-deals-pipeline-crm.md), [superseded historical brief](../features/collaboration/FEAT-COLL-001-deals-pipeline-stage-validation.md), [conditional plan](../plans/2026-10-13-pbi-014-deals-stage-validation-and-team-activity.md), [ADR-005](../decisions/ADR-005-deal-workflow-and-activity-atomicity.md) and ADR index, QDR register, scoped specification 03/05/06 amendments and planning 03/05/09/11/13/14/15.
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

*End of Document 14 — Specification Update Register*
