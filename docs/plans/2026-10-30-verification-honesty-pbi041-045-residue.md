<!--
FILE: docs/plans/2026-10-30-verification-honesty-pbi041-045-residue.md
PURPOSE: Claim-vs-command audit of the PBI-041..045 "delivered" ledger entries, the orphan-test
         census behind them, and a plan-only remediation ladder for a future authorized pass.
         Records which published test counts are reproducible by a wired command and which are not.
LAST-VERIFIED: 2026-10-30 (every file:line in this file re-read from the working tree at 7ce0d0f on this date)
CHANGE NOTES:
  - 2026-10-30: created. Corrects six figures inherited from the prior audit pass (§A.1 the "§1.F"
    row-set does not exist — the claims are at §1.B `:106-110`; §A.3 `scripts/pbi006.report_sealing
    .test.ts` has never existed on any ref; §D the "five self-contradicting plans" count is three;
    §A.2 `test:quality` 134/134 IS wired and IS reproducible; §G the licence gate exits 0 by default,
    so its positive control needs an undocumented `--fixture` flag; §H the glob-wiring pattern is not
    recorded in `docs/` and `ci.yml:99` runs `test:quality` only). §K OLD-4 records that `docs:links`
    measured EXIT=1 mid-session from a sibling lane's forward reference and EXIT=0 at close-out.
-->

# Verification Honesty — PBI-041..045 Residue

**Plan Status: PLAN MODE — Zero product code changes.**
This artifact *plans* remediation. It authorizes none of it. No `package.json`, `server.ts`, `src/**`,
`scripts/**`, `.github/**`, or `docs/planning/{05,13,14,15}` file was modified to produce it.

---

## Context

- `docs/planning/15-NEXT-WORK-QUEUE.md:69-74` — §1.A `NOW READY` contains exactly one row
  (`PBI-032`), and `:78-82` annotates that same row as "No implementation work remains … **not
  dispatchable**; do not start it again from this queue position." Net effect: **zero dispatchable
  items.**
- The owner authorized a **plan/reconcile-only** session on 2026-10-30. Per `AGENTS.md` §21.1-§21.2
  and `docs/planning/AGENT_TASK_PROTOCOL.md`, queue listing and authored plans are never
  implementation authorization.
- PBI-041..045 sit in §1.B `NEXT` at `:106-110`, each ending "Implementation complete — awaits
  deployment approval." This audit examines whether "complete" is evidenced by anything a command
  can reproduce.

**Working area:** `/home/mr/Desktop/capewise/.qoder/worktrees/verification-honesty`, branch
`verification-honesty`, tip `7ce0d0f`.

---

## A. Verified baseline: claim vs. command

### A.1 Where the claims actually live (correction)

The task brief pointed at "queue §1.E/§1.F". **There is no §1.F in `15-NEXT-WORK-QUEUE.md`.**
Sections are §1.A `NOW READY` (:69), §1.B `NEXT` (:100), §1.C `RESEARCH FIRST` (:118), §1.D
`BLOCKED` (:134), §1.E `RECENTLY COMPLETED` (:155). The PBI-041..045 delivered claims live in
**§1.B rows #2–#6 (`:106-110`)** and in the file's own `CHANGE NOTES` header at **`:7`, `:9`, `:10`**.

### A.2 Claim-vs-command table

Every count below was re-derived by executing the file directly, because no wired command runs it.
"Verdict" answers: *could any wired `package.json` script or CI step reproduce this number today?*

