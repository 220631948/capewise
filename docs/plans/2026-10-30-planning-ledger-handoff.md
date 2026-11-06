<!--
FILE: docs/plans/2026-10-30-planning-ledger-handoff.md
PURPOSE: Delta-spec handoff of every ledger/queue change proposed by the 2026-10-30 PRAR-X plan/reconcile session. The contested registers (05/13/14/15) are owned by a live planning-lane; this document changes none of them — it hands the exact edits to that lane's owner.
LAST-VERIFIED: 2026-10-30 (quotes captured from the main-checkout working tree at ~07:14 SAST while the lane's edits to 05/13/14/15 are uncommitted; re-anchor by row key before applying)
CHANGE NOTES:
  - 2026-10-30: Created. SPEC-UPDATE numbers below are RESERVES (063+), not mints: the sidecar lane has already claimed `SPEC-UPDATE-062` (uncommitted, for the §1.F relocation). Re-census `14-SPECIFICATION-UPDATE-REGISTER.md` at apply time.
-->

# Planning-Ledger Handoff — 2026-10-30 PRAR-X reconcile session

<<<<<<< HEAD
<<<<<<< HEAD
**Execution update (2026-10-30, same session — read before applying):** the owner named **A-T1** and **B-T1(+T2)** as implementation approvals mid-session; branch `verification-honesty` now carries `b4dd33b` (this docs lane), `fa912cf` (A-T1: the six orphan tests wired into `test:domain`, domain 153/153 green), and `01820c3` (B-T1+T2: single env-aware factory, `503 PSP_NOT_CONFIGURED` on unconfigured money routes, `?? true` removed, service-level non-COMPLETE refusal, credential defaults eliminated). Consequences for these deltas: Group 1 annotations should read **"was authored-not-wired; runs under `test:domain` since `fa912cf`; still absent from `ci.yml` (which runs `test:quality` only)"**; the H-2.1/H-2.2 503 replacements are **obsolete as written** — 503 is now the real unconfigured behavior — replace them with a pointer to the single-factory artifact instead of restating behavior (five affected docs already carry dated execution notes). Residuals still unapproved: T4 remainder (PayFast passphrase-skip at `PaymentGatewayService.ts` ~`:211`), T5 (`/api/billing/mock-complete` open to any authenticated user whenever a provider is configured), T6 (this handoff).

=======
>>>>>>> b4dd33b1 (docs(plans): PRAR-X 2026-10-30 plan/reconcile lane — verification honesty, payment single-factory, PBI-015 conditional TDD, gate census + ledger handoff)
=======
>>>>>>> b4dd33b1 (docs(plans): PRAR-X 2026-10-30 plan/reconcile lane — verification honesty, payment single-factory, PBI-015 conditional TDD, gate census + ledger handoff)
**To:** owner of the `chore/planning-ledger-reconcile-20261030` lane (writer of the uncommitted `05/13/14/15` edits).
**Why handoff instead of edits:** that lane holds uncommitted changes to exactly these four files; the repo's collision rule (AGENTS.md §18.3/§18.4) forbids racing them. **This session touched none of 05/13/14/15 — your tree applies rebase-safe.** Line numbers below were captured from your working tree at ~07:14 SAST and were observed to drift (+19 lines over 3 minutes in `15`): **anchor by row key, treat every `:NNN` as approximate.** Note also: `13-TRACEABILITY-MATRIX.md` §11 (incl. the `88a8abb` row) and the queue §1.F section exist only in your uncommitted edits — this handoff's Group 4 anchors are valid against your tree, not against `7ce0d0f`.
**Evidence artifacts:** `2026-10-30-verification-honesty-pbi041-045-residue.md` (A), `2026-10-30-pbi-039-040-payment-provider-single-factory.md` (B), `2026-10-30-pbi-015-sectional-title-ingestion-conditional-tdd.md` (C), parent-plan §5.1 + worksheet pointer in the two PBI-038 docs, and the §2/§3 addendum in the PBI-029 plan (D). Corrections already APPLIED (not below): five false-503 docs (`02`, `10`, `FEAT-COMM-001/002`, first-r200 plan) + RES-004 link repair.

Row format: **anchor → current (verbatim key) → replacement → evidence → reserve**.

## Group 1 — `15-NEXT-WORK-QUEUE.md` §1.F `DELIVERED` evidence cells

- **H-1.1 row `PBI-041` (:172):** current evidence cell: "`scripts/pbi041.licenceGate.test.ts` 6/6; plan [...]" → append: " *(authored-not-wired: no npm/CI command executes this file — verification-honesty census 2026-10-30)*". Also title cell "Machine-enforced dataset licence gate" → "Dataset licence gate (script authored; **invoked by no wired command** — enforcement pending)". Evidence: `package.json:15` list excludes it; zero refs in `.github/workflows/`; artifact A §baseline.
- **H-1.2 row `PBI-042` (:173):** current: "`scripts/pbi042.sealEngineArtifactHash.test.ts` 13/13; `pbi006.report_sealing.test.ts` 10/10". **`scripts/pbi006.report_sealing.test.ts` has never existed on any ref** (verified 2026-10-30 ×2: absent on fs, `git cat-file` HEAD miss, `git log --all --diff-filter=A` empty) — the "10/10" is a dangling evidence pointer, not an unwired test. Replace: "`scripts/pbi042.sealEngineArtifactHash.test.ts` 13/13 *(authored-not-wired, artifact A)*; the previously cited `pbi006.report_sealing.test.ts` never existed (corrected 2026-10-30, artifact A §A.3; PBI-006's own §1.E row `:148` carries the same dangling pointer — see H-1.7)".
- **H-1.7 §1.E row `PBI-006` (:148, historical ledger):** "`10/10` contract tests passed (`scripts/pbi006.report_sealing.test.ts`)" — file never existed (H-1.2 evidence). Retain the dated historical claim per §19.14 duty 7 but append: *(evidence pointer dangling — no such file on any ref; correction census 2026-10-30; seal coverage actually lives in the unwired `pbi042`/`report-seal-*` test files)*. Cross-ref artifact A **OLD-1..OLD-4** register — cite those IDs, do not re-mint duplicates.
- **H-1.3 row `PBI-043` (:174):** "10/10" annotation + add: migration `src/db/migrations/energy_schema.sql` has **zero code consumers** (artifact A census); its "one real deploy action" framing stands but the test count is not reproducible via any wired command.
- **H-1.4 rows `PBI-044` (:175) / `H-1.5 PBI-045` (:176):** annotate 21/21 and 30/30+25/25 as not-wired; PBI-044 add: `TariffEstimator.tsx` has no importer, so the delivered change has no user-facing effect yet (artifact A; prior `.ai-memory` note 2026-10-29).
- **H-1.6 row `PBI-032` (:171):** `scripts/pbi032_pbi039.routes.test.ts` is referenced only by this row — not wired into any script (artifact A). `scripts/pbi032.routes.test.ts` IS wired (`package.json:15`); keep that claim.
- **Reserve:** one `SPEC-UPDATE-<063+>` covering H-1.1–H-1.6 once wired-and-run counts exist or the annotation lands.

- **H-1.8 `02-CURRENT-CAPABILITY-MATRIX.md` row `CAP-023` (~:55):** evidence cell cites `scripts/pbi006.report_sealing.test.ts` — file **never existed on any ref** (census 2026-10-30 ×2). Append: *(dangling pointer corrected 2026-10-30: seal coverage lives in `scripts/report-seal-engine.test.ts` / `report-seal-store.test.ts` / `report-seal-verification-routes.test.ts`, all wired into `test:domain`; the "Contract tested (10/10)" figure has no referent file — cite artifact A §A.3)*. Do not rewrite the row's PARTIAL status or other cells.

- **H-1.9 `PBI-004_005` dangling evidence family (verified 2026-10-30):** `scripts/pbi004_005.commercial_entitlement.test.ts` has **never existed on any ref** (fs absent, `git cat-file` HEAD miss, `git log --all --diff-filter=A` empty), yet it is cited as "Contract tested (22/22)" in queue §1.E rows `PBI-004`/`PBI-005` and in `02-CURRENT-CAPABILITY-MATRIX.md` rows `CAP-021`/`CAP-022`. Same class as H-1.2/H-1.7/H-1.8 (`pbi006.report_sealing`). Handoff: annotate those rows *(dangling pointer — no such file on any ref; census 2026-10-30; see artifact A §A.3 methodology)*; do not delete the historical rows.
- **Supersession note for Groups 1–3 wording:** the false-503 corrections are **SUPERSEDED-history, not fabrication** — per artifact B §A.4 the 503 was introduced at `c6bb32d` (2026-10-11) and removed at `19bba44` (2026-10-28). Where a delta row says "false claim", apply wording "claim superseded by `19bba44` on 2026-10-28; docs not re-synced (AGENTS.md §2 sync mandate failure)".

## Group 2 — `15-NEXT-WORK-QUEUE.md` §1.D rows

- **H-2.1 row `PBI-040` (:121):** current: "The current checkout endpoint returns503 PSP_NOT_CONFIGURED; billing ports/stores exist, but no functioning provider integration or verified webhook fulfillment." → "The PBI-039 snapshot-checkout path runs against a **mock-only** factory (`server.ts` `getPaymentGateway()`, ~`:605`); no `503 PSP_NOT_CONFIGURED` is implemented anywhere (corrected 2026-10-30 — evidence + remediation plan: [single-factory plan](2026-10-30-pbi-039-040-payment-provider-single-factory.md)). Billing ports/stores exist; no verified provider integration or webhook fulfillment."
- **H-2.2 PBI-032/039 merge annotation (:193–194):** "(checkout returns 503 by default)" → "(checkout falls back to the mock provider; no 503 exists — see single-factory plan)".
- **H-2.3 row `PBI-038` (:122):** gate list shows G-0.4 open → "**G-0.4 CLOSED 2026-10-30** on QDR-067 evidence with owner sign-off (parent plan §5.1); G-0.1/G-0.2/G-0.2b/G-0.3/G-0.5 remain open." Promotion wording unchanged.
- **H-2.4 §1.C table, row `PBI-015`** (RESEARCH FIRST): add "Conditional TDD plan now authored: [2026-10-30-pbi-015-sectional-title-ingestion-conditional-tdd.md](2026-10-30-pbi-015-sectional-title-ingestion-conditional-tdd.md); still not dispatchable until RES-004 dispositions P1–P4 close." (also mirror in the §1.B row `#1`/`PBI-015` plan link column)

## Group 3 — `05-PRODUCT-BACKLOG.md`

- **H-3.1 row `PBI-029` (:99) + section (:350–359):** status cell `PLANNED` → `BLOCKED — conditional plan, no implementation authorization` (this is the **unapplied half of QDR-065's five-file correction**; SPEC-UPDATE-035 already claims the fatality/score/red-alert acceptance text was replaced, but §PBI-029 still asserts "`<= 25/100`" and "red alert status" at `:354,:358-359`). Replace those AC bullets with the conditional-plan wording pointing at plan §3 Task 0. Evidence: `docs/plans/2026-10-19-pbi-029-...md` header + QDR-064/065 scope lines.
- **H-3.2 row `PBI-029` addendum:** the hard-blocker evaluator `StatutoryHardBlockerService.ts` is already SHIPPED and wired into `OpportunityScoringService.ts:695-696` (PBI-028 lane, commits `5deb8e2`/`78c0c2b`); backlog wording must reflect re-inventory scope, not greenfield build. Evidence: plan §2 addendum row (D pass, 2026-10-30).
- **H-3.3 rows `PBI-041` (:111) / `PBI-043` (:113) / `PBI-044` (:114) / `PBI-045` (:115):** "N/N tests" cells → annotate authored-not-wired as in Group 1. (The `PBI-041` row already discloses `compliance-check.sh:178` as a non-gating manual line — consistent.)
- **H-3.4 §`PBI-038` AC region (~:464):** "SR1" fixture wording — flag the `R1↔SR1` alias decision (worksheet finding 6) so the backlog AC isn't implemented against a dead vocabulary. Reference only; keep DEC-016 identity.

## Group 4 — `13-TRACEABILITY-MATRIX.md`

- **H-4.1** new §11-adjacent rows (or extend the `88a8abb` row at :561): link artifacts A/B/C/D + this handoff; change the §1.F-linked status of PBI-041–045 from bare `PARTIAL` to `PARTIAL (verification: authored-not-wired — artifact A)`.
- **H-4.2** PBI-038 row → G-0.4 closure pointer (plan §5.1); PBI-029 row → §2 addendum pointer; PBI-015 row → plan C link.

## Group 5 — `14-SPECIFICATION-UPDATE-REGISTER.md`

- **H-5.1** Reserves (re-census at apply; 062 is the sidecar's relocation entry): `SPEC-UPDATE-<063>` = §1.F evidence annotations (G1); `<064>` = §1.D 503-claim correction + PBI-038 G-0.4 census (G2); `<065>` = PBI-029 backlog reconciliation completion (G3, closes SPEC-UPDATE-035's residual); `<066>` = five false-503 doc corrections + RES-004 link repair APPLIED by this session (docs-only authority: owner instruction 2026-10-30 orchestration session); `<067>` = PBI-015 conditional plan authoring (no promotion).
- **H-5.2** Correct the record on `SPEC-UPDATE-061`'s "`npm run docs:links` PASS" if it predates the RES-004 breakage window — attach the verified-red baseline (9 gating failures at `7ce0d0f`, EXIT=1) with the repair note.

## Group 6 — archive-not-delete actions (owner-approved candidates)

- **H-6.1** `FEAT-PLAN-001` has two live plans, neither cross-referenced: `docs/plans/2026-10-07-feat-plan-001-...md` (no status header) and `docs/plans/2026-10-16-...md` (`IMPLEMENTATION_READY`). Propose archiving the 10-07 file to `docs/archive/2026-10-31-feat-plan-001-dedup/` with provenance README. **Owner decision required — no move made here.**
- **H-6.2** PBI-032 three-doc contradiction (feasibility-dossier plan vs `2026-10-28-pbi-032-commercial-routes-and-ui.md:17` `PLAN MODE` line vs queue §1.F): candidate fix = one status-sync pass over the two plan headers pointing at §1.F; logged in artifact A register; not applied (file not in this session's authorized edit set).
- **H-6.3 `AGENTS.md` §15 freshness entry (2026-10-28 PBI-032 item):** publishes "`npm run test:quality` (132/132)" and "route contract tests (14/14)" — but `scripts/pbi032_pbi039.routes.test.ts` is (a) unwired (`package.json:15` excludes it) and (b) service-layer only, not HTTP-route coverage (its own header says so; artifact B finding). Root handbook edits are security-sensitive (§17) and were NOT made by this session. Handoff: correct the §15 entry via the §15 mechanism ("prefer pointers to restatement") — repoint the counts at artifact A rather than restating numbers. Cross-ref artifact A §L question 6.
