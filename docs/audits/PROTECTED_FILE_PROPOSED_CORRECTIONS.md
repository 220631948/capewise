<!--
FILE: docs/audits/PROTECTED_FILE_PROPOSED_CORRECTIONS.md
PURPOSE: Holds diff-ready corrections to protected governance and specification surfaces that the documentation audit is not authorized to edit. Every block is a PROPOSAL awaiting its owner; nothing in this file has been applied.
LAST-VERIFIED: 2026-10-28 (PC-11 carries a measured prototype result from this date; PC-01..PC-07 not re-verified by this pass; PC-08..PC-10 added with their proof commands run at 2026-10-27)
AUTHORITY: Low (Proposal Queue — explicitly NOT applied policy)
CHANGE NOTES:
  - 2026-10-14 (PERMITWISE-DOC-AUDIT): created. Seven proposals, each with the command that proves it. Protected surfaces (AGENTS.md, nested AGENTS.md, ADRs, specification and portfolio documents, planning index) were left byte-for-byte untouched by this pass.
  - 2026-10-27: added PC-08 (`AGENTS.md` §11 mis-states `test:quality` and presents CI as executing), PC-09 (`FEAT-PERM-003` calls ADR-0025 weights "formally locked and ratified" while the ADR is Proposed, and its `dimensionProvenance` value list is now stale), PC-10 (duplicated `evidence/` segment in a `FILE:` header), PC-11 (Firestore tenant confinement fails when executed). The status-vocabulary collision was **not** re-filed — it is already PC-04. One earlier candidate (a claimed `SPEC-UPDATE-041` ratification sentence) was **discarded**: the cited text is not in that row, and the queue's own rule is that a proposal whose evidence has failed gets discarded rather than applied. Nothing in this file has been applied to a protected surface.
-->

# Protected-File Proposed Corrections — 2026-10-14

**Status of this file: PROPOSED CHANGE.** `AGENTS.md` §17 treats protected governance edits as security-sensitive and the operator gated this batch to *propose-only*, so every block below is written to be reviewed and applied by its owner, not to be applied by an agent. `AGENTS.md` §18.10 is unchanged by anything here.

Read the proof command before the proposal. A proposal whose evidence has since failed must be discarded, not applied.

| # | Target | Owner | Evidence class | Blocking? |
|---|---|---|---|---|
| PC-01 | `AGENTS.md` §5 | Platform/Valuation | E1 grep | No |
| PC-02 | `ADR-0017` annotation | Architecture (Gate 2) | E1 | **Yes — gates `PBI-036`** |
| PC-03 | `03-FEATURE-PORTFOLIO.md` §Domain 13 | Product/Planning | E1 | No |
| PC-04 | `00-PLANNING-INDEX.md` §5 | Planning suite owner | E1 | No |
| PC-05 | `FEAT-PERM-001`..`004` spec level | Specification owner | E1 | No |
| PC-06 | `05-PRODUCT-BACKLOG.md` heading numbers | Planning suite owner | E1 | No |
| PC-07 | `AGENTS.md` §13 tool-count cite drift | Agent-core owner | E1 | No |
| PC-08 | `AGENTS.md` §11 gate list — `test:quality` described as one file and as a CI step | Agent-instructions owner | E1 (see §PC-08 below) | No |
| PC-09 | `FEAT-PERM-003-…md:73` states ADR-0025 weights are "formally locked and ratified" | Spec owner (Gate 2) | E1 | **Yes — gates any claim that the MCDA weights are approved** |
| PC-10 | `docs/specifications/evidence/02-api-server.md:2` malformed `FILE:` path segment | Evidence-pack owner | E1 | No |
| PC-11 | `firestore.rules:141-158` tenant helpers do not enforce confinement | Platform Lead / Security Eng | E1 **and executed** | **Yes — blocks tenancy and paid-release assurance** |

Note on scope: the status-vocabulary collision in `00-PLANNING-INDEX.md` §5 is **already PC-04**
and is not re-filed here. `docs/plans/2026-10-27-spec-spine-reverification-pass.md` §2 records the
same evidence against PC-04 rather than opening a competing item (§19.14 duties 8 and 9).

---

## PC-01 — `AGENTS.md` §5 names "planning services" as a hardcoded-rate location; it is not one

**Proof**
```bash
grep -rn "0\.0061\|0\.0063\|0\.0065\|0\.0122\|0\.0126\|0\.0130" src/services/planning/ src/services/permitwise/ ; echo "exit=$?"   # no matches → exit 1
grep -rn "coctFY2025\|computeValuationMatrix\|SpatialComputationService" src/services/planning/ src/services/permitwise/          # no matches
```