| # | Published claim | Where | Wired command that reproduces it | Verdict | Direct-run result (2026-10-30) |
|---|---|---|---|---|---|
| 1 | `pbi041.licenceGate.test.ts` **6/6 PASS** | `:106`, `:9` | none | **NOT-REPRODUCIBLE-VIA-ANY-WIRED-COMMAND** | `ℹ tests 6 / pass 6 / fail 0` |
| 2 | `pbi042.sealEngineArtifactHash.test.ts` **13/13 PASS** | `:107`, `:9` | none | **NOT-REPRODUCIBLE-VIA-ANY-WIRED-COMMAND** | `ℹ tests 13 / pass 13 / fail 0` |
| 3 | `pbi006.report_sealing.test.ts` **still 10/10** | `:107`, `:167`, and seven places in the pbi-042 plan (Test Harness line, §D step 2, §D DAG node T5, §E dependency row, §F risk row, §G "Test readiness", DoD) | n/a — **file does not exist** | **NOT-REPRODUCIBLE-AT-ALL (file absent)** | cannot run; see §A.3 |
| 4 | `pbi043.energySchema.test.ts` **10/10 PASS** | `:108`, `:9` | none | **NOT-REPRODUCIBLE-VIA-ANY-WIRED-COMMAND** | `ℹ tests 10 / pass 10 / fail 0` |
| 5 | `pbi044.tariffEstimator.test.ts` **21/21 PASS** | `:109`, `:10` | none | **NOT-REPRODUCIBLE-VIA-ANY-WIRED-COMMAND** | `ℹ tests 21 / suites 6 / pass 21 / fail 0` |
| 6 | `pbi045.solarHygiene.test.ts` **14 suites / 30 assertions** | `:110`, `:7` | none | **NOT-REPRODUCIBLE-VIA-ANY-WIRED-COMMAND** | `ℹ tests 30 / suites 14 / pass 30 / fail 0` |
| 7 | `test-phase3.ts` **25/25** | `:110`, `:7` | none (exists at `scripts/test-phase3.ts`, zero refs in `package.json`/CI/hooks) | **NOT-REPRODUCIBLE-VIA-ANY-WIRED-COMMAND** | NOT RUN this session |
| 8 | `npm run test:quality` **134/134** | `:110`, `:7`, `:10`, pbi-044 §"Verification (2026-10-29)", pbi-045 §G DoD + §H.2 | `test:quality` (`package.json:15`), CI `validate` job (`ci.yml:99`) | **REPRODUCIBLE** | see §A.4 |
| 9 | **"Machine-enforced dataset licence gate"** | `:106` title | none — see §C | **NOT-REPRODUCIBLE-VIA-ANY-WIRED-COMMAND** | gate exits **0** by default |
| 10 | Gate "fails on unlicensed fixture (exit 1)" | `:106` | none | REPRODUCIBLE ONLY VIA AN UNDOCUMENTED FLAG | `--fixture …` → exit 1; plain invocation → exit 0 |
| 11 | `pbi032_pbi039.routes.test.ts` 14 contract tests | `AGENTS.md:§15` (2026-10-28 entry) | none | **NOT-REPRODUCIBLE-VIA-ANY-WIRED-COMMAND** | `ℹ tests 14 / pass 14 / fail 0` |

**The headline is narrower and more favorable than the brief assumed.** The counts are *true*. They
are not fabricated. The defect is **wiring**, not truthfulness: nine of the eleven claims above can
only be reproduced by a human who already knows the exact command, and ten of eleven will not
re-run when a regression is introduced. The `test:quality` 134/134 claim — the one the brief
expected to be false — is genuine and reproducible.

### A.3 `pbi006.report_sealing.test.ts` has never existed

```
$ git log --all --oneline -- 'scripts/pbi006.report_sealing.test.ts' | wc -l
0
```

Not deleted, not renamed — **never committed on any ref**. Yet it is cited as passing evidence by
`15-NEXT-WORK-QUEUE.md:167` (§1.E ledger, "10/10 contract tests passed"), `:107` (§1.B PBI-042),
and seven times inside the PBI-042 plan (Test Harness header line, §D step 2, §D DAG node T5, §E
dependency row, §F risk row, §G "Test readiness", and its Definition of Done). PBI-042's §D
verification step 2 (`npx tsx scripts/pbi006.report_sealing.test.ts`) is a command that
fails on execution.

**Mitigating fact (do not over-claim this):** real seal tests do exist and *are* wired —
`scripts/report-seal-engine.test.ts`, `scripts/report-seal-store.test.ts`, and
`scripts/report-seal-verification-routes.test.ts` are all listed in `test:domain`
(`package.json:18`). So seal behavior is not untested; what is absent is the specific artifact the
ledger points at, meaning the §1.E `PBI-006` row and the §1.B `PBI-042` row are unevidenceable as
written and the "10/10" figure has no referent.

### A.4 `npm run test:quality` — VERIFIED RESULT

Command run in the worktree on 2026-10-30:

```
$ npm run test:quality
…
PASS valuation/tariff-estimator-canonical-rates
PASS environmental/solar-panel-no-invented-yield
…
PASS governance/pre-commit-fails-closed-without-typescript

SUMMARY passed=48 failed=0
ℹ tests 134
ℹ suites 4
ℹ pass 134
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 5477.269428
```

Exit code 0. **134/134 is CONFIRMED.**

**Material caveat:** `test:quality` (`package.json:15`) enumerates eleven paths:
`pbi026, pbi027, pbi028, pbi032.feasibility_dossier, pbi032.pdf_generation, pbi032.routes,
FeasibilityDossierExportModal.unit, pbi039.payment_gateway, capewise-quality.regression.test.ts,
memoSpatial.test.ts, ValuationAppealsPage.unit`. **Not one of `pbi041/042/043/044/045` is in the
list.** The 134/134 figure therefore certifies nothing about the five PBI-04x changes, and every
§1.B row that pairs "test:quality 134/134" with its own PBI-04x claim (`:109`, `:110`, and PBI-044
§"Verification (2026-10-29)") invites exactly that misreading.

