<!--
FILE: docs/features/collaboration/FEAT-COLL-002-deals-pipeline-stage-validation.md
PURPOSE: Preserved superseded PBI-014 brief de-duplicated to FEAT-COLL-002; points to canonical FEAT-COLL-001 CRM specification and conditional implementation plan.
LAST-VERIFIED: 2026-10-19 (ID collision resolution; de-duplicated to FEAT-COLL-002)
AUTHORITY: Historical brief only; no current requirement authority
CHANGE NOTES:
  - 2026-10-19: Re-minted as FEAT-COLL-002 to resolve duplicate ID collision with canonical FEAT-COLL-001 (Deals Pipeline CRM).
  - 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
  - 2026-10-13: owner-approved supersession; retained historical body, removed unsupported readiness authority and redirected current requirements.
-->

# FEAT-COLL-002 — Deals Pipeline Stage Validation & Team Activity (Historical Brief)

## Document Control
- **Status:** `SUPERSEDED` as a specification (re-minted from FEAT-COLL-001 collision); feature implementation remains `PARTIAL`.
- **Priority:** `P2` (39/60 in `05-PRODUCT-BACKLOG.md` §2)
- **Spec Level:** Historical Level B brief; not implementation-ready.
- **Owner:** Collaboration / PLATFORM lane (`10-DELIVERY-WAVES.md` §3)
- **Parent Portfolio Row:** `03-FEATURE-PORTFOLIO.md` §8 (`FEAT-COLL-002`)
- **Current Traceability:** `PRD-FR-012` · `FLOW-008` · `DB-ENT-016` · `CAP-009` · `PBI-014`.
- **Current Owner:** [canonical FEAT-COLL-001 specification](FEAT-COLL-001-deals-pipeline-crm.md).
- **Current Plan:** [2026-10-13 PBI-014 plan](../../plans/2026-10-13-pbi-014-deals-stage-validation-and-team-activity.md).
- **Current Decisions:** [QDR-019..025](../../engineering/DECISION-RECORDS.md#qdr-019--pbi-014-planning-selection); [ADR-005](../../decisions/ADR-005-deal-workflow-and-activity-atomicity.md) remains Proposed. Identity authority remains [ADR-001](../../decisions/ADR-001-identity-and-tenancy.md); QDR-012 is not a role matrix.

> 2026-10-19 portfolio reconciliation: re-minted as FEAT-COLL-002 to resolve ID collision with canonical FEAT-COLL-001 CRM specification. Historical alias retained; no independent backlog item is created. Repeat-agent workflow requirements belong to the canonical CRM specification and PBI-021/022.

## Supersession record — 2026-10-13

The owner approved documentation remediation after resolving conflicts in this brief. Preserve the body below as history; do not execute it or combine it with current requirements.

| Historical claim | Current governing disposition |
|---|---|
| Owner-private deals | Same-tenant deal and activity reads (QDR-020). |
| Ordered helpers are the transition policy | Explicit adjacency, mark-lost exit, terminal freeze and admin reopen (QDR-021). |
| Stage-only activity and no model additions | Stage/value/assignee activity, append-only history and version/receipt contracts (QDR-022; architecture Proposed). |
| Actor-creatable activity | Proposed server-only immutable activity; client create/update/delete denied. |
| Checklist absent from scope | Three required verified attestations, no waivers, missing items block, gate also covers later stages and reopen (QDR-023/024). |
| Implementation-ready / pre-existing plan/interview | Conditional plan now exists; no prior interview provenance was verified and implementation remains blocked. |
| Static rules checks prove denial | Runtime rules-emulator denials and separate Admin API authorization are required. |

<details>
<summary>Historical body retained for provenance — superseded and non-executable</summary>

---

## 1. Customer Problem
Acquisition teams track purchases on the Kanban board ([DealsPage.tsx](../../../src/pages/app/DealsPage.tsx)), but stage changes are raw client writes: any drag (or console call) can jump `lead → closed` or silently mutate another stage, there is no transition history, and teammates cannot see pipeline movement. `CAP-009` records the gap: no server-side stage transition validation and no team activity stream.

## 2. Target Users
- **Deal owners (`standard_user`):** move their own deals through legal transitions with an auditable trail.
- **Tenant admins (`tenant_admin`) / `super_admin`:** reopen terminal deals (closed/lost) with a recorded reason; observe team movement via the activity feed.

## 3. Canonical Pipeline & Transition Rules

Stages (canonical order, `src/types/domain.ts` `DEAL_STAGES_ORDERED`):
`lead → qualified → site_analysis → due_diligence → valuation → negotiation → offer → under_contract → closed | lost`

| Rule | ID | Statement |
|---|---|---|
| Single-step forward | TR-01 | `nextDealStage(from) === to` allowed for the deal owner. |
| Single-step backward | TR-02 | `prevDealStage(from) === to` allowed for the deal owner. |
| Skip transitions | TR-03 | Any `to` not adjacent to `from` → `422 INVALID_STAGE_TRANSITION`. |
| Terminal freeze | TR-04 | `closed`/`lost` accept no further transition except reopen (TR-05) → `409 TERMINAL_STAGE`. |
| Terminal reopen | TR-05 | `tenant_admin`/`super_admin` may reopen with required `reason` (min 10 chars); reopen target is `negotiation`. Event carries `reason`. `standard_user` → `403 REOPEN_FORBIDDEN`. |
| Ownership | TR-06 | Only the deal `ownerUid` (or `super_admin`) may transition a deal; otherwise `403 DEAL_NOT_OWNED`. Tenant mismatch on the loaded deal → `403 TENANT_MISMATCH`. |

## 4. Enforcement Architecture (resolved in interview, 2026-10-12)

1. **Express route (primary enforcement):** `POST /api/deals/:id/stage` body `{ toStage, reason? }` and `POST /api/deals/stage/batch` body `{ ids: string[], toStage }`. Both `requireAuth()`-gated, centralized in `server.ts` (AGENTS.md §12 — no route split). Validation per §3; ownership + tenancy verified server-side (UI absence is never a control).
2. **Firestore rules (defense in depth):** `firestore.rules` denies client writes that set/alter the `stage` field on `/deals/{dealId}` (Express writes via Admin SDK bypass rules). `/deals/{dealId}/activity/{eventId}` is create-only for the authenticated actor; update/delete always false.
3. **Batch semantics (DEC-PBI014-05):** per-deal, non-atomic. Response carries `{ results: [{ id, ok: true } | { id, ok: false, code }] }`; successes applied, failures reported. UI surfaces per-deal outcome (AGENTS.md §9 §M partial-failure state).

## 5. Activity Stream (DEC-PBI014-02/-03)

- **Granularity:** `stage_transition` events only. Deal-created/field-diff events are explicitly out of scope; platform-privileged changes additionally emit to the PBI-018 `AuditLogService` stream (DEC-PBI014-07) — deal activity is workflow telemetry, not the compliance audit.
- **Location:** subcollection `/deals/{dealId}/activity/{eventId}`.
- **Schema:**

```typescript
interface DealActivityEvent {
  id: string;               // crypto.randomUUID()
  dealId: string;
  tenantId: string;
  actorUid: string;
  actorRole: 'standard_user' | 'tenant_admin' | 'super_admin';
  type: 'stage_transition';
  fromStage: DealStage;
  toStage: DealStage;
  reason?: string;          // required for terminal reopen (TR-05)
  createdAt: string;        // ISO 8601
}
```

- **Visibility:** activity documents carry a `dealLabel` snapshot (erf/address) so the tenant feed is useful while deal records remain `ownerUid`-private. Activity read: same `tenantId`. Deal read: unchanged (`ownerUid`).

## 6. Data Model Impact
- No change to `DealRecord` beyond stage already present. New subcollection only. `useDeals.updateDealStage` is rewired to call the Express endpoint (sessionStorage fallback records intent but must not bypass validation for authenticated users).

## 7. Acceptance Criteria
- `GIVEN` an authenticated owner `WHEN` they advance a deal one legal stage `THEN` the stage persists, a `stage_transition` event is appended, and the activity feed shows actor + timestamp.
- `WHEN` any client attempts a direct Firestore write that sets `stage` `THEN` the write is denied by `firestore.rules`.
- `WHEN` a skip transition (`lead → offer`) is attempted `THEN` `422 INVALID_STAGE_TRANSITION` and no event is written.
- `WHEN` a `standard_user` attempts to reopen a `closed` deal `THEN` `403 REOPEN_FORBIDDEN`; a `tenant_admin` with a ≥10-char reason succeeds and the event carries the reason.
- `WHEN` a user from another tenant calls the route for a deal they do not own `THEN` `403` and no event is written.
- `WHEN` a batch of 3 contains one illegal transition `THEN` 2 succeed, 1 reports a per-deal error code, and no partial-failure cascade occurs.
- **Explicit non-goals:** conveyancing milestone webhooks (CAP-009 note — future work, likely `ENAB-010`); field-diff auditing (PBI-018 owns platform audit); shared deal editing (deals stay ownerUid-private).

## 8. Test Strategy
`scripts/pbi014.deals_stage_validation.test.ts` (`node:test` + `npx tsx`, never vitest): transition-matrix table tests, terminal/reopen authorization, tenant isolation, batch partial failure, activity event shape. Extend the static rules-test pattern of `scripts/firestore_rules.static.test.ts` for the `stage`-write denial and activity create-only rules.

---
*End of Feature Specification FEAT-COLL-001*

</details>
