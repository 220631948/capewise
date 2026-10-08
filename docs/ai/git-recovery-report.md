<!--
FILE: docs/ai/git-recovery-report.md
PURPOSE: Read-only Git recovery audit summary for the full-feature recovery program — commit
  inventory state, semantic recovery priorities, upstream divergence, and recovery strategy.
  Companion to capewise-full-feature-implementation-plan.md §Git recovery.
 LAST-VERIFIED: 2026-10-06 13:42 +0200
 CHANGE NOTES:
   - 2026-10-06 13:42: drift re-capture — `origin/master` moved to `c7b4d20` (parallel
      duplicate merge of the recovery branch by Ferdi Davids, 12:42:21, parents
      624813c+f7f393b, +812 −64): HEAD...origin/master is now `0 1` (all 8 recovery commits
      absorbed, `git cherry -v origin/master HEAD` empty), local `master` `db2c6ae` diverged
      `1 1`; status/§4/§7.4/§7.5/§7.6 rewritten for this state; worktree now carries 9
      modified tracked governance files (+142 −6, concurrent actor) + 11 untracked files;
      live-vs-snapshot diffs refreshed (MapPage +14 −3, qa-report +21 −1).
   - 2026-10-06 13:00: full evidence refresh — status lines moved to ahead 8 (f7f393b) with
     package gates green; §4 divergence + patch-equivalence rewritten from fresh
     `git rev-list` / `git cherry` output (4 patch-id MATCH, 2 explained DIFF — the earlier
     "e8bb8b5←f16c8e0 patch-equivalent" claim was wrong); §7.3 separate-worktree bullet marked
     superseded; §7.4/§7.4b updated for the Gemini CLI Agent merge (db2c6ae, local master
     ahead 9) and the final 10-untracked worktree; §7.5 replaced with the green 4-gate table
     (12:17:54–12:19:20 +0200); §7.6 added (cherry-pick source map, refs/cape + tag ledger).
   - 2026-10-06 09:22: §7.4 corrected from the planned duplicate-worktree path to the ACTUAL
      execution path (main worktree, branch feat/full-feature-recovery, external-actor reflog
      sequence ending 9a869cf, cherry-pick conflict resolved by keeping both sections); §7.4b
      coverage-diff evidence appended (fresh 7/7 manifest re-verification); §7.5 gate tails
      appended. Status line updated: recovery integration complete, gates pending record.
   - 2026-10-06 08:50: Task 0 execution record added (§7) — preservation refs created + verified,
     backup hashes verified, fetch performed, trunk re-resolved, recovery-base decision recorded.
     Status line updated: plan approved at planning gate (plan §18), execution in progress.
   - 2026-10-06: initial publication, distilled from the machine-local read-only audit
     (.ai-memory/evidence/2026-10-06-full-feature-recovery/full-feature-audit-git.md + git-audit-commit-evidence.json + git-audit-prs.json,
     produced 2026-10-06, no git mutations). Counts and divergence facts below carry that audit
     date; re-run the stated commands before acting after any ref movement.
-->

# Git Recovery Report — CapeWise full-feature recovery

**Status: recovery integration COMPLETE on `feat/full-feature-recovery` (HEAD `f7f393b`,
captured 2026-10-06 13:42:29 +0200): 0 ahead / 1 behind `origin/master` `c7b4d20` — the
remote merged all 8 recovery commits, so `git cherry -v origin/master HEAD` is empty;
local `master` `db2c6ae` has diverged 1/1 from that remote merge (same parents, same
+812 −64 stat, different SHA/author — do not reconcile without approval). Package gates
GREEN (12:17:54–12:19:20 +0200, all exit 0 — §7.5). The worktree carries 9 modified
tracked governance files (+142 −6) and 11 untracked files from concurrent actors — none
of them belong to the docs commit.** This report is the
tracked, reviewable summary of the recovery audit; the full 448-row inventory and per-path
evidence live in the machine-local audit artifacts named below.

## 1. Scope and limits (FACT, audit 2026-10-06)

- All **313 reachable commits** from `git log --since="7 days ago" --all`, plus **135
  unreachable commits** dated ≥ 2026-09-29, were inventoried (609 unreachable objects total).