Two of the PBI-04x *behaviors* are however covered inside the regression suite: check #38
`valuation/tariff-estimator-canonical-rates` (`capewise-quality.regression.test.ts:1044-1051`) and
check #39 `environmental/solar-panel-no-invented-yield` (`:1053+`), both of which PASS above. They
cover only the canonical-rate delegation and the no-invented-yield rule — both by reading component
source text (see §D), not by running `pbi044`/`pbi045`.

---

## B. In scope / out of scope

**In scope (this session):** one new planning artifact (this file); a prepend-only "Verification
basis" block plus a dated status line in each of the five `docs/plans/*pbi-04*.md` files; honest
documentation of the wiring gap; a remediation ladder for a future pass.

**Out of scope (this session):** editing `package.json`, any CI workflow, any `.githooks/` file,
any `scripts/**` test, any `src/**` file, or `docs/planning/{05,13,14,15}`. Rewriting or deleting
any historical claim — the ledger corrections ship as **handoff delta-specs** to the register owner.
No commit, push, merge, rebase, reset, or stash. Reconciling the PBI-04x *code* (unmounted
`TariffEstimator`, unapplied `energy` schema) is a product decision, not a documentation one.

---

## C. Orphan-test census

Glob of `scripts/pbi04*.test.ts` plus the two named singletons:

| File | On disk | Wired into `test:quality` | `test:authz` | `test:domain` | `test:unit` | CI (`.github/workflows/*`) | `.githooks/*` | Direct run |
|---|---|---|---|---|---|---|---|---|
| `scripts/pbi041.licenceGate.test.ts` | yes | no | no | no | no | no | no | 6/6 PASS |
| `scripts/pbi042.sealEngineArtifactHash.test.ts` | yes | no | no | no | no | no | no | 13/13 PASS |
| `scripts/pbi043.energySchema.test.ts` | yes | no | no | no | no | no | no | 10/10 PASS |
| `scripts/pbi044.tariffEstimator.test.ts` | yes | no | no | no | no | no | no | 21/21 PASS |
| `scripts/pbi045.solarHygiene.test.ts` | yes | no | no | no | no | no | no | 30/30 PASS |
| `scripts/pbi032_pbi039.routes.test.ts` | yes | no | no | no | no | no | no | 14/14 PASS |
| `scripts/pbi006.report_sealing.test.ts` | **no (never existed)** | — | — | — | — | — | — | impossible |
| `scripts/test-phase3.ts` | yes | no | no | no | no | no | no | NOT RUN |

Census method (VERIFIED RESULT, 2026-10-30): for each basename,
`grep -rn "<name>" package.json .github/workflows/ .githooks/ functions/package.json` →
`ZERO references` for all eight rows. The four wired test-list scripts were also read in full
(`package.json:15,17,18,19`) rather than pattern-matched, to satisfy the "check `test:domain`/
`test:unit` too" instruction.