**Current text (§5, disclosed-debt bullet):** the clause reads *"Current hardcoded factors occur in UI, planning services and SQL"*, followed by a link labelled "verification matrix" pointing at `docs/audits/IMPLEMENTATION_VERIFICATION_MATRIX.md` (link form omitted here on purpose — this file sits in that same directory, so reproducing the root-relative path would create a broken link).

**Change required:** delete the words `, planning services` from the clause "Current hardcoded factors occur in UI, planning services and SQL" in root `AGENTS.md` §5 (Disclosed debt bullet). Nothing else in that bullet changes — its existing link to `docs/audits/IMPLEMENTATION_VERIFICATION_MATRIX.md` stays as written there. Reproducing the sentence inside this file would create a second, wrongly-rooted link, which `npm run docs:links` correctly rejects.

**Why this matters rather than being cosmetic:** §5 is the P0 trust rule every agent reads before touching valuation math. Naming a clean subsystem tells the next agent that planning services are a known violation site, which invites a "while I'm here" refactor of code that is already compliant — the opportunistic-change class §9's scope discipline forbids.

**Note:** the sibling `AUDIT-2026-10` pass already corrected two *other* §1/§3 entries in `AGENTS.md` during this same batch; §5 is untouched by that pass. Applying this now conflicts with nothing.

---

## PC-02 — `ADR-0017` states an authorization guarantee the code does not provide

**Do not** change the ADR's `Status: Proposed (Gate 2 Pending)` line — a documentation pass cannot ratify a decision (§17, §19.14 duty 7). The proposal is an **annotation**, so that an agent reading the ADR before implementing does not conclude the guard already exists.

**Proof**
```bash
grep -n "TenantAuthGuard" server.ts        # no match — the mandated guard is not implemented
sed -n '7021,7026p' server.ts              # POST departure-eval: planningLimiter only
grep -n "verifyToken\|adminApp" src/services/permitwise/DepartureDeltaService.ts   # interface only (:493,:494)
```

**Proposed block, to append under the ADR's Consequences section (clearly dated, decision text untouched):**
> **Implementation status annotation (2026-10-14, E1 static inspection at `5eab8fc`):** the `RequireAuth` + `TenantAuthGuard` boundary this decision mandates for `/api/permitwise/*` is **not present in code**. `TenantAuthGuard` occurs nowhere in `server.ts`. Consequences for anyone implementing: authorization parity is `PBI-036`/`ENAB-023`, tracked at `RISK-011` and `R-SEC-09`. This annotation records a gap; it does not approve, reject, or amend this decision.

**Related open question for the same owner:** whether the departure surface should be authentication-only or entitlement-gated. `docs/audits/PERMITWISE_EVIDENCE_DOSSIER.md` §3 and the plan's §6.1 both wait on this answer.

---

## PC-03 — `03-FEATURE-PORTFOLIO.md` names three endpoints that do not exist

**Proof**
```bash
grep -n "permitwise" docs/planning/03-FEATURE-PORTFOLIO.md   # :369 :383 :397
grep -n "app\.\(get\|post\).*permitwise" server.ts           # only :7010, :7021
```

| Portfolio line | Claims | Registered |
|---|---|---|
| `:369` | `POST /api/permitwise/feasibility/screen` | no such route |
| `:383` | `POST /api/permitwise/departures/evaluate` | no such route |
| `:397` | `POST /api/permitwise/assembly/evaluate` | no such route |
| actual | — | `GET /api/permitwise/parcels/:sg26/zoning-feasibility` (`server.ts:7010`), `POST /api/permitwise/parcels/:sg26/departure-eval` (`:7021`) |

**Proposed replacement lines**
- `:369` → "Express endpoint `GET /api/permitwise/parcels/:sg26/zoning-feasibility` (`server.ts:7010`) evaluating an SG26 parcel against the DMS 2015 zoning matrix, with guest-tiered primary-use output. `POST /api/permitwise/feasibility/screen` is **not implemented**; consent triggers resolve client-side via `matchLandUseIntent` (`dms2015RulesMatrix.ts:842`), which does not satisfy the server-side rule in `ADR-0017`."
- `:383` → "Express endpoint `POST /api/permitwise/parcels/:sg26/departure-eval` (`server.ts:7021`) evaluating the proposed envelope against DMS thresholds and applying the deterministic hard-blocker cap. **Currently unauthenticated — see `R-SEC-09`/`RISK-011`.**"
- `:397` → "Assembly evaluation is **PLANNED, not implemented**: no assembly route or service exists. `PBI-030`/`PBI-031` and `ENAB-020` carry it."

Same defect class the portfolio already carries in `05` §4 (`PBI-026` criteria name the same phantom route, corrected there on 2026-10-14). Ownership note: `R-DOC-05` in `ARCHITECTURE_RISKS.md` already records the finding; the edit itself was outside that pass's approved scope, which is why it sits here.

---