- **State vocabulary:** PRESENT = worktree retains the commit's substantive additions;
  MISSING = substantive additions absent (not proof of functional loss — supersession may
  explain it); CONFLICTED = mixed/partial evidence needing semantic review (NOT a Git
  conflict-marker state).
- No fetch was performed; remote freshness is unverified. No checkout, merge, rebase,
  cherry-pick, reset, stash, commit, push, or tracked edit occurred.
- Precondition: HEAD `f16c8e0df871dc8b0ffbc6c112a3a78c2ce8405f` on
  `fix/qa-p2-sheet-default-closed` with **5 modified + 2 untracked files** belonging to other
  in-flight work — preserved untouched, and a hard constraint on any integration approach.

## 2. Inventory counts (FACT, audit 2026-10-06)

| Metric | Count |
| --- | --- |
| Commit rows inventoried | 448 |
| PRESENT | 191 |
| MISSING | 75 |
| CONFLICTED | 182 |
| Reachable commits (7-day `--all` scan) | 313 |
| Unreachable commits (≥ 2026-09-29) | 135 |
| `git fsck --no-reflogs --unreachable` | exit 0, 2684 unreachable objects, no corruption |

Counts measure retained patch/path evidence only — **75 MISSING rows are not 75 proven
feature regressions.** The semantic priorities in §3 identify the stronger functional gaps.

## 3. Semantic recovery priorities (FACT source evidence / PROPOSED action after approval)

