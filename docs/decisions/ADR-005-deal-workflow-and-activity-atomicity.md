<!--
FILE: docs/decisions/ADR-005-deal-workflow-and-activity-atomicity.md
PURPOSE: Proposed PBI-014 command, authorization, atomic activity and compatibility architecture; records acceptance gates.
LAST-VERIFIED: 2026-10-13 (source inspection at 39a7878; no implementation tests)
CHANGE NOTES: 2026-10-13: created within the owner-approved 16-file documentation scope; clarified checklist exemptions, replay authority and unknown-response recovery after review. Architecture was not accepted.
-->

# ADR-005: Deal workflow and activity atomicity

- **Status:** Proposed
- **Decision date:** Not accepted; proposal dated 2026-10-13.
- **Owners:** PLATFORM for architecture, PO/GTM for commercial/research disposition, QA/SEC for proof.
- **Related specification:** [FEAT-COLL-001](../features/collaboration/FEAT-COLL-001-deals-pipeline-crm.md).
- **Plan:** [PBI-014 conditional implementation plan](../plans/2026-10-13-pbi-014-deals-stage-validation-and-team-activity.md).
- **Approved policies:** [QDR-019..025](../engineering/DECISION-RECORDS.md#qdr-019--pbi-014-planning-selection).
- **Identity authority:** [ADR-001 identity and tenancy](ADR-001-identity-and-tenancy.md); this proposal does not supersede it.
- **Effective implementation commit:** None. `39a7878` is the inspected source baseline, not an implementation of this ADR.

## Context

`useDeals.ts:153-224` creates/updates records directly, accepts a generic patch, defaults missing tenant to `tenant_companya`, and applies local changes after persistence failure. `firestore.rules:337-342` allows same-tenant reads and broad owner/admin updates. `domain.ts:346-357,447-485` supplies ten stages, value, assignees and optional history, but no required workflow version. `AddDealDialog.tsx:201-249` creates gap-only checklist items with timestamp IDs. The tracked specification requires stage/value/assignee activity and checklist gates; the now-superseded brief omitted both parts.

`AuditLogService.ts:298-309` catches store errors and returns the constructed entry. It cannot establish required audit persistence for a privileged workflow command. No application, emulator, or browser test was run in this planning assignment.

## Decision drivers

- Enforce the owner's stage/checklist/access decisions at every mutation path.
- Make a successful response evidence of a complete persisted workflow operation.
- Preserve tenant boundaries and existing history without guessing legacy data.
- Keep the current React/Vite, Express and Firestore architecture and avoid duplicate policy logic.
- Make concurrency, retries, denial and UI recovery independently testable.

## Considered options

| Option | Benefits | Costs / risks | Disposition |
|---|---|---|---|
| Client workflow plus stronger rules | Small server change; offline SDK behavior | Complex multi-document gates; direct mutation paths and required audit remain difficult to reconcile | Not recommended. |
| Express command service plus atomic Firestore store | One policy, version checks, consistent activity and required audit; injectable tests | Requires all workflow clients to migrate together, separate server authorization, and explicit compatibility decisions | Recommended, **Proposed**. |
| Cloud Functions workflow or PostgreSQL migration | Alternative server boundary/store | Introduces a new delivery path or data migration unrelated to the current Firestore deal path | Defer. |

## Decision proposal

Use a pure workflow policy and `DealWorkflowService` with an injectable atomic store. Keep route registration in `server.ts`. The plan defines exact types and test cycles; all future file paths and endpoints are proposals.

1. Authenticate through existing `req.auth.identity`; actor/tenant authority never comes from a command body. For a platform administrator, use an explicit target deal/tenant and audit the operation.
2. Read the deal and authorize current tenant visibility and permission for the requested subaction before revealing a receipt. This permission check does not repeat transition eligibility: an identical committed reopen may replay after the deal has left its terminal stage. Read the receipt before comparing the caller's old version or evaluating fresh-command eligibility.
3. Bind command ID to actor UID, deal ID, command type and canonical digest of validated content including expected version. Identical authorized replay returns its immutable stored result, even if the current version has advanced. Reusing an ID with changed content returns `COMMAND_ID_REUSED` without mutation. Role/membership revocation may deny a replay; idempotency is not an authorization bypass.
4. For a new command, compare `expectedVersion`, validate policy and current required data, and create its immutable receipt/event with a deterministic server path. Increment the version once.
5. Commit deal update, append-only stage history for stage changes, activity, receipt and required privileged audit together. Required audit failure aborts the entire command. Keep external notifications, UUID generation, authentication calls and other external side effects outside transaction callbacks. Capture timestamp/IDs once per command attempt; a stored result determines replay output.
6. Preserve same-tenant reads. Deny client writes to workflow fields, activity, receipts and audit. Route creation/deletion through the same lifecycle contract so replacement cannot erase the trail.
7. Use bounded live subscriptions and immutable activity pagination. Distinguish accepted, confirmed rejected and unknown outcomes. A lost/timeout/disconnected response may follow a committed transaction: retain its command ID/payload, reconcile through authorized identical replay or authoritative evidence tied to that ID, and never infer failure or restore an old snapshot from transport failure alone. Bulk preserves unknown items separately. Later replay denial after revocation does not prove the original attempt failed. No authenticated local/demo fallback on failure.

Firestore's [transaction contract](https://firebase.google.com/docs/firestore/manage-data/transactions) supports all-or-nothing writes and callback retries. [Server libraries bypass client Security Rules](https://firebase.google.com/docs/firestore/security/rules-query), so rules tests cannot prove API authorization. These facts support the proposed boundary; they do not establish that it is implemented.

## Invariants and security implications

**Already approved policy:** ten stages; adjacent active moves plus under-contract close; explicit mark-lost; terminal reopen to negotiation by tenant/platform admin with a trimmed reason of at least 10 characters; owner-only ordinary stage changes; same-tenant reads; mandatory zoning/rates/title verification and applicable required checklist verification at due diligence/later targets/reopen; no waivers. Mark-lost and targets before due diligence do not require that gate. Attestation is not statutory proof.

**Proposed command authority:**

| Command | Proposed authority | Unsettled architectural implication |
|---|---|---|
| Create lead | Authenticated tenant member; platform action explicit/audited | Commercial quota and lifecycle acceptance required. |
| Ordinary stage move / lost | Owner in the stored tenant; explicit audited platform action | Admin who is not owner has no ordinary stage permission. |
| Reopen | Same-tenant admin or platform admin, approved gate/reason | Required audit participates in transaction. |
| Value / assignee / ordinary notes/tags | Owner or same-tenant admin; platform actions audited | Explicit acceptance required; preserve current authority rather than assign permission from `assignedTo`. |
| Checklist status | Owner, including on terminal records so legacy review can finish | Admin attestation on behalf of another owner is not implicitly allowed. |
| Requirement metadata | Server-defined mandatory codes; required items cannot be removed/reclassified through a generic patch | Additional requirement lifecycle needs owner acceptance before execution. |
| Archive | Owner or explicitly authorized platform action, persisted receipt and event | Recommended instead of hard delete; must be accepted before replacing existing deletion UX. |

Existing `stageHistory` is preserved as an append-only compatibility projection. New stage entries carry target stage, entered time and command ID; do not mutate an earlier entry's exit time to derive duration. Immutable activity is the canonical command/event record after cutover; legacy history is explicitly historical, not reconstructed event evidence. Value/assignee changes do not append a stage entry.

## Open acceptance gates

All gates below must have an explicit outcome before Task 1 starts. Documentation approval alone closes none of them.

| Gate | Recommendation / required decision | Completion evidence |
|---|---|---|
| Architecture acceptance | Accept this ADR only after evaluating authority, archive behavior, requirement lifecycle, version initialization and capacity rules | Owner decision dated in this ADR and QDR/decision register; separately authorized implementation. |
| Membership consistency | Actor identity continues claims-first resolution. Select a server-controlled assignee membership source, revocation semantics and transaction-consistent read. If Firebase Auth and profile authority conflict, reject/review rather than choose silently | Full-path authority reference and revocation/race tests; a profile-only read must not be presented as atomic Auth-claim verification. |
| Legacy version/data | New records start version 0. Missing authoritative tenant/owner, unknown stage, malformed history and unaccepted missing-version initialization independently require review. Missing/duplicate mandatory checklist codes block gated targets, including reopen; they do not independently block an authorized mark-lost or earlier-target move | Approved compatibility decision and decoder/policy exemption tests; no guessed tenant or generated historical attestations. Migration requires separate authorization. |
| Supplemental requirements | Decide exact-target versus cumulative applicability and who may add/remove/reclassify requirements; generic patches cannot bypass the three mandatory codes | Accepted applicability/authority matrix used by Task 1. QDR-023/024 remain binding. |
| Capacity | Proposed caps: 25 batch items, 50 records per page, 500 stage-history entries and a conservative 512 KiB serialized document budget. Reject capacity exhaustion before writes; preserve all old entries | Accepted constants and boundary/size tests; serialization budget is an application guard, not an exact Firestore storage-size measurement. |
| Lifecycle | Recommend archive flag, immutable archive event and create-with-nonexisting-ID semantics; never client hard delete/recreate | Accepted authority/retention decision and bypass tests. No deletion of historical activity. |
| IMP-012 | Retain, narrow or remove the recorded IMP-016 dependency with source evidence. The deal hook's Firestore-only path is evidence to inspect, not a waiver | Scoped owner-approved spine/dependency disposition. |
| Commercial access | Decide existing availability versus tier restrictions, stable feature key, count/archive semantics and atomic quota behavior | Owner-approved policy. Export quotas are not deal quotas; ENAB-005 cannot be silently waived. |
| Retention/release | RES-013/RES-017 and MS-08 remain open | Research evidence or explicit authorized gate disposition. |

## Rollout and rollback

In a separately authorized execution, implement and verify the server contract, then migrate every authenticated workflow client, then deny legacy client workflow writes. Use an explicit compatibility barrier so an older client receives an actionable failure rather than silently diverging. Deploy/register indexes only with operational authorization. Rollback must preserve denial of forged workflow/audit writes; do not reopen insecure direct writes to make an older client appear functional. Legacy repair/backfill is a separate approved operation with preview and preservation evidence.

## Verification

The [plan](../plans/2026-10-13-pbi-014-deals-stage-validation-and-team-activity.md#requirements-to-proof) maps AC-014-01..10 to policy, atomic-store, API, client-rules emulator and authenticated browser evidence. Test audit failure, repeated transaction callbacks, duplicate command IDs with changed payload, stale version, revoked/mismatched assignee, checklist omission/duplication/waiver, peer/cross-tenant authorization, create/delete bypass, legacy ambiguity and capacity. No runtime PASS is claimed here.

## Consequences and follow-up

The proposal makes workflow failures visible and auditable, but reduces the existing authenticated offline mutation behavior and requires coordinated client/server rollout. Server-only writes require API authorization independent of rules. Two records of stage history require explicit projection/authority rules and bounds. Existing commercial/research and identity contracts remain binding. Reevaluate capacity after measurements; never silently truncate or introduce a new job/migration system to bypass the guard.