## PC-04 — `00-PLANNING-INDEX.md` §5 registers no `AUD-nnn` family, yet `15` dispatches two

**Proof**
```bash
grep -n "AUD-" docs/planning/00-PLANNING-INDEX.md      # no match
grep -n "AUD-SEC-010\|AUD-ENAB-024" docs/planning/15-NEXT-WORK-QUEUE.md   # §1.B #1 and #2
```

`00-PLANNING-INDEX.md` §5 is the ID-allocation authority and `docs/planning/AGENTS.md` requires new tracked families to be registered. Two options, owner's choice — **do not invent a third register**:
1. Retire the `AUD-` prefixes as duplicate dispatch of work `05` already owns as `PBI-036`/`PBI-037`, leaving `15` §1.B to cite `PBI-` IDs directly (recommended: one ID family, one owner).
2. Register `AUD-nnn` in §5 with an owning document and a reserved band.

Option 1 is recommended because `15` §1.B already parenthesises both rows as "(= `PBI-036`)" / "(re-issued as `PBI-037`)". Two labels for one item is how `CONFLICT-017` happened.

---

## PC-05 — the four PermitWise specifications self-label `LEVEL A (Implementation-Ready)` at 8–11 sections

**Proof**
```bash
for f in docs/features/permitwise/*.md docs/features/planning-zoning/FEAT-PLAN-001*.md; do echo "$(grep -c '^## ' "$f")  $f"; done
# 11 / 8 / 8 / 8 for FEAT-PERM-001..004  vs  38 for the FEAT-PLAN-001 Level A reference
```

`docs/features/planning-zoning/FEAT-PLAN-001…` carries the full 37-section Level A template. `FEAT-PERM-00*` label themselves Level A at a quarter of that depth.

**Proposed correction (either, by the spec owner — not both):** relabel to `LEVEL B (Brief)` where the missing sections are genuinely absent, or author the missing Level A sections. **Do not leave a `LEVEL A (Implementation-Ready)` label on a specification whose acceptance criteria reference routes that do not exist** (PC-03) — an intake agent treats that label as permission to implement from the document.

---

## PC-06 — `05-PRODUCT-BACKLOG.md` has two `## 4.` headings

**Proof:** `grep -n '^## 4\.' docs/planning/05-PRODUCT-BACKLOG.md` → lines 220 and 281.

The second should be `## 5.` (and the following section renumbered). **Not applied here deliberately:** other documents cite "`05` §4" for both regions (e.g. the `CONFLICT-008` crosswalk and this batch's own `SPEC-UPDATE-017`), so a silent renumber would break live citations. Proposed sequence: renumber **and** update every incoming `§4` citation in the same change, verified with `npm run docs:links`.

---

## PC-07 — `AGENTS.md` §13/§15 tool-count guidance vs the drift it warns about

§13 pins the agent-core tool count by citing the registry pointer rather than a number, and §15 records that a literal "15" corrected an earlier "18". The count in prose has already gone stale once, and the sibling pass found two egress-host omissions (`R-OPS-02`). **Proposal:** delete any residual literal tool count from §13's prose and keep only "verify by constructing the registry at runtime" plus the pointer — restated facts rot (§15's own rule).

---

## PC-08 — `AGENTS.md` §11 mis-states `test:quality` as one file and as a CI step

**Proof:** `node -e "console.log(require('./package.json').scripts['test:quality'])"` → `tsx --test` over **8** files. Compare §11's "Testing reality (FACT)" sentence, which renders it as `tsx src/services/planning/capewise-quality.regression.test.ts` — a single file. §11 also states it is "run by CI's `validate` job", and §15's freshness entry repeats the CI framing.

Both halves are stale in the same direction: the command is broader than described, and the CI job that would run it has executed nothing since the runner pool went empty on 2026-10-07 (`runner_id: 0`, no required-check result). A reader following §11 therefore believes a single regression file gates merges in CI, when in fact eight suites gate nothing unless someone runs them locally.