**Files that look orphans but are not** (the brief's assumption needed correcting here):
`scripts/pbi032.routes.test.ts`, `scripts/pbi032.feasibility_dossier.test.ts`,
`scripts/pbi032.pdf_generation.test.ts`, `scripts/pbi039.payment_gateway.test.ts` → all in
`test:quality` (`package.json:15`). `scripts/report-seal-{engine,store,verification-routes}.test.ts`,
`scripts/solar-bake.test.ts`, `scripts/map-3d-massing.test.ts`, `scripts/pbi018.audit_logging.test.ts`,
`scripts/pbi019.tenant_invites.test.ts` → all in `test:domain` (`package.json:18`). Note the
near-collision hazard: `pbi032.routes` is wired, `pbi032_pbi039.routes` is not — a one-character
difference decides whether a test ever runs.

**Consequence:** `npm run test:all` / `npm run gates` (`package.json:20-21`) and the CI `validate`
job can stay green forever while every PBI-041..045 assertion silently rots. `AGENTS.md` §11
already names this exact failure class (the phantom `test:security` gate) — this is that defect
recurring in the opposite direction: the script exists and passes, but nothing invokes it.

---

## D. `readFileSync` / source-text assertion map

Line numbers are as they stand in the working tree at `7ce0d0f` on 2026-10-30. The brief's prior
audit figures are marked CONFIRMED or CORRECTED.

| File | `readFileSync` import | reader helper | representative source-text assertions | vs. prior audit |
|---|---|---|---|---|
| `scripts/pbi041.licenceGate.test.ts` | `:20` | `:30` | `:79`, `:120`, `:124`, `:177-179`, `:210`, `:214`, `:221` | **CONFIRMED** (20, 30) |
| `scripts/pbi042.sealEngineArtifactHash.test.ts` | — | — | `:196`, `:200` are `.includes()` on a *generated record's* `canonicalJson`, not on repo source | **no `readFileSync` at all — this is the one genuinely behavioural PBI-04x test** |
| `scripts/pbi043.energySchema.test.ts` | `:19` | `:29` | `:66`, `:88-100`, `:129-131`, `:178-`, `:248`, `:253`, `:261`; file-existence probe `:38-46` | `19,29` **CONFIRMED**; `39-41` **CORRECTED → `:38-46`** is a candidate-path existence probe (`src/db/migrations/energy_schema.sql`, `001_energy_schema.sql`, `drizzle/energy_schema.sql`), not a content assertion |
| `scripts/pbi044.tariffEstimator.test.ts` | `:19` | `:27` | `:72`, `:79`, `:86`, `:93`, `:106`, `:113`, `:141`, `:148`, `:155`, `:187`, `:191`, `:204`, `:211` | **CONFIRMED** (19, 27, 204) |
| `scripts/pbi045.solarHygiene.test.ts` | `:23` | `:36` | `:114`, `:125-126`, `:157`, `:176`, `:195`, `:216`, `:226`, `:230-231`, `:239`, `:255`, `:262` | **CONFIRMED** (23, 36) |
| `src/services/planning/capewise-quality.regression.test.ts` | `:68` (`import fs`) | `:145` (`readRepo`) | `:381-385`, `:398-401`, `:410-412`, `:1046-1050` (check #38), `:1054+` (check #39) | **CORRECTED**: `1046` is the `readRepo()` **call site** inside check #38 (CONFIRMED, assertions at `1047-1050`); the `readFileSync` itself is at `:145`, import at `:68` |

### D.1 The two worst instances, stated plainly

**PBI-041 never runs the gate it certifies.**
`grep -n "execSync\|spawn\|child_process\|fork" scripts/pbi041.licenceGate.test.ts` → **no matches**.
The "gate fails on unlicensed data" test asserts, at `:124`:

```
content.includes('exit 1') || content.includes('process.exit(1)') || content.includes('FAIL')
```

That is a substring search of `licence-gate.mjs`'s **text**. `AC-041-02` ("build fails on RESTRICTED
dataset … exit non-zero") and `AC-041-03` ("positive control demonstrated") are therefore satisfied
by the gate's source *containing the word* `FAIL`. The gate could exit 0 on every input and the
suite would still report 6/6 PASS. Compare `AGENTS.md` §10's D9/positive-control duty and the §18.10
rule that "a scanner that has never been seen to fail proves nothing."

**PBI-043 never touches a database.**
No `pg`, `Pool`, `SQL_HOST`, or connection call exists in `pbi043.energySchema.test.ts`. Yet
`AC-043-01` is specified as "Schema creation on **fresh DB**" and `AC-043-03` as "**Reversible**
without data loss … rolled back on a scratch database" (plan §C, `AC-043-01`/`AC-043-03`). The 10 passing tests read
`energy_schema.sql` as a string and look for `CREATE SCHEMA`, table names, `IF NOT EXISTS`, and a
downgrade path (`:66`, `:88-100`, `:129-131`, `:178-`). The plan itself flags the prerequisite as
unmet — §E lists "Scratch database — NOT CONFIGURED" as needed for the AC-043-03 test — and the §1.B row still reports the item
"Implementation complete." Nothing in the tree demonstrates the SQL executes.

---

## E. Stranded-asset rows

| Asset | Evidence (2026-10-30) | Consumer count | Status of claim |
|---|---|---|---|
| `src/db/migrations/energy_schema.sql` (5.9 KB) | `grep -c "energy" src/db/schema.ts` → **0**. `src/db/migrations/` contains **only** this file. `src/db/drizzle.config.ts:61` sets `out: "./drizzle"` and `./drizzle` **does not exist**. No `src/**`, `scripts/**` (except the text-assertion test), or config file references `energy_schema` | **0 code consumers** | §1.B `:108` says "Implementation complete". True that a file was authored; **nothing loads it, and it sits outside drizzle-kit's own migration path**, so no tool applies it |
| `src/components/property/TariffEstimator.tsx` (15 KB) | `grep -rn "from.*TariffEstimator\|import(.*TariffEstimator" src/` → **no matches**. The single other `src/` hit is a prose comment in `coctUtilityTariffs.ts:7` | **0 importers — unmounted** | §1.B `:109` reports a P0 valuation-trust fix shipped. The fixed code is **not reachable from any route**, so no user can observe the correction |
| `src/components/property/coctUtilityTariffs.ts` | imported only by `TariffEstimator.tsx` (unmounted) and by `scripts/pbi044.tariffEstimator.test.ts` (unwired) | **0 live consumers** | stranded together with its only consumer |
| PBI-043 migration **APPLIED** to any database | No evidence in either direction. `SQL_*` env vars absent from this checkout; no scratch DB configured (plan §E dependency table, "Scratch database \| NOT CONFIGURED"); no migration runner, lock, or journal in the tree | — | **NOT RUN: no database access from this worktree, and the repo defines no command that would apply `src/db/migrations/*.sql`.** Report as *unknown*, never as applied and never as absent |

---

## F. Self-contradiction rows in the five PBI-04x plans

The brief asserted "five pbi-04* plans self-contradict (`IMPLEMENTED` header vs `PLAN_DRAFT` body)."
**CORRECTED: three do, not five.**

Rows below are **anchored by section, not line number**, because the 2026-10-30 honesty blocks added
two lines near the top of each file and shifted every body line. Re-derive a line number from the
current file before citing one.

| Plan | Header / status claim | Contradicting body claim | Verdict |
|---|---|---|---|
| `2026-10-28-pbi-041-dataset-licence-gate.md` | HTML header `AUTHORITY: High (… IMPLEMENTED)`; blockquote `Plan Status: IMPLEMENTED` | §E "Preconditions before implementation" item 1 "this plan is `PLAN_DRAFT`"; §G "Human approval required \| Yes — plan is `PLAN_DRAFT`"; §"Next Step" "This plan is `PLAN_DRAFT` … requires explicit user authorization before any implementation" | **SELF-CONTRADICTS** |
| `2026-10-28-pbi-042-report-seal-engine-hash-bytes.md` | same two header claims | §E item 1, §G approval row, §"Next Step" — all `PLAN_DRAFT` | **SELF-CONTRADICTS** |
| `2026-10-28-pbi-043-isolated-energy-schema.md` | same two header claims | §E item 1, §G approval row, §"Next Step" — all `PLAN_DRAFT` | **SELF-CONTRADICTS** |
| `2026-10-28-pbi-044-tariff-estimator-canonical-rate.md` | same two header claims | none — §E item 1 "✅ Explicit user authorization obtained (2026-10-29)", §G "Obtained", §"Next Step" "Implemented and verified" | **internally consistent on status** |
| `2026-10-29-pbi-045-solar-integration-hygiene.md` | same two header claims | none — §E precondition 3 names the IMPLEMENT-mode authorization, §H is the Implementation Record | **internally consistent on status** |

All three `PLAN_DRAFT` remnants trace to the same 2026-10-29 reconciliation recorded at
`15-NEXT-WORK-QUEUE.md:9` ("set PBI-041/042/043 plan statuses to `IMPLEMENTED` (each contradicted its
own §B row …)") — the pass flipped the headers and §A/§G lines but did not reach §E, §G's approval
row, or the closing "Next Step" paragraph.

**Secondary contradiction, applies to all five:** the §Verification / §Definition-of-Done / §H.2
blocks of the pbi-044 and pbi-045 plans cite "`npm run test:quality` — 134/134 PASS" as a gate for
their own change, while their own test files are excluded from that command (`package.json:15`).
pbi-044 §D step 2 additionally runs `npx tsx scripts/capewise-quality.regression.test.ts` — **no such
file**; the real path is `src/services/planning/capewise-quality.regression.test.ts`. pbi-041 §D step
2 runs `node scripts/quality/licence-gate.sh` — **no such file**; the real script is
`scripts/quality/licence-gate.mjs`. Both plan-documented commands fail on execution as written.

---

## G. Licence-gate finding

- `scripts/quality/licence-gate.mjs` exists (5.2 KB). ✓
- **Invocations: zero.** `grep -rn "licence-gate" package.json .github/ .githooks/` → no npm script,
  no workflow step, no hook stage. The only `scripts/` hits are inside
  `scripts/pbi041.licenceGate.test.ts:111-112,132`, which merely asserts that *a file with that name
  exists* — and that test is itself unwired (§C). The brief's assumption ("I believe zero") is
  **CONFIRMED**.
- **Default behavior, measured, no pipes:**
  - `node scripts/quality/licence-gate.mjs` → **EXIT=0**, "WARN — 6 warning(s) (non-fatal)".
  - `node scripts/quality/licence-gate.mjs --fixture scripts/quality/fixtures/unlicensed-dataset.json`
    → **EXIT=1**, "FAIL — 1 failure(s)".
- The gate's positive control is **deliberately neutralized**: `licence-gate.mjs:113-136` runs the
  fixture and then restores `failures`/`warns` (`:133-134`), so a real-registry run can never exit
  non-zero from the fixture. §1.B `:106` therefore compresses two different invocations into one
  sentence; the "fails … (exit 1)" half is only reachable via a flag that **no plan, queue row, or
  doc records** (the PBI-041 plan's own §D step 2 names `licence-gate.sh`, the wrong extension entirely).
- **Case-mismatch hazard (found while measuring):** `FAIL_STATUSES` is
  `{'RESTRICTED','UNKNOWN','blocked-pending-review'}` (`:28`), but
  `docs/planning/08-licence-registry.json` records `"licence": "restricted"` (lowercase) for
  `DATA-016` and `DATA-018` — all 6 rows are `"status": "REVIEW"`. A genuinely restricted dataset
  therefore produces a **warning, not a failure**. Wiring this gate into `gates` as-is would add a
  check that cannot fail on current data.
- **Verdict:** "Machine-enforced" (`:106`) is not supported. The gate is *authored, passing when
  invoked by hand, and enforced by nothing.*

---

## H. Remediation tasks for a FUTURE authorized pass

No task below is authorized by this document. Each needs its own implementation approval
(`AGENT_TASK_PROTOCOL.md` §2 Step 7; `AGENTS.md` §21.3, §19.10).

**What the repo docs actually establish.** `docs/engineering/domains/git-and-ci.md:62-69` is the
owner for test-lane reality: no unified `npm test`; the gates are `tsx --test` npm scripts —
`test:quality` (registered as GATE-11), plus `test:authz`, `test:domain`, `test:unit`, aggregated by
`test:all`. All four existing lanes **enumerate literal file paths** (`package.json:15,17,18,19`);
no repo document proposes a glob form, and this session ran nothing that would prove one works.

> **CORRECTION to the brief's premise:** the "verified pattern from current docs" for
> `tsx --test "quoted-glob"` / `--test-reporter=spec` / `isolation=process` **is not recorded
> anywhere in `docs/`** (searched: `docs/engineering/domains/*.md`, `docs/TESTING.md`,
> `docs/planning/12-QUALITY-GATES.md` → no match). Glob support is Node's own documented behavior
> (test runner globs since Node 21; local probe is Node **v24.15.0** with **tsx 4.23.15**), so treat
> it as an **INFERENCE from the runtime, not a repo-verified pattern**, and confirm it with a dry run
> before relying on it. Minimum-risk option: append explicit paths, matching the convention already
> in `package.json`.

**Load-bearing CI fact (changes T1).** `.github/workflows/ci.yml:99` runs **`npm run test:quality`
only** — it does not run `test:all` or `test:domain`. Wiring the orphan tests into `test:domain`
would therefore reach `npm run gates` locally but **still execute nothing in CI**. And per
`git-and-ci.md:77-79`, no runner has been allocated to this repository since 2026-10-07, so even a
correct CI step produces no evidence. T1 must state which of the two it is fixing.

**Phantom-script guard interaction.** Any new npm script name must be a real `package.json` key, or
`scripts/qa/verify-documented-scripts.mjs` (the guard born from the `test:security` incident, see
`git-and-ci.md:71-75`) will fail on the docs that name it. Register the name before citing it.

| ID | Task | Touches | Depends on |
|---|---|---|---|
| **T1** | Wire the six orphan tests. Two sub-decisions, stated separately because they are not the same fix: **T1a (local `gates`)** — append `scripts/pbi041.licenceGate.test.ts scripts/pbi042.sealEngineArtifactHash.test.ts scripts/pbi043.energySchema.test.ts scripts/pbi044.tariffEstimator.test.ts scripts/pbi045.solarHygiene.test.ts scripts/pbi032_pbi039.routes.test.ts` to `test:domain` (`package.json:18`), or add a `test:pbi04x` script and append it to `test:all` (`:20`) so `gates` (`:21`) picks it up. **T1b (CI)** — `ci.yml:99` runs `test:quality` only, so reaching CI additionally needs either the paths in `test:quality` (`package.json:15`) or a new `validate` step. Do T1a and T1b deliberately, not by accident | `package.json`, `.github/workflows/ci.yml` | none — do this first; every later task's evidence depends on it |
| **T2** | Invoke `licence-gate.mjs` from `gates` and/or `.githooks/pre-commit`. Prerequisite: fix the `restricted`/`RESTRICTED` case mismatch (§G) or the gate is a no-op; decide whether the `--fixture` positive control runs in the same process | `package.json`, `.githooks/pre-commit`, `scripts/quality/licence-gate.mjs` | T1 |
| **T3** | Convert source-text assertions to behavioral ones. Priority order: (1) `pbi041` — actually `spawn` the gate and assert its exit code, both real-registry and fixture; (2) `pbi044` — render `TariffEstimator` and assert displayed figures, replacing the 13 `.includes()` checks; (3) `pbi045` — AC-045-04/-05/-06/-12/-14 (disclosed as static in that plan's §C note); (4) `pbi043` — needs a scratch DB (§E), or its AC-043-01/-03 wording must be downgraded to "SQL text contains"; (5) `capewise-quality.regression.test.ts` checks #38/#39. Preserve `pbi042` as the reference pattern | `scripts/*.test.ts`, `src/services/planning/capewise-quality.regression.test.ts` | T1 |
| **T4** | **energy-schema: consumer-or-retire decision.** Requires DB migration policy: either wire `src/db/migrations/energy_schema.sql` into drizzle-kit's `out` dir (`src/db/drizzle.config.ts:61` → currently `./drizzle`, nonexistent) and apply it to a scratch DB to prove AC-043-01/-03, or archive it and correct §1.B `:108` and `05` | `src/db/**`, `docs/planning/{05,15}`, archive | owner decision + T3 tooling |
| **T5** | **TariffEstimator mount decision.** Route it into a page/route, or record it as intentionally-unwired and restate §1.B `:109` and `05-PRODUCT-BACKLOG` PBI-044 accordingly. A P0 statutory-trust fix has no user-visible effect while unmounted | `src/pages/**` or docs-only | owner decision |
| **T6** | Ledger wording corrections **via the handoff delta-specs**, never direct edits — `15:106-110`, `15:167`, `15:7-10`, and `AGENTS.md` §15's 2026-10-28 PBI-032 entry. Replacements must distinguish "authored and passing when run directly" from "reproduced by a wired command", and drop the unreferent "10/10" / "machine-enforced" phrasings | `docs/planning/{05,13,14,15}`, `AGENTS.md` §15 | handoff owner applies |
| **T7** | Re-run the full gate set with output tails: `npm run test:all`, `npm run gates`, `npx tsc --noEmit`, `npx eslint "src/" --quiet`, `npm run security:gate`, `npm run docs:links`, `npm run governance:gate -- --dir .`; then re-publish counts only from wired commands | none | T1-T6 |

---

## I. Acceptance criteria / Definition of Done per task

| ID | Done when |
|---|---|
| **T1** | A clean checkout runs all six PBI-04x files via a documented command. Prove by (a) `npm run test:all` output showing each file's `ℹ tests` line, and (b) **negative control**: revert one assertion locally and confirm the suite goes RED. (b) is mandatory — an unwired test and a wired test that cannot fail are the same defect. |
| **T2** | `licence-gate` is invoked by `gates` or a hook, **and** is observed exiting non-zero on a deliberately restricted registry in CI/hook output; **and** the case-mismatch is fixed with a test asserting lowercase `restricted` fails. |
| **T3** | No PBI-04x AC claims DB, render, or process behavior that is proven only by a substring check. Each converted test shows the real dependency being exercised (child process exit code, rendered DOM text, query result). Any AC that cannot be converted is reworded to what it actually asserts. |
| **T4** | Written decision recorded in `05` and `15`: APPLIED (with scratch-DB apply+rollback transcript), or RETIRED (file moved under `docs/archive/` per §17 archive-not-delete, §1.B `:108` corrected). "Applied to production" may not be claimed without a transcript. |
| **T5** | Either a route renders `TariffEstimator` (browser QA evidence: component visible with a real erf), or the docs say in plain terms that the corrected code is unreachable. Silent continued "Implementation complete" is not an option. |
| **T6** | Every replacement row is applied by the register owner with `SPEC-UPDATE-063+` (re-censused at apply time; `062` is claimed by the sidecar lane), and no surviving row asserts a count that no wired command reproduces. |
| **T7** | All commands PASS with tails pasted, and each published PBI-04x count is traceable to one of them. |

---

## J. Risks and rollback

All risks here are **documentation-level**; nothing in this artifact changes runtime code, schema, or
CI, so nothing can break a build.

| Risk | Impact | Mitigation / rollback |
|---|---|---|
| A future reader treats §A as proof that PBI-041..045 do not work | Wrong: the counts reproduce. The gap is wiring, not behavior | §A states "the counts are true" in bold; §D names the two cases where truth ≠ sufficiency |
| T1 wires tests that pass only in this worktree, turning CI red | Adoption stall | T1's negative-control DoD (§I) plus running `npm run test:all` before proposing the diff |
| T2 wires the gate as-is and it never fails (§G case mismatch) | False assurance worse than none | Case fix is a stated prerequisite of T2, not a follow-up |
| Cited `file:line` drifts — `docs/planning/05/13/14/15` are concurrently modified by another lane | Pointers go stale | Queue/register citations are **row-anchored** (`PBI-042` "still 10/10", the `### PBI-045` heading at `05:534`) as well as line-numbered. Re-verify before any T6 application |
| These five plan files are also touched by another lane | Write collision | Ownership was assigned to this lane; verify `git status` before and after |

**Rollback:** revert the doc commits (`git revert`, no history rewrite). No commit is made here, so
the rollback set for this session is empty. Deletions are recoverable from git history; the
`docs/archive/` rule (§17) applies to anything removed in T4/T6.

---

## K. Open-Ledger-Defects register

Defects found during this audit that are **outside** the PBI-041..045 lane and are handed off rather
than fixed here.

| ID | Defect | Verified evidence | Disposition |
|---|---|---|---|
| **OLD-1** | **PBI-032: three documents contradict each other** | (a) `docs/plans/2026-10-19-pbi-032-feasibility-dossier-and-3d-massing.md:15` — "Status: Implementation Complete & Verified Locally (Local Quality Gates PASS · **126/126** Tests)". (b) `docs/plans/2026-10-28-pbi-032-commercial-routes-and-ui.md:17` — "Status: **PLAN MODE — Zero product code changes.** Awaiting explicit authorization", reinforced at `:6`. (c) `15-NEXT-WORK-QUEUE.md:78-82` — "No implementation work remains … not dispatchable", and `:90` — "**127/127** tests passing". `AGENTS.md` §15 adds "**132/132**"; this session measures "**134/134**" | (b) and (c) are irreconcilable as written. Four different test totals for one item (126/127/132/134). Handoff: restate one canonical count from a wired command at the time of writing; the file named in (b) as "remaining work" (`scripts/pbi032_pbi039.routes.test.ts`) is **implemented, passing 14/14, and unwired** (§C) — which is likely why it still reads PLAN MODE |
| **OLD-2** | **FEAT-PLAN-001 duplicate plans; archive-not-delete not applied** | Both exist on disk: `docs/plans/2026-10-07-feat-plan-001-dms2015-3d-massing-extrusion.md` and `docs/plans/2026-10-16-feat-plan-001-dms2015-3d-massing-extrusion.md`. `find docs/archive -iname "*feat-plan-001*"` → **empty**; neither is archived | Two live plans for one feature ID. `docs/AGENTS.md` ("Create a competing document when an owner exists" is Forbidden) and `AGENTS.md` §17/§19.14 duty 8 are both breached. Handoff: archive the 2026-10-07 copy with a provenance README (archive-not-delete — not removal) and repoint `13` traceability |
| **OLD-3** | **Queue §1.B "awaiting deployment approval" wording overstates** | `:106-110` each end "Implementation complete — awaits deployment approval." §A/§C/§D show the evidence is authored-and-unwired for five of six claims, and unreferent for the sixth | Handoff (T6). The honest wording is "authored; passes when run directly; reproduced by no wired command; not deployed" |
| **OLD-4** | **`RES-004` 9-link failure is REPAIRED, and `docs:links` is now GREEN** | `node scripts/qa/verify-doc-links.mjs` → RES-004 no longer appears in any failure class. Measured twice this session: at **09:14** it returned **EXIT=1** with 1 gating failure, `docs/plans/2026-10-30-planning-ledger-handoff.md -> 2026-10-30-pbi-039-040-payment-provider-single-factory.md` (a sibling lane's forward reference to an artifact it had not yet written); at close-out it returns **EXIT=0, 0 gating failures**, 992 files / 2350 links scanned, after that lane landed the target. 7 "broken (vendored)" and 0 missing anchors remain non-gating | **RESOLVED — no action needed.** The brief's expectation ("verify-doc-links EXIT=0") is now met, but was **not** met at the moment it was recorded; the transient cause was another lane, not this artifact and not RES-004. Recorded because the timing proves the gate is live-mutating during this session: any count published here can be invalidated by a sibling commit minutes later. This artifact adds no gating failure |

---

## L. Open questions and required approvals

1. **Does the owner want the PBI-04x tests wired (T1) before, or after, converting them to
   behavioral assertions (T3)?** Wiring first gives a regression net immediately; converting first
   avoids enshrining weak assertions as green CI. Recommended: T1 then T3, accepting temporary red.
2. **Is `scripts/pbi006.report_sealing.test.ts` a fabrication or a doc-only rename?** The file never
   existed (§A.3), yet `test:domain` already runs three real seal suites. Needs the ledger owner to
   repoint `:167` and `:107` rather than invent the missing artifact.
3. **Is the licence gate allowed to fail the build?** All six registry rows are `REVIEW`. Making
   `REVIEW` fatal breaks `gates` until licensing is resolved; leaving it advisory keeps
   "machine-enforced" untrue (§G). This is a data-governance decision, not an engineering one.
4. **Should `TariffEstimator` be mounted (T5)?** A P0 statutory-trust fix on an unmounted component
   delivers zero user-facing correction.
5. **Is the `energy` schema wanted at all (T4)?** `AGENTS.md` §12 and `docs/DATA_MODEL.md` gate
   schema changes behind versioned migrations; the file sits outside drizzle-kit's `out` path.
6. **Which lane owns correcting `AGENTS.md` §15** (its 2026-10-28 PBI-032 entry publishes 132/132 and
   a 14/14 from unwired commands)? `AGENTS.md` is security-sensitive governance (§17).

**Approvals explicitly NOT GRANTED by this document:** implementation authorization for T1-T7;
any edit to `package.json`, `.github/**`, `.githooks/**`, `src/**`, `scripts/**`,
`docs/planning/{05,13,14,15}`; any database migration; any commit, push, merge, rebase, reset, or
deploy. The next permitted action per `AGENTS.md` §21.2 is for the owner to approve one numbered
task, after which it becomes a single `READY` item in a future session.
