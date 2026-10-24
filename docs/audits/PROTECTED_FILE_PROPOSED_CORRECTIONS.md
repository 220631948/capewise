<!--
FILE: docs/audits/PROTECTED_FILE_PROPOSED_CORRECTIONS.md
PURPOSE: Holds diff-ready corrections to protected governance and specification surfaces that the documentation audit is not authorized to edit. Every block is a PROPOSAL awaiting its owner; nothing in this file has been applied.
LAST-VERIFIED: 2026-10-14
AUTHORITY: Low (Proposal Queue — explicitly NOT applied policy)
CHANGE NOTES:
  - 2026-10-14 (PERMITWISE-DOC-AUDIT): created. Seven proposals, each with the command that proves it. Protected surfaces (AGENTS.md, nested AGENTS.md, ADRs, specification and portfolio documents, planning index) were left byte-for-byte untouched by this pass.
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

## Applying any of these

Each block needs its owner's explicit approval; §17 requires showing the diff and enumerating newly-introduced behavioural rules before a protected surface changes, and §11's gates must run afterwards (`npm run docs:links`, `npm run governance:gate`). None of them authorizes a code change; PC-02's subject matter is closed by `PBI-036`, not by editing the ADR.