| Source commit | Feature | Current source evidence | Assessment |
| --- | --- | --- | --- |
| `ff75892210be` (recovery lane) | 5→12 saved-layer persistence cap | `src/pages/app/MapPage.tsx:1695` resets >5 layers to two defaults; `:2094` caps at 5 | MISSING behavior; selectively recover while preserving dirty MapPage. |
| `a6a909c19f73` (merged PR #316) | Claims-only super-admin; invalid ID-token 401; storage tenant metadata check | `firestore.rules:65` still reads email for super-admin; `storage.rules:15` owner-only write lacks metadata check; `server.ts` lacks added invalid-token 401 | MISSING in current checkout, available on resolved trunk; **security review required before adoption.** |
| `17dee8fc41c4` (merged PR #316) | Authenticated spatial analysis; owner-checked note delete; onboarding escalation prevention | Partial unchanged lines match; added guard implementation differs current `server.ts`/`firestore.rules` | CONFLICTED patch evidence with clear missing guard blocks; selectively integrate after security review. |
| `fcdf546edc30` (merged PR #316) | WeakMap AABB / stringified-geometry cache | `src/utils/spatialFilter.ts` has no WeakMap; `JSON.parse` still at `:120` | MISSING cache; performance validation required if adopted (plan §Performance). |
| `df82eec9d385` (merged PR #316) | ConfidenceBadge tier icons, WCAG AA contrast, SR labels | `src/components/ui/ConfidenceBadge.tsx` lacks `showIcon` and icon imports | MISSING badge enhancement. |
| `b6818549c848` (merged PR #316) | Keyboard/focus semantics: street view, bookmarks, preset selector | AddBookmarkDialog lacks close-modal-overlay label; StreetViewCard lacks activate label; five paths differ | MISSING a11y additions / CONFLICTED overall patch. |
| `ee998515deae` (merged PR #315) | Floating GIS controls fixed 16px right offset | Dirty MapPage `:6062,:6316,:6365,:6626` already fixed-offset | PRESENT in dirty worktree; retain — do not replay over dirty file. |
| `7df74ec189d6` + follow-ups (recovery lane) | Shared `authGuard` + route adoption, tested with injected fakes | `src/server/authGuard.ts`, `scripts/auth-guard.test.ts` absent; `server.ts` does not import shared guard | MISSING module; large security-boundary change — inspect dependencies, no blanket replay. Consumed by plan Task 1. |
| `63449f072b72` (CLOSED unmerged PR #263) | Landing redesign, workspace enhancements, network walkshed, statutory-departure/infill screen, 4 agent tool modules | Named files absent (`FaqSection`, `SpatialMetricsStrip`, `pricing.ts`, `networkWalkshedEngine.ts`, `StatutoryDepartureService.ts`, …) | Unmerged feature lane; recover selected product behavior with current contracts. Closed PR ≠ feature approval or rejection. |
| `map_recovery_state_persistence` (tip `8b1fc54`) | Ownership-aware hydration persistence | `src/types/mapStateOwnership.ts`, `src/utils/mapStatePersistence.ts` absent; current hooks use another architecture | CONFLICTED/supersession unresolved — compare behavior; do not restore old architecture just because files are absent. |
| Historical FloatingMapFAB / MapCompass | Standalone controls + compass | `UnifiedMapControlStack.tsx:6-25` consolidates both; `MapPage:6382`, `MapStatusZone.tsx:145` document retirement | **Intentionally superseded — DO NOT restore.** |

## 4. Upstream divergence and rebase risk (FACT, re-captured 2026-10-06 13:42 +0200)

- `git rev-list --left-right --count HEAD...origin/master`: **0 unique commits ahead / 1
  unique commit behind** — `origin/master` `c7b4d20` (12:42:21 +0200, Ferdi Davids,
  parents `624813c`+`f7f393b`, 11 files +812 −64) is a duplicate parallel merge of this
  branch; `git merge-base --is-ancestor f7f393b origin/master` confirms **all 8 recovery
  commits are reachable from trunk**. (Earlier snapshots recorded 8 ahead / 0 behind and,
  before that, 7/27 — superseded; graph divergence here is not lost features.)
- `git cherry -v origin/master HEAD`: exit 0, **zero rows** — no patch on this branch is
  absent from trunk. Bare `git cherry` without an upstream exits 129 (no tracked upstream).
- **Local `master` has diverged from the remote:** `git rev-list --left-right --count
  master...origin/master` → **`1 1`** — local `master` `db2c6ae` (Gemini CLI Agent,
  12:36:15 +0200) and remote `c7b4d20` are the *same* merge (identical parents
  `624813c`+`f7f393b`, identical 11-file +812 −64 stat) with different SHA, author and
  message. Do not reconcile or force-push without explicit approval.
- **Patch equivalence (patch-id, 2026-10-06 13:00):** 4 MATCH — `f6a5828`←`6a4f8c5`,
  `dfcb60a`←`8ed02d9`, `b237fae`←`f33d6b9`, `b2d8693`←`d5ab4fb`. 2 explained DIFF —
  `e8bb8b5`≠`f16c8e0` (context shift only: base `624813c` already contains trunk sheet fix
  `283a929`; reflog `@{7}`→`@{6}` shows a message-only amend, same patch-id
  `dd9d7575…`) and `9a869cf`≠`8763497` (377 vs 378 insertions — the conflict resolution
  kept both sections). The earlier "e8bb8b5←f16c8e0 patch-equivalent" claim was wrong on
  the mechanics (it is graph-absorbed, not patch-identical).
- Trunk freshness was re-fetched; record the capture timestamp with any re-diff — figures
  above were true at 13:42 +0200 and will rot after the next fetch.

## 5. Recovery strategy (approved — plan §Git recovery items 1–8; execution record in §7)

1. Preserve current dirty tracked + untracked files (hash manifest already taken by root).
2. Start a **separate recovery branch/worktree from dynamically resolved trunk**
   (`git rev-parse --abbrev-ref origin/HEAD`) only after plan approval; never work on trunk.
3. First reconcile merged trunk improvements (§3 rows marked available on trunk), then
   selectively port unmerged feature behavior by dependency order (plan §Dependency graph).
4. Avoid whole-tree copying and blanket cherry-picking of `63449f072b72` (contains unrelated
   docs inventories, archived governance, generated artifacts, intentional retirements).
5. Keep dirty control offsets, closed narrow sheet, and both new QA scripts intact. Do not
   resurrect retired instruction directories or superseded controls.
6. Review every recovered security-boundary change explicitly; run the actual package.json
   gates (`npx tsc --noEmit`, `npx eslint "src/" --quiet`, `npm run test:quality`,
   `npm run security:scan`) — `docs/git-and-ci.md` still conflicts with AGENTS.md on scripts,
   so verify script existence rather than trusting prose.

**Rejected from automatic recovery** (excluded, not claimed user-rejected): generated QA
trace archives/screenshots; `.docs-research` inventories; obsolete `.agents/ORIGINAL_REQUEST.md`
and retired tool configs; machine-specific `.claude/settings.json`; unrelated dependency bumps
(react-resizable-panels 4.14.1 vs current pin); historical false audit assertions; duplicate
FloatingMapFAB/MapCompass controls.

## 6. Evidence locations and verification record

- Machine-local (gitignored — not tracked governance): `.ai-memory/evidence/2026-10-06-full-feature-recovery/full-feature-audit-git.md`
  (full 448-row inventory), `.ai-memory/evidence/2026-10-06-full-feature-recovery/git-audit-commit-evidence.json` (per-path evidence,
  no source text/credentials), `.ai-memory/evidence/2026-10-06-full-feature-recovery/git-audit-prs.json` (100 PRs),
  and the `git-audit-*.txt` raw diagnostics in that same evidence directory.
- VERIFIED RESULT (audit session): all listed Git diagnostics ran read-only; only ignored
  `.ai-memory` artifacts were written. NOT RUN: tests/build/security gates (read-only
  inventory phase).
- This report paraphrases that audit; where any number matters operationally, re-run the
  stated command on the day of use.

## 7. Task 0 execution record (VERIFIED RESULT, 2026-10-06 08:50 +0200)

### 7.1 Preservation and hash verification

- **13 immutable refs created** under `refs/cape/20261006-*` via `git update-ref` (all resolved,
  none missing): `start-head` `f16c8e0df871…`, `trunk-cached` `624813cfb049…`, and 11 recovery
  tips (`a11y-merged` `17dee8fc41c4`, `authguard` `7df74ec189d6`, `superrules` `a6a909c19f73`,
  `merged-b` `b6818549c848`, `cherry-differ` `cca0bf2a3013`, `merged-c` `df82eec9d385`,
  `ee99-row` `ee998515deae`, `weakmap-aabb` `fcdf546edc30`, `layer-cap` `ff75892210be`,
  `6344-row` `63449f072b72`, `283a-row` `283a92900200`). These refs must never be deleted
  (plan §Git recovery item 8).
- **Backup hashes verified:** all 7 entries in `.ai-memory/full-feature-recovery-20261006T075537+0200/manifest.json`
  match their preserved copies (sha256 via python3 — `sha256sum` unavailable on this host), and
  all 7 live worktree files are **SAME** as their snapshots: no drift, no newer-user-edit
  reconciliation needed.

### 7.2 Fetch and trunk re-resolution (plan §Git recovery item 2)

- Ran `git fetch origin --prune` **after** preservation. Re-resolved trunk dynamically:
  `git rev-parse --abbrev-ref origin/HEAD` → `origin/master`; tip `624813cfb049d6aa89ad6f30140e5f75375cd02c`.
- **Trunk unchanged vs the cached audit snapshot:** `git rev-list --left-right --count HEAD...origin/master`
  → `7 27` (identical to §4; cached-vs-fresh `0/0`). Divergence facts in §4 remain authoritative.
- Remote housekeeping observed (other lanes' branches added/deleted by fetch) — none touched.

### 7.3 Recovery-base decision (PROPOSED CHANGE, applied on approval)

**Decision: recovery base = `origin/master` @ `624813cfb049`, with user work ported as
reviewed patches on top — not the reverse.** Rationale:

1. Plan §Git recovery item 4: prefer adopting the current trunk baseline plus reviewed user
   patches over replaying equivalent commits. `git cherry` shows 5 of 7 current-only commits
   already have trunk patch equivalents (§4), so trunk already contains most user work plus the
   merged security/a11y fixes (`a6a909c19f73`, `17dee8fc41c4`, `df82eec9d385`, `b6818549c848`).
2. The two non-equivalent commits (`cca0bf2a3013` docs, `f16c8e0df871` sheet default) plus the
   7 dirty/untracked files are **the** delta to port selectively; the sheet default additionally
   exists on trunk as rebased `283a92900200` (§4), so only the genuinely-unique hunks get applied.
3. The dirty `fix/qa-p2-sheet-default-closed` checkout stays untouched as the preservation
   source; recovery proceeds on a dedicated `feat/*` branch in a separate worktree (plan §Git
   recovery item 3) — no branch switch in the dirty worktree, no whole-file restore over user
   edits, no history rewrite.
   **SUPERSEDED (13:00):** the integration actually ran in the **main worktree** on
   `feat/full-feature-recovery` (see §7.4); the separate-worktree plan was not followed.

Selected/rejected hunks for each ported file will be recorded here during application (§7.5).

### 7.4 Actual integration path (VERIFIED RESULT, re-captured 2026-10-06 13:42 +0200)

**Correction:** the previous revision recorded the planned duplicate-worktree path
(`feat/capewise-full-feature-recovery-20261006` in a sibling worktree). That worktree was
created but never used for the integration — it remains an empty backup at `624813c` and was
kept untouched. The recovery was executed instead in the **main worktree** by a parallel
session (external actor); this section reports what actually happened, per proof discipline
(AGENTS §10: report reality, not plan).

- **Branch:** `feat/full-feature-recovery`, created from `origin/master` `624813cfb049` in
  `/home/mr/Desktop/firebase-project` (main worktree). Final state (13:42:29 +0200): **f7f393b**,
  `git rev-list --left-right --count HEAD...origin/master` → **`0 1`** — all 8 recovery commits
  are now ancestors of origin/master (c7b4d20 absorbed them; `git cherry -v origin/master HEAD`
  empty, no `+` rows). `git status --short`: **11 untracked** (5 × `docs/ai/*` this commit set +
  `a.txt`/`b.txt`/`c.txt` 1-byte junk + `scripts/auth-guard.test.ts` + `scripts/security-guardrails.test.ts`
  + `src/server/authGuard.ts`) and **9 modified tracked governance files** (+142 −6, concurrent
  actor — never staged). No `CHERRY_PICK_HEAD`, no `index.lock`. Conflict markers: the only
  `^=======$` in `docs/testing/app-map-qa-report.md` is at **:359** — a false positive inside the
  §14 code fence; the real resolved block is :440–457 (see bullet below).
  (Supersedes the earlier "final state 9a869cf, ahead 6, clean apart from 7 untracked".)
- **Sequence (FACT from `git reflog` + `git log`):** the parallel session first committed
  `8763497` "docs(qa): record independent verification pass (section F)" on
  `fix/qa-p2-sheet-default-closed` (tip `f16c8e0` → `8763497`), then created
  `feat/full-feature-recovery` from `624813c` and cherry-picked in order:
  `f16c8e0` → `2dfc27c` → amended to `e8bb8b5` "fix(map): anchor floating GIS controls to
  right-4, drop dead desktopWidth state" (intermediate `2dfc27c` absorbed, absent from log),
  `f6a5828` perf(map) defer aerial basemap/lazy workstation, `dfcb60a` fix(map) layer group
  headers, `b237fae` perf(index) preconnect, `b2d8693` fix(qa) lighthouse cold-load, then
  cherry-picked `8763497` → **conflicted (UU) on `docs/testing/app-map-qa-report.md`** →
  resolved and completed as `9a869cf`.
- **Conflict resolution (FACT):** both sections were kept — the zone-audit section
  `# Engagement 2026-10-04 (cont.) …` at `docs/testing/app-map-qa-report.md:440` and
  `## F. Independent verification pass (2026-10-04, second reviewer)` at `:460` both present,
  zero conflict markers. Note `8763497` and `9a869cf` share a subject; the pre-cherry-pick
  `8763497` exists only on `fix/qa-p2-sheet-default-closed` (that lane's tip — untouched).
- **Amend chain (FACT from reflog, 13:42 re-capture):** `2dfc27c` (`commit (cherry-pick): fix(map):
  sheet starts closed below 1024px (Gate 1 P2)`, reflog `@{7}`) was amended in place to `e8bb8b5`
  (`commit (amend)`, reflog `@{6}`) — same patch-id `dd9d7575aa2ab7267d1616ac3ec02a1d2870c3ff`,
  message-only amend. Intermediate `2dfc27c` never appears in `git log`.
- **Duplicate merges (FACT, 13:42):** after this branch, the same change set was merged **twice**:
  local `master` `db2c6ae` (Gemini CLI Agent, 12:36:15, +812 −64) and remote `origin/master`
  `c7b4d20` (Ferdi Davids, 12:42:21, +812 −64) — identical parents (`624813c` + `f7f393b`) and
  stat, different SHA/author/message. `origin/master` (c7b4d20) is the authoritative trunk;
  local `master` (db2c6ae) has diverged (`1 1` vs origin/master) and is left untouched.
- **Worktrees (FACT, `git worktree list`, 13:42):** 5 — main `/home/mr/Desktop/firebase-project`
  (this branch @ f7f393b; `master` @ db2c6ae same repo), `capewise-integration` @ b681854,
  `capewise-recovery-20261006` @ 624813c (the unused sibling worktree), `firebase-project-qa-1003`
  @ 624813c (detached), `.qoder/worktrees/app-map-qa-verify` @ f04fa71.

### 7.4b Preservation coverage after integration (VERIFIED RESULT, 2026-10-06 13:42 +0200 re-hash)

Fresh re-hash of all **7/7** manifest entries in
`.ai-memory/full-feature-recovery-20261006T075537+0200/manifest.json` (sha256 via python3)
against the live worktree:

| File | Result | Detail |
| --- | --- | --- |
| `src/components/map/LayerPanel.tsx` | SAME | byte-identical to preserved snapshot |
| `index.html` | SAME | byte-identical |
| `scripts/qa/run-lighthouse-dual-benchmark.mjs` | SAME | byte-identical |
| `scripts/qa/verify-lazy-regressions.mjs` | SAME | untracked, still present, byte-identical |
| `scripts/qa/verify-truncation-and-zoom.mjs` | SAME | untracked, still present, byte-identical |
| `src/pages/app/MapPage.tsx` | DIFF **+14 −3** | expected integration delta, see below |
| `docs/testing/app-map-qa-report.md` | DIFF **+21 −1** | mostly additions, see below |

- **MapPage `+14 −3`:** includes the pre-existing integration delta (sole deleted line
  `const [isPanelExpanded, setIsPanelExpanded] = useState(true);` → lazy
  `matchMedia('(min-width: 1024px)')` initializer, `src/pages/app/MapPage.tsx:557-560`, doc note
  `:69`) plus the later `resolveApiUrl` tile fix (f7f393b: import `:402`, contours tile `:4829`,
  properties tile `:5023`). Both intended behaviors coexist: trunk sheet fix (matchMedia init
  `:560`, `isPanelExpanded` `:557`) **and** floating-gis fix (`right-4` classes `:4256`,
  `:7017`, comments `:75-80`).
  (Correction, 13:42 re-diff vs snapshot: a table revision earlier today recorded `+11 −1`;
  the fresh diff against the preserved snapshot is **+14 −3**. Both supersede the older
  "14 diff lines, additions only" session note. The +3 extra deletions are the three lines
  f7f393b replaced in the tile-URL paths.)
- **qa-report `+21 −1`:** zone-audit section `:440` **and** section F `:460` both present;
  conflict was resolved by keeping both, not by choosing one. (Supersedes the earlier
  `+20 −0` figure: the one deletion and one extra addition come from the post-snapshot
  concurrent-actor edits tracked in §4/status.)

### 7.5 Verification command tails (VERIFIED RESULT, re-captured 2026-10-06 13:42 +0200)

State facts (f7f393b, 0/1 vs c7b4d20, empty cherry) are in §4/§7.4. Fresh command tails:

```
$ git rev-parse --abbrev-ref origin/HEAD && git rev-parse origin/master
origin/master
c7b4d20d6ff73c1193b70df9006740f78e7b207f
$ git rev-list --left-right --count HEAD...origin/master
0	1
$ git cherry -v origin/master HEAD
(exit 0, zero rows — all 8 recovery commits absorbed into origin/master)
$ git for-each-ref 'refs/cape/*' | wc -l
13
```

Package gates (VERIFIED RESULT, 2026-10-06 12:17:54–12:19:20 +0200, Node v24.15.0, all exit 0;
output tails in `/tmp/opencode/gates/`):

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | 0 errors (empty output) |
| `npx eslint "src/" --quiet` | 0 problems (empty output) |
| `npm run test:quality` | `SUMMARY passed=40 failed=0` |
| `npm run security:scan` | gitleaks 649 commits / 71.80 MB, 18.9s, `no leaks found` |

Caveats: local Node v24.15.0 vs CI Node 22 (`.github/workflows/ci.yml`); the gates ran against
the pre-f7f393b tree — re-run `tsc` + `eslint` before the §11 docs commit.

### 7.6 Cherry-pick provenance, patch-id ledger and per-commit stats (VERIFIED RESULT, 2026-10-06 13:42 +0200)

**Cherry-pick source map (VERIFIED RESULT, `git log`/`git cherry` + source existence check):**
all six reused sources exist in the repository and are NOT-IN-MASTER; the two new commits have
no upstream source.

| Recovery commit | Source |
| --- | --- |
| `e8bb8b55b4b95ea8daac00a058f690ab77fc1feb` | `f16c8e0` (message-only amend of `2dfc27c`, §7.4) |
| `f6a5828568c9ec4f36a9c516330240009d302bf7` | `6a4f8c5` |
| `dfcb60a34037537e03f5c5a87bd378df012b28c9` | `8ed02d9` |
| `b237faeb9502791fdb5410e5d990271a61ab51b3` | `f33d6b9` |
| `b2d8693c5e6969931668dd900ca7153492840864` | `d5ab4fb` |
| `9a869cfe2d4abfc26795a080c438b6a338b9c676` | `8763497` |
| `b693f9ec1519e73a735edef7366495f288c76b7b` | new (no source) |
| `f7f393bea54132f43e965c200cb13004b2326787` | new (no source) |

**Patch-id ledger (VERIFIED RESULT, `git show <sha> | git patch-id --stable`, cross-checked in §4):**

- MATCH (4): `f6a5828←6a4f8c5`, `dfcb60a←8ed02d9`, `b237fae←f33d6b9`, `b2d8693←d5ab4fb`.
- DIFF, explained (2): `e8bb8b5≠f16c8e0` — context shift only (base 624813c already contains trunk
  `283a929` sheet fix); same patch-id `dd9d7575aa2ab7267d1616ac3ec02a1d2870c3ff` after the
  message-only amend (§7.4 amend-chain bullet). `9a869cf≠8763497` — 377 vs 378 insertions;
  the cherry-pick conflict resolution kept both qa-report sections (§7.4 bullet 3).
- The older claim that `e8bb8b5←f16c8e0` was a plain patch-equivalent cherry-pick is superseded
  (§4).

**Membership vs trunk (VERIFIED RESULT, `git branch -r --contains` / `git cherry` against
origin/master):**

- Selected/in-master: `283a929` (sheet fix), `ee99851` (right-4 trunk base), `7a3b23d`,
  `630546c` (merge of PR #301).
- Rejected/not-in-master (6): `0621ecd`, `325e216`, `38a98c5`, `90b3f2a`, `24cd72b`, `cca0bf2`
  (trunk `7a3b23d` wins).

**Refs (VERIFIED RESULT, 13:42 +0200):** `git for-each-ref 'refs/cape/*'` → 13 refs
(`20261006-start-head`→f16c8e0, `20261006-tip-283a-row`→283a929, `20261006-tip-6344-row`→63449f0,
`20261006-tip-a11y-merged`→17dee8f, `20261006-tip-authguard`→7df74ec,
`20261006-tip-cherry-differ`→cca0bf2, `20261006-tip-ee99-row`→ee99851,
`20261006-tip-layer-cap`→ff75892, `20261006-tip-merged-b`→b681854, `20261006-tip-merged-c`→df82eec,
`20261006-tip-superrules`→a6a909c, `20261006-tip-weakmap-aabb`→fcdf546,
`20261006-trunk-cached`→624813c). Tags (3): `pre-maplayout-baseline`→d1ea5c9,
`pre-maplayout-composition-2026-10-02`→554e086, `recovery-task0-start-20261006`→f16c8e0.

**Per-commit stats (VERIFIED RESULT, `git show --stat`):**

| Commit | Stat |
| --- | --- |
| `e8bb8b5` | `MapPage.tsx` +9 −3 |
| `f6a5828` | `MapPage.tsx` +82 −37 |
| `dfcb60a` | `LayerPanel.tsx` +11 −3 |
| `b237fae` | `index.html` +7 −4 |
| `b2d8693` | `scripts/qa/run-lighthouse-dual-benchmark.mjs` +43 −7 |
| `9a869cf` | `docs/testing/app-map-qa-report.md` +377 (source `8763497` = +378) |
| `b693f9e` | 2 new scripts +268 (`scripts/verify-lazy-regressions.mjs` 146 lines, `scripts/verify-truncation-and-zoom.mjs` 122 lines) |
| `f7f393b` | 6 files +15 −10 (resolveApiUrl fix) |
| `db2c6ae` / `c7b4d20` | duplicate merges, 11 files +812 −64 (§7.4) |

Branch commit order (`git log --oneline -3` at 13:42 +0200): `f7f393b`, `b693f9e`, `9a869cf`.