**Proposal:** in §11, cite `package.json` for the suite contents instead of restating the command (restated facts rot — §15's own rule), and qualify the CI sentence as "defines `validate`; no runner allocated since 2026-10-07, so `npm run gates` is the only executing gate set". Add `gates`, `test:authz`, `test:domain`, `test:unit` and `test:rules` to the gate block, and record that `test:rules` currently fails by design. **Not applied here:** `AGENTS.md` is a protected surface (§17) and this pass had no authorization to edit it.

---

## PC-09 — `FEAT-PERM-003` declares ADR-0025 weights "formally locked and ratified"

**Proof:** `grep -n "ratified" docs/features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md` → line 73: *"FR-PERM-003.6 ratified via SPEC-UPDATE-041. The ADR-0025 MCDA weights … are formally locked and ratified"*. Against that, `grep -n "Status:" docs/decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md` → `Proposed (Gate 2 Pending)`, and the register itself records at the `SPEC-UPDATE-025` row: *"ADR-0025 remains Proposed"*.

An agent cannot ratify an ADR by writing a register row or a feature-spec sentence, and `docs/DOCUMENTATION_MAP.md` §4.2 forbids approving a Proposed ADR by citing it. The same sentence is now also stale on a second point: it lists the `dimensionProvenance` value set as `'AUTHORITATIVE' | 'USER_SUPPLIED' | 'DEFAULT_ASSUMPTION'`, while `OpportunityScoringService.ts` now emits `DEMO_FIXTURE` as well (commit `fix(permitwise): wire the cadastre mount and badge synthetic evidence honestly`).

**Proposal:** owner either moves `ADR-0025` to Approved at Gate 2 — in which case the spec sentence becomes true and should cite the decision by full path — or the spec is amended to say the weights are *applied provisionally pending Gate 2*, and `DEMO_FIXTURE` is added to the listed value set. **Blocking:** until this is resolved, no document may claim the scoring model is statistically or contractually approved.

---

## PC-10 — malformed `FILE:` header in the evidence pack the spine cites

**Proof:** `sed -n '2p' docs/specifications/evidence/02-api-server.md` → `FILE: docs/specifications/evidence/evidence/02-api-server.md` — the `evidence/` segment is duplicated, so the header does not name the file it is in.

That pack is the forensic basis the `docs/specifications/` suite cites for API surface claims, and it also still records the pre-removal MCP dev-key branch, so a stale header in it propagates. **Proposal:** correct the `FILE:` value to the real relative path and refresh the pack's `LAST-VERIFIED` note to say it is a 2026-10-07 import rather than current evidence. Protected surface (`docs/specifications/*`), so not applied in this pass.

---

## PC-11 — Firestore rules do not enforce tenant confinement (executed, not inferred)

**Proof:** `npm run test:rules` → `SUMMARY passed=49 failed=3 skipped=4`, exit 1, reproduced in two working trees. Reading `firestore.rules:141-158` confirms the mechanism: `isDocTenantMember()` and `isRequestTenantMatch()` both disjoin the caller's ownership of the document, so ownership alone satisfies *membership*; `/deals` create (`:355`) requires `isRequestOwnerMatch() && isRequestTenantMatch()`, where the second conjunct is already implied by the first — the tenant check is a tautology.

`AGENTS.md` §6 states `standard_user` is "Locked to `tenantId`" and describes rules + `server.ts` + search index as the enforcement triangle. Executed behavior does not match: a tenant-A `standard_user` can create, read and update documents tagged tenant-B.

**Proposal — owner decision required before any rules edit:** (1) decide whether document ownership is ever sufficient for tenant membership; (2) if not, require `resource.data.tenantId == request.auth.token.tenantId` independently of the owner disjuncts in both helpers, and drop the tautological conjunct from the create rule; (3) re-run `npm run test:rules` to 52 pass / 0 fail; (4) only then deploy rules and treat the §6 triangle as evidenced at the rules leg. This is a tenant-isolation boundary change, which §11 gates explicitly — **not** applied here, and `firestore.rules` was deliberately left untouched.

**Prototype executed 2026-10-28, then reverted (measurement, not a landing).** Removing only the two owner disjuncts from `isDocTenantMember()` and `isRequestTenantMatch()` moved the harness from `49 pass / 3 fail` to **`51 pass / 1 fail / 4 skipped`** with **no regression** among the previously passing 49 — so the cross-tenant *create* and *update* vectors close with that change alone.

The surviving failure is a **product question, not a bug**: `allow read` on `/deals` carries its own explicit `isDocOwner()` disjunct (`firestore.rules:354`), so a tenant-A owner can still read a tenant-B-tagged deal. Closing it means deciding whether a document owner may read their own record when it is tagged to another tenant — and `isDocOwner()` appears as a deliberate disjunct in ~25 other rule blocks, so a blanket removal would lock users out of their own data. That is the decision this proposal asks for; two candidate shapes:
- **Narrow:** change only `/deals` (and other tenant-scoped collections holding cross-tenant-assignable records) to require tenant membership for read, keeping owner access for records whose tenant matches the principal.
- **Data-integrity first:** keep rules as-is and instead pin `tenantId` server-side on create (rejecting a client-chosen tenant), so a mismatched document can never be created in the first place; owner-read then stays harmless. This may be cheaper and closes the root cause — the create path accepts a caller-supplied tenant.

---

## Applying any of these

Each block needs its owner's explicit approval; §17 requires showing the diff and enumerating newly-introduced behavioural rules before a protected surface changes, and §11's gates must run afterwards (`npm run docs:links`, `npm run governance:gate`). None of them authorizes a code change; PC-02's subject matter is closed by `PBI-036`, not by editing the ADR.
