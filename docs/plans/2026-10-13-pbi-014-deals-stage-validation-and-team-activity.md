<!--
FILE: docs/plans/2026-10-13-pbi-014-deals-stage-validation-and-team-activity.md
PURPOSE: Conditional, evidence-backed TDD handoff for PBI-014; future code steps are blocked by explicit architectural/dependency gates.
LAST-VERIFIED: 2026-10-13 (source inspection at 39a7878 and scoped documentation approval; runtime tests NOT RUN)
CHANGE NOTES: 2026-10-13: created after QDR-019..025; clarified checklist exemptions, replay authority and unknown-response recovery after critical review. No implementation, migration, deployment or Git mutation authorized.
-->

# PBI-014 Deals Stage Validation and Team Activity Implementation Plan

> **For agentic workers:** use the repository's authorized execution method task-by-task. The writing-plans skill recommends executing-plans or subagent-driven-development; no executor, subagent write authority or implementation authorization is granted by this plan. Each task uses checkbox steps and an independent proof boundary. No commit/push/branch mutation is authorized by the current documentation assignment.

**Goal:** make a persisted deal transition, checklist decision and stage/value/assignee activity truthful, tenant-isolated and recoverable across all existing UI paths.

**Architecture:** retain Express route registration in `server.ts`, with a pure policy, injectable command service and Firestore transaction adapter under `src/services/deals/`. Authenticated workflow writes go through server commands; same-tenant reads use bounded listeners. One transaction couples state/history/activity/receipt/required privileged audit.

**Tech Stack:** current React 19/Vite/Tailwind/TypeScript/Express/Firebase; npm only, repository execution target Node 22. Planning host was Node 24.15.0; no Node 22 execution is claimed. Reuse existing packages; new test dependencies need separate approval.

