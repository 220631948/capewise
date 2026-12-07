<!--
FILE: docs/plans/2026-12-06-cw-nf-authorization-gap-analysis.md
PURPOSE: Orchestrator execution ledger for the 2026-12-06 "parallel autonomous feature execution" directive — eligibility verdict, dispatched research, authorization gaps, ranked candidates, discrepancies, and the next authorized action. No product code was written.
LAST-VERIFIED: 2026-12-06
CHANGE NOTES:
  - 2026-12-06: authored by the lead orchestrator from live recon + three read-only research subagents (sa-0 CW-NF-001, sa-1 CW-NF-002, sa-2 CW-NF-003).
-->

# Authorization-gap analysis & execution ledger — 2026-12-06

## 1. Directive & gate

Directive: pasted "GO GO GO" parallel-execution prompt asking for 2–3 NOW READY features. Its own eligibility gate: only NOW READY + satisfied prerequisites + verified plan + applicable execution authorization; if zero qualify → read-only investigation, plan preparation, authorization-gap analysis; never write product code just to fill agent count.

## 2. Eligibility verdict: ZERO features qualify

| Check | Evidence (live, 2026-12-06) |
|---|---|
| Repo queue §1.A NOW READY | `origin/master` @ `ec7f2449`: `docs/planning/15-NEXT-WORK-QUEUE.md` §1.A holds only PBI-032/033, both annotated "not dispatchable" (complete); 2026-11-06 note: "§1.A remains empty by fact" |
| Linear CW-NF programme | HEL-24…HEL-39 all **Backlog**; descriptions carry "Implementation authorization: NOT GRANTED" / "Research only. Implementation not authorized"; HEL-36 = hard per-issue gate (live-confirmed); HEL-37 Done |
| Authorization rule | queue listing is not authorization (§21.1); pasted GO prompts are context, not per-item approval (delivery skill rule 7); HEL-36 requires separate explicit approval per issue |
| Concurrent state | 0 open PRs; master CI green (CI & Security Checks + CodeQL success @ ec7f2449); trunk unmoved during recon; symbology slice already merged (abedeb50); dirty tree on fix/firestore-rules-tenant-isolation (uncommitted firestore.rules + docs hunks) preserved untouched |

→ Zero-qualify branch executed: read-only research fan-out, no product code.

## 3. Feature execution matrix

| Feature | Agent | Eligibility | Tests | Commit/PR | Status |
|---|---|---|---|---|---|
| — none — | — | 0 qualify (above) | — | — | no implementation attempted, correctly |

## 4. Dispatched research (all read-only; no repo/git/Linear/Notion writes; completed)

| Agent | Workstream | Output (scratch) | Status |
|---|---|---|---|
| sa-0 | CW-NF-001 capability/programme reconciliation + ranked candidates | cw-nf-001-recon/memo.md → staged doc 2026-12-06-cw-nf-001-capability-reconciliation.md | done |
| sa-1 | CW-NF-002 clean-room competitor benchmark | cw-nf-002-competitors/site-notes.md → staged doc 2026-12-06-cw-nf-002-competitor-benchmark.md | done |
| sa-2 | CW-NF-003 CoCT open-data inventory + rights audit | cw-nf-003-opendata/ (NOTES.md, 428 items raw, 33 services enriched) → staged doc 2026-12-06-cw-nf-003-opendata-rights-audit.md | done |

## 5. Ranked candidate next features (from sa-0; each needs explicit per-issue approval before any code)

1. PBI-051 PMTiles cadastral (archive prerequisite missing — QDR-134; M1–M5 unrun)
2. CoCT street-address-points Tier-3 extension (needs per-layer rights audit)
3. PBI-052 wildfire/WUI residual (FIRMS/SANBI rights audit)
4. PBI-053 15-min accessibility residual (pgRouting infra approval)
5. PBI-054 NDVI residual (TiTiler host — cloud spend approval)

Common gates: HEL-36 per-issue approval; fail-closed layerDataRights per-layer audit for new municipal layers; RES-004 for deeds; full quality gates; feat/* branch off origin/master.

## 6. Authorization gaps (outstanding approvals)

1. **Per-feature implementation approval** for any CW-NF workstream — absent everywhere (HEL-36 gate + Linear NOT GRANTED + queue §21.1). The pasted directive does not supply it.
2. **Docs-branch write + PR approval** for staging the three research docs + this ledger under docs/research/ + docs/plans/ on a short-lived branch → one PR to origin/master. Asked 2026-12-06 three times; all rounds timed out → recorded as **NOT authorized (fail-closed)** per the silence-fails-closed rule. Staged drafts wait in scratch; no repo writes made.
3. Deployment approvals outstanding for completed NEXT items (PBI-015, PBI-041..045, PBI-050 PR #558 conflict flagged).
4. Infrastructure/spend approvals: TiTiler host (PBI-054), pgRouting (PBI-053), validated cadastre archive (PBI-051).

## 7. Discrepancies logged (docs vs live state) — see CW-NF-001 doc §4

CAP-021 contradiction; CAP-025 stale; rights register 64/2 → trunk 65/3; 9 stale file paths in 02 matrix; HEL-37 status stale in crosswalk; PBI-032/033 queue-vs-Linear conflict; stale active-branch note in workspace AGENTS.md.

## 8. User decisions locked this round

- Research/spec-only now; per-feature implementation approvals return to the user before any code (user-confirmed).
- Artifact destination: docs/research/ + docs/plans/ on a short-lived docs branch, PR to origin/master (user-confirmed destination; write approval still pending — see gap #2).

## 9. Next highest-priority authorized action

Stage the four docs on the docs branch once write approval is confirmed, run docs gates (verify-doc-links, governance:gate), commit explicit paths, push, open one PR to origin/master. Then bring the user the per-feature implementation options from §5 with their gates. Nothing committed, pushed, merged, or deployed in this round — by design.