**Spec:** [canonical FEAT-COLL-001](../features/collaboration/FEAT-COLL-001-deals-pipeline-crm.md). **Architecture:** [ADR-005](../decisions/ADR-005-deal-workflow-and-activity-atomicity.md), **Proposed**. **Policies and documentation approval:** [QDR-019..025](../engineering/DECISION-RECORDS.md#qdr-019--pbi-014-planning-selection).

**Status:** conditional plan authored; feature `PARTIAL`; implementation **BLOCKED**. Completing this document does not satisfy the repository Definition of Ready or authorize implementation.

## Evidence and authority

Inspected baseline: branch `feat/jules-automation-pipeline`, HEAD `39a78784dc6d084fe2626151cd7eb8345f840c2a`. The concurrent commit preserved the relevant hook/domain/audit/main-spec/planning sources compared with `1191f66`; the historical brief became tracked. A subsequent concurrent TenantInviteService edit is outside this plan's documentation changes. Reinspect current state before future execution.

| Source | Observed fact / gap |
|---|---|
| `src/types/domain.ts:346-357,381-388,447-500` | Ten stages, generated checklist item shape, value/assignees/optional history; ordered helpers do not encode the full accepted graph. |
| `src/hooks/useDeals.ts:106-139,153-238` | Owner query, direct writes, tenant fallback, generic patch, swallowed failures and session mixing. |
| `src/pages/app/DealsPage.tsx:399-408,524-546,678-683,1024` | Board/selector/bulk paths; success handling depends on a hook that can swallow denial. |
| `src/components/deals/AddDealDialog.tsx:201-249,286-304` | Timestamp-ID gap checklist; arbitrary creation stage and success flow. |
| `src/components/deals/dossier/DealDossierDrawer.tsx:206-259` | Generic checklist patch and stage callback; duplicate/false-success risk. |
| `firestore.rules:337-342` | Tenant/owner read and broad owner/admin update; no activity subcollection match. |
| `src/services/audit/AuditLogService.ts:263-309` | Redaction exists; audit failure is caught and entry returned. |
| `src/server/requireEntitlement.ts:29-121` | Subscription/export quota logic; not a verified deal-count policy. |
| `docs/specifications/06-IMPLEMENTATION-PLAN.md:322` | IMP-016 still depends on IMP-012. |

Line references describe the inspected baseline; re-resolve after any code edit. No deployed behavior, tariff correctness, rules denial, latency or test PASS is inferred from these reads.

## Global constraints

- Approved stages: `lead`, `qualified`, `site_analysis`, `due_diligence`, `valuation`, `negotiation`, `offer`, `under_contract`, `closed`, `lost`.
- Ordinary stage changes owner-only; active adjacency plus under-contract close; explicit lost exit; terminal reopen to negotiation by tenant/platform admin, trimmed reason length at least 10.
- Same-tenant deal/activity visibility; assignment alone grants no stage authority. Platform actions explicit and audited.
- Mandatory codes: `zoning_confirmed`, `rates_evaluated`, `title_deed_inspected`; exactly one verified record each, no waivers/missing items. Applicable additional required items must be verified.
- Gate every target at due diligence or later, including reopen. Mark-lost and targets below due diligence bypass the checklist gate only, never authorization.
- Attestation is analyst assertion, not source authenticity or statutory certification. Preserve evidence tiers and existing rates/CRS contracts; coordinates remain `[longitude, latitude]`.
- Versioned commands; server actor/tenant/time/history; atomic required activity/audit; retry callbacks contain no external notifications/auth calls/random-ID generation.
- No authenticated session/demo success after rejection. No guessed legacy tenant/stage/code/version, forged events or silent history truncation.
- Proposed bounds requiring acceptance: bulk 25, page 50, history 500 entries, serialized document budget 512 KiB. Budget is conservative application serialization, not exact Firestore storage size.
- Every future edited/created source needs the root FILE header. Re-read scoped AGENTS files for services/server/components/scripts/e2e before execution. Current write authorization covers only the 16 documentation files.
- Existing accepted ADRs/research gates remain binding; commercial policy is not inferred from feature labels or export quotas.

## Review focus

1. Retry after a lost response must return the accepted result without duplicate history/activity; changed-payload ID reuse must fail (Task 2/3).
2. Revocation or membership change must not leak another tenant's receipt or permit stale assignment authority (Task 2/3/4).
3. Empty/duplicate/waived mandatory requirements and reopen beyond the gate must block rather than treat absence as completion (Task 1).
4. Legacy missing version/tenant and capacity overflow must preserve records and expose review, without silent initialization/truncation (Task 2/3).
5. A mixed bulk result, out-of-order listener, offline response or dossier callback must not show success for failed work or restore an older replay snapshot (Task 5/6).

## Task 0: Close execution gates before product edits

**Files:** this plan, ADR-005, dependency map and queue are the reading surface; any additional edits require their own scoped authorization.

- [ ] Inspect current Git/target state and applicable instructions; preserve concurrent work. Do not fetch, stash, switch branches, commit or push under documentation approval.
- [ ] Obtain explicit acceptance/disposition for every ADR-005 open gate: field permissions, required-item lifecycle, membership authority/race semantics, archive behavior, legacy version policy and capacity constants. Recommendation: owner/admin value/assignment and metadata, owner-only attestation including terminal records, no client hard-delete, no automatic legacy initialization. These recommendations are not accepted policies.
- [ ] Decide whether supplemental requirements apply cumulatively through later stages or only at their exact target, and who may add/remove/reclassify them. Record the accepted applicability/authority matrix before Task 1; mandatory-code and gate-exemption decisions already approved in QDR-023/024 remain binding.
- [ ] Record retain/narrow/remove disposition for IMP-012 with source evidence; no implicit removal based on the hook alone.
- [ ] Resolve commercial availability/quota policy and RES-013/RES-017/MS-08 disposition. A bounded technical implementation may proceed only if the owner explicitly separates/authorizes that scope and records the gate disposition; this plan makes no waiver.
- [ ] Obtain separate implementation authorization, current DoR evidence and permitted test/emulator/browser/operational scope. Confirm Node 22 and installed dependencies before selecting runtime commands.

**Stop:** if any gate is unresolved, stop before Task 1. A planning-complete document can remain blocked; do not execute speculative interfaces as accepted architecture.

## File and interface map (all future source paths are proposed)

| File | Responsibility |
|---|---|
| `src/services/deals/types.ts` | Command, normalized snapshot, event/receipt and transaction ports; import canonical DealStage/DealRecord. |
| `src/services/deals/dealWorkflowPolicy.ts` | Pure graph, gate and operation authority; no Firebase/Express/global fetch. |
| `src/services/deals/DealWorkflowService.ts` | Validate, authorize, replay/version, compute mutation and require atomic commit. |
| `src/services/deals/FirestoreDealWorkflowStore.ts` | Transaction-consistent reads/writes and strict legacy decoding. |
| `src/services/deals/dealCommandSchema.ts` | Existing validation-pattern adapter and allowlist; reject extra/protected fields. |
| `src/services/audit/AuditLogService.ts` | Minimal extraction of pure entry construction for transaction-aware required writes; preserve existing public behavior elsewhere. |
| `server.ts` | Authenticated command routes and bounded bulk orchestration; no whole-server refactor. |
| `src/hooks/useDeals.ts`, `src/hooks/useDealActivity.ts` | Commands, tenant-scoped bounded subscriptions, reconciliation and activity pagination. |
| `src/pages/app/DealsPage.tsx`, `src/components/deals/{AddDealDialog.tsx,kanban/KanbanBoard.tsx,dossier/DealDossierDrawer.tsx,DealActivityFeed.tsx}` | Existing action paths, pending/rollback/focus/activity UI. |
| `firestore.rules`, `firestore.indexes.json` | Protected-write denial, tenant reads, bounded-query index contract; future operational changes need authorization. |
| `scripts/pbi014.{policy,service,firestore,api,rules}.test.ts`, `scripts/pbi014.fixtures.ts` | node:test policy/command/adapter/API/rules-emulator evidence. |
| `e2e-verification/pbi014.deals-workflow.spec.ts` | Authenticated behavior, two-session visibility, keyboard/recovery/bulk evidence. |

**Types produced by Task 1** (`src/services/deals/types.ts`; code is proposed document content, not a created module):

```typescript
import type { DealRecord, DealStage, UnderwritingChecklistItem } from '../../types/domain';
import type { AuditLogEntry } from '../audit/AuditLogService';
export type Role = 'standard_user' | 'tenant_admin' | 'super_admin';
export type Actor = { uid: string; tenantId: string | null; role: Role };
export type Requirement = UnderwritingChecklistItem & {
  requirementCode?: string; verifiedByUid?: string;
};
export type WorkflowDeal = DealRecord & { tenantId: string; workflowVersion: number; archived?: boolean };
export type Snapshot = { deal: WorkflowDeal; requirements: Requirement[] };
export type BaseCommand = { commandId: string; expectedVersion: number };
export type StageCommand = BaseCommand & {
  kind: 'stage'; action: 'move' | 'reopen'; toStage: DealStage; reason?: string;
};
export type EditCommand = BaseCommand & {
  kind: 'edit'; patch: { value?: number; assignedTo?: string[]; notes?: string; tags?: string[] };
};
export type AttestCommand = BaseCommand & {
  kind: 'attest'; requirementCode: string; status: 'pending' | 'verified';
};
export type ArchiveCommand = BaseCommand & { kind: 'archive' };
export type Command = StageCommand | EditCommand | AttestCommand | ArchiveCommand;
export type Change = { field: string; before: unknown; after: unknown };
export type Event = {
  id: string; dealId: string; tenantId: string; actorUid: string; actorRole: Role;
  kind: Command['kind'] | 'created'; occurredAt: string; version: number;
  changes: Change[]; reason?: string;
};
export type Result = { dealId: string; version: number; eventId: string; stage: DealStage };
export type Receipt = { actorUid: string; digest: string; result: Result };
export type Mutation = {
  dealId: string; commandId: string; patch: Partial<WorkflowDeal>;
  event: Event; receipt: Receipt; audit?: AuditLogEntry;
};
export type Membership = { uid: string; tenantId: string; authorized: boolean };
export interface Transaction {
  readDeal(id: string): Promise<Snapshot>;
  readReceipt(id: string, commandId: string): Promise<Receipt | null>;
  readMemberships(uids: string[]): Promise<Membership[]>;
  write(mutation: Mutation): void;
}
export interface Store { run<T>(body: (tx: Transaction) => Promise<T>): Promise<T> }
export class WorkflowError extends Error {
  constructor(readonly code: string, readonly status: number) { super(code); }
}
```

`Snapshot.requirements` is a normalized view of the existing `evidenceDossier.dueDiligenceChecklist`, not a second persisted checklist. Creation is a separate create-with-receipt transaction because existing-record commands require a loaded deal. Required audit is present for reopen/platform commands; omission in a computed mutation is an error, not an optional shortcut.

`Requirement.requirementCode` is optional only to represent uncoded legacy items honestly. New mandatory items require stable codes; an uncoded legacy item cannot satisfy a mandatory attestation or receive an invented code. Missing/duplicate checklist codes are evaluated by the target gate, not rejected universally by the decoder.

## Task 1: Encode the graph and required attestations

**Files:** create types.ts and dealWorkflowPolicy.ts; create scripts/pbi014.policy.test.ts. **Consumes:** canonical DealStage/DealRecord and accepted policy. **Produces:** `assertOperationAuthority(deal, actor, kind)`, `assertStageAllowed(snapshot, actor, command): void`.

- [ ] **Write the failing test** with explicit policy examples (repeat through a table for all 100 stage pairs, against an independently listed allowed-edge set):

```typescript
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertStageAllowed } from '../src/services/deals/dealWorkflowPolicy';
import type { Actor, Snapshot, StageCommand } from '../src/services/deals/types';
const owner: Actor = { uid: 'owner-a', tenantId: 'tenant-a', role: 'standard_user' };
const codes = ['zoning_confirmed', 'rates_evaluated', 'title_deed_inspected'];
const state: Snapshot = {
  deal: { id: 'deal-a', parcelId: 'erf-a', ownerUid: owner.uid, tenantId: 'tenant-a',
    stage: 'site_analysis', value: 100, workflowVersion: 0, createdAt: '', updatedAt: '' },
  requirements: codes.map(requirementCode => ({ id: requirementCode, requirementCode,
    title: requirementCode, category: 'legal', status: 'verified' })),
};
const move: StageCommand = { kind: 'stage', action: 'move', commandId: 'cmd-a', expectedVersion: 0, toStage: 'due_diligence' };
test('a missing attestation blocks an otherwise adjacent move', () => {
  assert.throws(() => assertStageAllowed({ ...state, requirements: state.requirements.slice(1) }, owner, move),
    { code: 'CHECKLIST_BLOCKED' });
});
test('lost is explicit from any active stage and does not need attestations', () => {
  assert.doesNotThrow(() => assertStageAllowed({ ...state, requirements: [] }, owner, { ...move, toStage: 'lost' }));
});
test('same-tenant admin reopening a peer still needs all attestations', () => {
  const terminal = { ...state, deal: { ...state.deal, stage: 'closed' as const }, requirements: [] };
  assert.throws(() => assertStageAllowed(terminal, { ...owner, uid: 'admin-a', role: 'tenant_admin' },
    { ...move, action: 'reopen', toStage: 'negotiation', reason: 'Reviewed title record' }), { code: 'CHECKLIST_BLOCKED' });
});
```

- [ ] **Run RED:** `npx tsx --test scripts/pbi014.policy.test.ts`. Expected first failure is missing policy module/export, then assertions exposing the absent gate; an infrastructure error is not RED proof.
- [ ] **Implement the pure policy** using an active-stage list that excludes both terminal values:

The supplemental `requiredRank <= target` condition below illustrates the proposed cumulative option. Task 0 must accept that option or replace it with the accepted exact-target matrix before implementation; this example does not decide supplemental lifecycle authority.

```typescript
import { isDealStage } from '../../types/domain';
import { WorkflowError, type Actor, type Command, type Snapshot, type StageCommand, type WorkflowDeal } from './types';
const active = ['lead', 'qualified', 'site_analysis', 'due_diligence', 'valuation', 'negotiation', 'offer', 'under_contract'] as const;
const mandatory = ['zoning_confirmed', 'rates_evaluated', 'title_deed_inspected'];
const rank = (stage: string) => active.indexOf(stage as typeof active[number]);
const fail = (code: string, status = 422): never => { throw new WorkflowError(code, status); };
export function assertOperationAuthority(deal: WorkflowDeal, actor: Actor, kind: Command['kind']) {
  if (!actor.uid) fail('UNAUTHENTICATED', 401);
  if (!deal.tenantId) fail('LEGACY_REVIEW_REQUIRED', 409);
  if (actor.role === 'super_admin') return;
  if (actor.tenantId !== deal.tenantId) fail('DEAL_UNAVAILABLE', 404);
  if (kind === 'stage') return; // Stage sub-action authority is checked before receipt access by the service.
  const owner = actor.uid === deal.ownerUid;
  if (kind === 'attest' && !owner) fail('DEAL_NOT_OWNED', 403);
  if (kind === 'archive' && !owner) fail('DEAL_NOT_OWNED', 403);
  if (kind === 'edit' && !owner && actor.role !== 'tenant_admin') fail('DEAL_NOT_OWNED', 403);
}
export function assertStageAllowed(state: Snapshot, actor: Actor, command: StageCommand) {
  const deal = state.deal;
  assertOperationAuthority(deal, actor, 'stage');
  if (!isDealStage(deal.stage) || !isDealStage(command.toStage)) fail('INVALID_STAGE');
  const terminal = deal.stage === 'closed' || deal.stage === 'lost';
  const platform = actor.role === 'super_admin';
  if (command.action === 'reopen') {
    if (!platform && actor.role !== 'tenant_admin') fail('REOPEN_FORBIDDEN', 403);
    if (!terminal || command.toStage !== 'negotiation') fail('INVALID_STAGE_TRANSITION');
    if ((command.reason ?? '').trim().length < 10) fail('REOPEN_REASON_REQUIRED');
  } else {
    if (!platform && actor.uid !== deal.ownerUid) fail('DEAL_NOT_OWNED', 403);
    if (terminal) fail('TERMINAL_STAGE', 409);
    const from = rank(deal.stage), to = rank(command.toStage);
    const adjacent = to >= 0 && Math.abs(to - from) === 1;
    const close = deal.stage === 'under_contract' && command.toStage === 'closed';
    if (command.toStage !== 'lost' && !adjacent && !close) fail('INVALID_STAGE_TRANSITION');
  }
  const target = command.toStage === 'closed' ? active.length : rank(command.toStage);
  if (target < rank('due_diligence')) return;
  for (const code of mandatory) {
    const found = state.requirements.filter(item => item.requirementCode === code);
    if (found.length !== 1 || found[0].status !== 'verified') fail('CHECKLIST_BLOCKED');
  }
  for (const item of state.requirements) {
    if (!item.requiredForStage) continue;
    if (!isDealStage(item.requiredForStage) || item.requiredForStage === 'lost') fail('LEGACY_REVIEW_REQUIRED', 409);
    const requiredRank = item.requiredForStage === 'closed' ? active.length : rank(item.requiredForStage);
    if (requiredRank <= target && item.status !== 'verified') fail('CHECKLIST_BLOCKED');
  }
}
```

- [ ] **Run GREEN** with the same command; add duplicate/waived/pending/custom-required cases, all 100 pairs, close, same-stage rejection, ordinary peer-admin denial, standard-user reopen denial, reason whitespace/9/10 boundaries, cross-tenant and malformed legacy stage. Do not derive expected edges with the implementation's rank helper.
- [ ] Verify that the same independently valid record with missing mandatory codes permits owner mark-lost and an adjacent target below due diligence, but blocks advancement to a gated target and terminal reopen. Repeat through the actual store in Task 3 to catch decoder-level overblocking.
- [ ] **Review boundary:** this policy has no I/O and no copies of rates math. Required-item metadata is server-managed; a UI patch cannot remove/retag it to make the function return success.

## Task 2: Couple command outcome, replay and mutation

**Files:** create DealWorkflowService.ts, scripts/pbi014.service.test.ts and scripts/pbi014.fixtures.ts. **Consumes:** Task 1 types/policy plus an atomic Store. **Produces:** `execute(dealId, actor, command): Promise<Result>`; `Mutation` for the adapter.

- [ ] **Write RED tests** around an injected transaction store, with fixtures implementing the port (no Firebase emulation claimed):

```typescript
test('identical authorized replay survives the old expected version', async () => {
  const { service, store, actor, command } = makeFixture();
  const first = await service.execute('deal-a', actor, command);
  const replay = await service.execute('deal-a', actor, command);
  assert.deepEqual(replay, first);
  assert.equal(store.events.size, 1);
  assert.equal(store.deal.workflowVersion, 1);
  await assert.rejects(service.execute('deal-a', actor, { ...command, toStage: 'lost' }),
    { code: 'COMMAND_ID_REUSED' });
});
test('required audit failure does not change deal, receipt, history or activity', async () => {
  const { service, store, admin, reopen } = makeTerminalFixture();
  store.failRequiredAudit = true;
  await assert.rejects(service.execute('deal-a', admin, reopen));
  assert.equal(store.deal.stage, 'closed');
  assert.equal(store.deal.workflowVersion, 0);
  assert.equal(store.events.size, 0);
  assert.equal(store.receipts.size, 0);
});
```

`makeFixture()` and `makeTerminalFixture()` are defined in scripts/pbi014.fixtures.ts: start with Task 1's explicit deal/requirements, clone them with `structuredClone`, maintain deal/events/receipts/audits Maps, and serialize `Store.run` with a promise lock. The transaction builds private staged changes; validate injected audit failure before replacing any map. Return typed service/store/actor/command/admin/reopen fields shown above. A plain sequential fake cannot prove concurrent transaction behavior.

- [ ] **Run RED:** `npx tsx --test scripts/pbi014.service.test.ts`; require assertion failure or absent module/export, not a network error.
- [ ] **Implement the command coordinator** with injected mutation construction and canonical digest, both specified below:

```typescript
import { createHash } from 'node:crypto';
import { WorkflowError, type Actor, type Command, type Mutation, type Result, type Snapshot, type Store } from './types';
import { assertOperationAuthority } from './dealWorkflowPolicy';
function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.entries(value).filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, v]) => JSON.stringify(key) + ':' + canonical(v)).join(',') + '}';
}
export class DealWorkflowService {
  constructor(private deps: {
    store: Store; now: () => string;
    build: (state: Snapshot, actor: Actor, command: Command, now: string, digest: string) => Mutation;
  }) {}
  async execute(dealId: string, actor: Actor, command: Command): Promise<Result> {
    const now = this.deps.now();
    const digest = createHash('sha256').update(canonical({ dealId, actorUid: actor.uid, command })).digest('hex');
    return this.deps.store.run(async tx => {
      const state = await tx.readDeal(dealId);
      assertOperationAuthority(state.deal, actor, command.kind);
      if (command.kind === 'stage') {
        const permitted = actor.role === 'super_admin' || (command.action === 'reopen'
          ? actor.role === 'tenant_admin' : actor.uid === state.deal.ownerUid);
        if (!permitted) throw new WorkflowError(command.action === 'reopen' ? 'REOPEN_FORBIDDEN' : 'DEAL_NOT_OWNED', 403);
      }
      const receipt = await tx.readReceipt(dealId, command.commandId);
      if (receipt) {
        if (receipt.actorUid !== actor.uid || receipt.digest !== digest) throw new WorkflowError('COMMAND_ID_REUSED', 409);
        return receipt.result;
      }
      if (state.deal.archived) throw new WorkflowError('DEAL_ARCHIVED', 409);
      if (state.deal.workflowVersion !== command.expectedVersion) throw new WorkflowError('VERSION_CONFLICT', 409);
      if (command.kind === 'edit' && command.patch.assignedTo) {
        const members = await tx.readMemberships(command.patch.assignedTo);
        if (members.length !== command.patch.assignedTo.length || members.some(m => !m.authorized || m.tenantId !== state.deal.tenantId))
          throw new WorkflowError('ASSIGNEE_NOT_AUTHORIZED', 422);
      }
      const mutation = this.deps.build(state, actor, command, now, digest);
      const requiredAudit = actor.role === 'super_admin' || (command.kind === 'stage' && command.action === 'reopen');
      if (requiredAudit && !mutation.audit) throw new WorkflowError('AUDIT_REQUIRED', 503);
      tx.write(mutation);
      return mutation.receipt.result;
    });
  }
}
```

Only schema-validated JSON enters canonical(); strings/arrays/finite numbers are bounded by Task 4, and assignments are normalized to a sorted unique UID set before digesting. The command ID itself must be a validated safe document ID. Replays return a stored result, not a newly constructed event.

Pre-receipt stage authorization checks the actor's current tenant/owner/admin permission for the requested subaction. It does not re-run terminal eligibility, checklist eligibility or the old expected-version comparison. Test a committed reopen replay while the deal is already in negotiation: the same currently authorized actor receives the stored result, with one event/history/audit entry. Revocation can deny receipt access without proving that an earlier unconfirmed attempt did not commit.

- [ ] **Implement mutation construction** inside DealWorkflowService.ts with `buildMutation(state, actor, command, now, digest, auditBuilder): Mutation`: use Task 1's stage validation; stage patch appends `{ stage: toStage, enteredAt: now, commandId }`, sets stage/updatedAt/version/lastActivity/activityCount; edits emit a Change for each actual accepted value/assignee change; attestations replace one coded item in the existing dossier array, using server UID/time for verified and removing old verification attribution when pending; archive sets archived=true and appends an archive event. No arbitrary raw patch spread is permitted. No-op commands return `NO_CHANGE` without an event.

```typescript
// Exact stage branch and capacity contract inside buildMutation.
assertStageAllowed(state, actor, command);
const history = [...(state.deal.stageHistory ?? []), {
  stage: command.toStage, enteredAt: now, commandId: command.commandId,
}];
if (history.length > 500) throw new WorkflowError('HISTORY_CAPACITY_REACHED', 409);
const patch = { stage: command.toStage, stageHistory: history, updatedAt: now,
  workflowVersion: state.deal.workflowVersion + 1, lastActivity: now,
  activityCount: (state.deal.activityCount ?? 0) + 1 };
if (new TextEncoder().encode(JSON.stringify({ ...state.deal, ...patch })).length > 512 * 1024)
  throw new WorkflowError('DOCUMENT_CAPACITY_REACHED', 409);
const event = { id: command.commandId, dealId: state.deal.id, tenantId: state.deal.tenantId,
  actorUid: actor.uid, actorRole: actor.role, kind: 'stage' as const, occurredAt: now,
  version: patch.workflowVersion, changes: [{ field: 'stage', before: state.deal.stage, after: command.toStage }],
  ...(command.reason ? { reason: command.reason.trim() } : {}) };
const result = { dealId: state.deal.id, version: patch.workflowVersion, eventId: event.id, stage: command.toStage };
return { dealId: state.deal.id, commandId: command.commandId, patch, event,
  receipt: { actorUid: actor.uid, digest, result },
  ...(requiredAudit ? { audit: auditBuilder(event, actor) } : {}) };
```

Define `requiredAudit` exactly as in execute before constructing the mutation. Every branch applies the same version/count/size guards, and reports only actual changed fields. An empty/unchanged edit is rejected before counting activity. Required audit's ID is derived from command/deal/actor scope, not a fresh UUID on every callback.

- [ ] **Run GREEN:** same service command; add stale-version, concurrent same-version winner, changed ID content, revoked actor before replay, owner/admin/peer edit, invalid assignment, pending-to-verified and verified-to-pending attribution, no-op, archive, 499/500/501 history and byte-budget boundary tests. Inject repeated callbacks before commit and fail commit to prove no partial maps; Task 3 must independently prove real Firestore semantics.

## Task 3: Implement the Firestore transaction and required audit adapter

**Files:** create FirestoreDealWorkflowStore.ts and scripts/pbi014.firestore.test.ts; minimally modify AuditLogService.ts. **Consumes:** Store/Transaction/Mutation, current Admin Firestore handle and accepted membership authority. **Produces:** atomic Store and pure `buildAuditLogEntry(input: AuditLogInput, options: { id: string; now: string; salt: string }): AuditLogEntry` extraction.

- [ ] **Write RED** adapter integration cases against an explicitly authorized isolated emulator project: two same-version commands, injected transaction retry, required audit write failure, cross-tenant assignment revocation, forged/missing version and replay receipt. Seed only synthetic test data; no live fallback.

```typescript
test('real store never commits a deal without its required audit', async () => {
  await seedTerminalDealAndMemberships(db);
  const before = await db.doc('deals/deal-a').get();
  const service = createServiceWithAuditFailure(db);
  await assert.rejects(service.execute('deal-a', admin, reopen));
  assert.deepEqual((await db.doc('deals/deal-a').get()).data(), before.data());
  assert.equal((await db.collection('deals/deal-a/activity').get()).size, 0);
  assert.equal((await db.collection('deals/deal-a/commandReceipts').get()).size, 0);
});
```

`seedTerminalDealAndMemberships(db)` uses the explicit terminal fixture from Task 2 plus the accepted server-controlled membership records. `createServiceWithAuditFailure(db)` uses the actual adapter and injects a synchronous failure before its final transaction write set, not an unrelated mock service. Test-file setup must fail if emulator host or demo project is absent.

- [ ] **Run RED:** `npx tsx --test scripts/pbi014.firestore.test.ts` only after emulator scope is authorized and confirmed. An absent emulator is BLOCKED, never a passing skip.
- [ ] **Implement all reads before writes**, using transaction `create` for immutable records:

```typescript
return db.runTransaction(async native => body({
  readDeal: async id => decodeSnapshot((await native.get(db.doc('deals/' + id))).data(), id),
  readReceipt: async (id, commandId) => {
    const snap = await native.get(db.doc('deals/' + id + '/commandReceipts/' + commandId));
    return snap.exists ? snap.data() as Receipt : null;
  },
  readMemberships: async uids => {
    const refs = uids.map(uid => membershipRef(db, uid));
    const snaps = refs.length ? await native.getAll(...refs) : [];
    return snaps.map((snap, i) => decodeMembership(snaps[i].data(), uids[i]));
  },
  write: mutation => {
    const root = 'deals/' + mutation.dealId;
    native.update(db.doc(root), mutation.patch);
    native.create(db.doc(root + '/activity/' + mutation.commandId), mutation.event);
    native.create(db.doc(root + '/commandReceipts/' + mutation.commandId), mutation.receipt);
    if (mutation.audit) native.create(auditRef(db, mutation.audit), mutation.audit);
  },
}));
```

`decodeSnapshot(data, id): Snapshot` rejects missing document, missing/empty authoritative tenant or owner, unknown canonical stage, unsafe/nonnegative-integer version failures, malformed history or independently unsafe payload structure. It extracts `evidenceDossier.dueDiligenceChecklist` without matching display titles or normalizing unknown stages to lead. An absent checklist becomes an empty normalized view only; missing/duplicate codes and absent attestations remain visible to Task 1's target-specific gate without fabricated or persisted backfills. They do not independently reject mark-lost or a permitted earlier-target move. `membershipRef`/`decodeMembership` use only the accepted authority from Task 0; if it requires Auth verification, that external work occurs before the transaction and its race limitation must be explicitly resolved. Do not write a users-profile guess while this gate is open. `auditRef` maps existing `scope` to `/tenants/{tenantId}/auditLogs/{id}` or `/__platform__/superadmin/auditLogs/{id}`, not a new audit collection.

- [ ] **Extract audit construction without weakening existing behavior:** reuse `redactAuditMetadata`, `hashIpAddress`, AuditLogInput/Entry and scope validation; add a deterministic action-compatible event input for workflow commands if accepted. The service's required path uses the pure builder plus transaction create; never call logEvent's catch-and-return path. Existing non-workflow callers retain their contract and regression tests.
- [ ] **Run GREEN:** actual emulator reads prove unchanged state on all failure cases; retry records contain one event/receipt/audit and history entry. Run existing `scripts/pbi018.audit_logging.test.ts` only under separately authorized test scope; a passing in-memory suite is not emulator authorization evidence.

## Task 4: Define authenticated API contracts and block client bypass

**Files:** create dealCommandSchema.ts and scripts/pbi014.api.test.ts / scripts/pbi014.rules.test.ts; modify server.ts, firestore.rules and indexes in separately authorized execution. **Consumes:** execute, accepted commercial/lifecycle policy, req.auth.identity. **Produces:** create/stage/edit/attestation/bulk routes and denied client workflow writes.

- [ ] **Write RED** real handler tests with injected identity/store: guest 401; missing tenant; peer ordinary stage; tenant-admin peer reopen; cross-tenant opaque unavailable; body actor/owner/tenant/history/stage in generic patch; unknown action; reused ID; unsafe value; duplicate assignee; batch 26; timeout/unavailable result.

```typescript
test('a generic edit cannot smuggle a stage or tenant change', () => {
  assert.throws(() => parseEditBody({ commandId: 'cmd-a', expectedVersion: 0,
    patch: { value: 200, stage: 'closed', tenantId: 'tenant-b' } }), { code: 'INVALID_COMMAND' });
});
test('mixed batch results preserve per-deal outcomes', async () => {
  const response = await invokeBatchHandler({ actor: owner, commands: [validMove, invalidSkip] });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.results.map(item => item.ok), [true, false]);
  assert.equal(response.body.results[1].code, 'INVALID_STAGE_TRANSITION');
});
```

`parseEditBody(value: unknown): EditCommand` is produced by the schema file. `invokeBatchHandler` exercises the registered handler adapter with synthetic req/res and injected service, not a source-pattern search; validMove and invalidSkip are independently specified Task 1 fixtures for different deal IDs.

- [ ] **Run RED:** `npx tsx --test scripts/pbi014.api.test.ts`.
- [ ] **Implement strict schema/handler contracts:** safe command ID (`^[A-Za-z0-9_-]{1,80}$`), safe nonnegative integer expectedVersion; finite value with at most two decimals and safe cent magnitude; assigned UID set capped at 50, normalized unique/sorted; bounded notes/tags/reason (reason max 2,000 chars). Reject extra keys and protected fields. Use existing validation packages/patterns after dependency inspection; do not add a package to make this step convenient.

```typescript
// Route shape in server.ts; identity conversion occurs only after requireAuth.
app.post('/api/deals/:id/stage', requireAuth(), async (req, res) => {
  try {
    const command = parseStageBody(req.body);
    const actor = actorFromVerifiedIdentity((req as AuthedRequest).auth.identity);
    const result = await workflow.execute(parseDealId(req.params.id), actor, command);
    res.status(200).json({ result });
  } catch (error) { sendWorkflowError(res, error); }
});
```

`parseStageBody(value): StageCommand`, `parseDealId(value): string`, `actorFromVerifiedIdentity(identity): Actor` and `sendWorkflowError(res,error): void` are adapter functions in dealCommandSchema.ts/server.ts. Error response is `{ code, message, outcome: 'rejected' | 'unknown', traceId? }`; safe messages map codes to user recovery, unknown errors return `STORE_UNAVAILABLE`/503 without stacks. Mark rejection only when the handler/store confirms this attempt did not commit; a deadline, disconnected response or uncertain commit acknowledgement yields outcome unknown. HTTP status alone is not commit evidence. Request body never supplies actor or tenant authority. Set bounded request deadlines and disable automatic retry with a different command ID.

Create route accepts allowlisted canonical deal/dossier fields, forces `lead`, owner/tenant/version 0 and pending mandatory requirements, ignores no supplied privileged fields (reject them), and creates a nonexisting deal plus creation receipt/activity atomically. Client verification status never becomes server-attested creation metadata. Any create quota must be the separately accepted atomic deal quota, not export usage. Archive is proposed instead of hard delete and must be accepted before exposing that route.

Bulk route accepts at most 25 `{ dealId, command }` items, unique deal IDs, stage commands only. Pre-validate request shape/authentication; execute per-deal transactions with a bounded worker pool (proposed concurrency 5), collect each result/error in request order, and return 200 with explicit per-item outcomes. No fire-and-forget forEach or count-as-success before await. A failed deal never rolls back a different committed deal.

Use distinct per-item outcomes `accepted`, `rejected` and `unknown`. If the batch response itself is lost, unacknowledged items remain unknown even if the server committed some of them. Preserve each original command ID/payload for authorized replay; a later access denial must not be presented as proof that the original attempt failed.

- [ ] **Write and run actual client-rules tests** using `@firebase/rules-unit-testing` only if installed or separately approved. SDK/schema imports are part of the future test file:

```typescript
const ownerDb = env.authenticatedContext('owner-a', { tenantId: 'tenant-a', role: 'standard_user' }).firestore();
await assertSucceeds(getDoc(doc(ownerDb, 'deals/deal-a')));
await assertFails(updateDoc(doc(ownerDb, 'deals/deal-a'), { stage: 'closed' }));
await assertFails(setDoc(doc(ownerDb, 'deals/deal-a/activity/forged'), { actorUid: 'owner-a' }));
await assertFails(deleteDoc(doc(ownerDb, 'deals/deal-a')));
```

Configure the explicit isolated emulator project and load the actual worktree rules, with synthetic seeding under rules-disabled test setup; this is test fixture setup, not bypassing product login. Test unauthenticated/owner/peer/admin/platform clients, protected field replacement, creation, delete/recreate, activity/receipt mutation and cross-tenant queries. Proposed safest client rule is no deal writes at all, with server routes carrying existing legitimate edits; preserve same-tenant reads. If allowing harmless client patches instead, define a complete field allowlist and prove no nested workflow field can change. Never allow authenticated clients to create activity themselves.

- [ ] **Run GREEN:** API tests plus `npx tsx --test scripts/pbi014.rules.test.ts` against the authorized emulator. Inspect required tenantId/updatedAt and activity created/version indexes; emulator success does not certify production index deployment. Record operational index verification separately.

## Task 5: Route every existing UI action and make failures truthful

**Files:** modify useDeals.ts, DealsPage.tsx, AddDealDialog.tsx, KanbanBoard.tsx and DealDossierDrawer.tsx; browser spec. **Consumes:** command routes/results and accepted create/archive behavior. **Produces:** one command client and monotonic reconciliation.

- [ ] **Write RED browser cases** for drag, selector, dossier stage callback, creation stage, checklist, value/assignment and bulk failure. Use real authorized login or an explicitly approved emulator journey; do not inject product auth state.

```typescript
test('denied adjacent gate rolls back and never announces success', async ({ page }) => {
  await page.goto('/app/deals');
  await page.getByRole('button', { name: 'Change stage for Deal A' }).click();
  await page.getByRole('menuitem', { name: 'Due Diligence' }).click();
  await expect(page.getByText('Complete the required checklist items.')).toBeVisible();
  await expect(page.getByTestId('deal-a-stage')).toHaveText('Site Analysis');
  await expect(page.getByText('Deal stage updated.')).toHaveCount(0);
});
```

These labels/test IDs are proposed accessibility/test contracts to add to existing controls, not selectors claimed to exist. Seed a site-analysis synthetic deal missing title attestation, and confirm that the server/rules rejection path is real. Separately test a real successful command whose response is dropped after commit: the client shows reconciliation pending, replays the same command ID/payload, obtains the stored receipt result and observes exactly one version/history/activity/audit change. Include mixed bulk and later permission revocation; a generic pre-request network failure alone does not prove the after-commit case.

- [ ] **Run RED:** `npx playwright test e2e-verification/pbi014.deals-workflow.spec.ts` under approved harness/config; missing login/emulator is BLOCKED.
- [ ] **Implement the shared command client** in useDeals.ts; create one ID per user intent, preserve it across transport retries, retain persisted record for confirmed-rejection rollback, propagate typed outcomes, and let only one UI layer produce a success toast:

```typescript
const commandId = crypto.randomUUID();
const before = currentDeal;
const command = { commandId, expectedVersion: before.workflowVersion,
  kind: 'stage' as const, action: 'move' as const, toStage };
setPending(commandId, true);
applyOptimisticStage(id, toStage);
let result: Result;
try {
  ({ result } = await sendStageCommand(id, command));
} catch (error) {
  if (error instanceof ConfirmedCommandRejection) {
    restorePersistedDeal(id, before);
    setPending(commandId, false);
  } else {
    retainUnconfirmedCommand(id, command);
  }
  throw error;
}
setPending(commandId, false);
if (result.version >= latestPersistedVersion(id)) await refreshDeal(id).catch(showReadRecovery);
return result;
```

`sendStageCommand(id, command): Promise<{result:Result}>` uses existing API base URL and ID-token handling; client identity is not sent as authority. The proposed client error class `ConfirmedCommandRejection extends Error` is constructed only from a valid server envelope confirming this attempt did not commit. Network/timeout/malformed responses and server outcome unknown remain unconfirmed. `setPending`, `applyOptimisticStage`, `latestPersistedVersion`, `refreshDeal`, and `restorePersistedDeal` are local helpers in useDeals.ts with per-deal version/pending maps. `retainUnconfirmedCommand(id, command): void` retains the immutable payload/ID and a reconciliation-pending state; `showReadRecovery(error): void` reports a failed refresh without undoing an acknowledged command. Do not restore `before` over a newer listener version: restoration reads the newest persisted snapshot held by the hook, using before only when its version is still current. Authenticated session storage is not updated as if an unconfirmed write succeeded. Demo mode remains explicitly labeled and does not enter authenticated commands/totals.

Reconcile unknown outcomes through an authorized identical replay that returns the immutable receipt result, or authoritative evidence tied to that same command ID. A newer version alone does not prove this command succeeded. Refresh may update visible state while the command outcome stays unknown. Retry/reconnect uses the retained ID/payload; only proof of the original outcome clears that pending outcome. A newly rejected replay after revocation reports current access failure without declaring the original attempt rejected. Unknown items never announce definitive success/failure or roll back from an old snapshot.

The hook's command serializer must omit internal `kind` when parseStageBody derives it from the route, or the strict route schema must explicitly accept it; select one wire shape and use the spec's route-derived shape consistently. Creation forces lead; dossier status changes use the coded attestation endpoint rather than generic evidenceDossier patch; generic edit excludes stage/checklist/owner/tenant/history. Bulk uses one server call and reconciles each result; never repeat the current non-awaited per-card loop.

- [ ] **Run GREEN:** verify Loading/Success/Empty/Error/Unauthorized/Forbidden/Offline/Slow network/Retry/Partial failure, concurrent response order, keyboard alternatives, focus restoration and announcements. A checklist displayed as verified remains labeled as analyst-attested evidence.

## Task 6: Add bounded tenant board and immutable activity views

**Files:** modify useDeals.ts; create useDealActivity.ts and DealActivityFeed.tsx; integrate dossier/board activity; indexes and browser tests. **Consumes:** accepted tenant visibility and immutable Event. **Produces:** `useDealActivity(dealId): { events, loading, error, loadMore, hasMore }`, monotonic live deal page.

- [ ] **Write RED two-session and cross-tenant cases:** owner moves, peer sees board/activity once, another tenant sees neither; an earlier replay response cannot regress the visible version. Same-timestamp events retain deterministic cursor order.

```typescript
const dealQuery = query(collection(db, 'deals'), where('tenantId', '==', tenantId),
  orderBy('updatedAt', 'desc'), orderBy(documentId(), 'desc'), limit(50));
const activityQuery = query(collection(db, 'deals', dealId, 'activity'),
  orderBy('version', 'desc'), orderBy(documentId(), 'desc'), limit(50));
const stop = onSnapshot(activityQuery, snapshot => {
  setEvents(snapshot.docs.map(item => item.data() as Event));
}, error => setError(toSafeReadError(error)));
```

- [ ] **Implement subscription cleanup on tenant/deal changes:** clear prior tenant records before subscribing, verify parent deal visibility before feed subscription, merge events by immutable ID, and paginate `startAfter(lastDocument)` under the same ordering. Do not mix owner-only results with tenant results or session fixtures. Honor archived visibility decided in Task 0 without hiding records before a server acknowledgement.
- [ ] **Run GREEN:** two authenticated sessions and a separate tenant; activity pagination fixture over 100 events, listener teardown on tenant switch, offline reconnect and empty/feed error states. Measure commit-to-peer-visible latency for 30 synthetic operations in a recorded controlled environment and report median/p95 against the proposed <1,000ms target; do not treat it as proven production latency.

## Task 7: Compatibility, security and release review

**Files:** future affected headers/docs; approved test artifacts and handoff. **Consumes:** Tasks 1-6 results and accepted gates. **Produces:** bounded PASS/BLOCKED/NOT RUN evidence, no automatic release.

- [ ] Confirm every stage/value/assignment/checklist/create/archive path uses the server contract; search direct Firestore mutations and generic spreads, then inspect each hit. Source search complements behavior tests, not replaces them.
- [ ] Run the complete new policy/service/API suites, rules and adapter emulator tests, browser journeys, and applicable repository quality/security/governance gates under explicit execution permission. Existing `test:quality` does not replace the new behavior tests. No npm test or invented test script.
- [ ] Verify source headers, docs synchronization, actual query indexes, history boundaries, required audit transaction behavior, membership revocation, old-client compatibility and rollback barrier. No legacy transformation or live deployment without separate scoped approval.
- [ ] Review `git status`, explicit-path diff and generated artifacts; preserve concurrent work, stage/commit/push only if separately authorized. Record verification tails and current limitations. Update feature maturity only from demonstrated requirements; never close RES-013 using engineering tests.

## Requirements to proof

| Requirement | Acceptance | Tasks / future proof |
|---|---|---|
| PRD-FR-012, FLOW-008, FR-COLL-002/006 | AC-014-01/04 | Task 1 graph and authority; Task 2/3 atomic close/reopen; Task 5 browser paths. |
| FR-COLL-001/008, TRD-SEC-003, DB-CON-004 | AC-014-02/08 | Task 3 membership/tenant reads; Task 4 actual API and client-rules denials; Task 6 two-tenant visibility. |
| FR-COLL-003, QDR-023/024 | AC-014-03/04 | Tasks 1/3 missing/duplicate/waived/custom target gate and decoder-preserved mark-lost/earlier-target exemptions; Task 4 protected checklist fields; Task 5 attestation UX. |
| FR-COLL-005/007, DB-ENT-016 | AC-014-05/06 | Task 2 replay/version/field changes and committed reopen replay without eligibility recheck; Task 3 transactional event/receipt/required audit. |
| FR-COLL-002, reliability/accessibility | AC-014-07/09 | Task 4 distinct accepted/rejected/unknown bulk results; Task 5 after-commit lost-response recovery with the same command ID, all UI states/focus/keyboard and confirmed-rejection rollback; Task 6 monotonic listeners. |
| FR-COLL-009, compatibility/capacity | AC-014-10 | Task 0 accepted legacy/capacity decisions; Task 2/3 rejection preserving data; Task 7 compatibility/rollback. |
| FR-COLL-004 memo | Separate existing-feature scope | Not implemented or certified by PBI-014; no PDF/rates changes in this plan. |
| Commercial/retention | DoR / MS-08 | Task 0 owner policy and RES-013/RES-017 disposition, not a fabricated paywall or research PASS. |

## Planning validation and handoff

Documentation approval QDR-025 permits this conditional plan and its linked amendments only. Runtime commands above are future instructions; none was executed in this documentation assignment. Post-edit link/scope/structure/traceability review is reported by the coordinator; the independently challenged dossier was a design review, not independent code verification. Existing unrelated instruction drift, historical tariff claims and unrelated anchor advisories are not repaired under this scope.

Next safe execution action is **Task 0**, not product coding. A future executor must resolve acceptance gates, inspect current state and obtain implementation authorization. No execution-method question or automatic coding transition is implied by saving this document.
