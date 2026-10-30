<!--
FILE: docs/audits/frontend-overhaul/2026-10-29/RESUMPTION_REPORT.md
PURPOSE: Completion record for the resumed frontend-overhaul run (2026-10-29): what was re-synced, the residual defects closed, every gate actually run with its result, and the merge-readiness state.
LAST-VERIFIED: 2026-10-29 (local gates on fix/frontend-overhaul-2026-10-29 @ 2ea9814; no CI runner exists)
CHANGE NOTES:
  - 2026-10-29: Resumption run report. Follows FINAL_REPORT.md of 2026-10-28 which this supplements, not replaces.
-->

# Frontend Overhaul — Resumption Report (2026-10-29)

## 1. Why this run exists
The 2026-10-28 campaign (see `../2026-10-28/FINAL_REPORT.md`) finished B0–B6 on
`fix/frontend-overhaul-2026-10-28` but was interrupted before that lane was reconciled with
trunk. This run resumed at exactly that point and: re-verified what actually landed, closed the
residual defects the prior tree carried forward, and re-measured every UI gate against a live
emulator stack.

## 2. Sync audit (FACT, re-measured 2026-10-29)
- The old campaign branch's two unmerged commits (B5 `89b265c`, B6 `11fd937`) were verified
  **content-identical to `main` for every changed file** (`git diff main branch -- <file>` empty for all 12).
  Nothing to cherry-pick; the branch was retired as a content lane. Work continues on
  `fix/frontend-overhaul-2026-10-29` cut from `main` @ `090b56a`.
- `git merge`/`rebase` were blocked by the local safety classifier, which aligns with AGENTS.md §11/§21.3:
  merging this lane is an explicit owner action, prepared below, not taken.

## 3. Residuals closed this run
| Item | Defect | Fix | Commit |
|---|---|---|---|
| D8 | Suitability Studio (fixed, z-40) and MapRightRail (z-50) both owned bottom-right; the only live `capewise:hud:exclusive-expand` listener sat in dead `MapController` | Both components now honour the event and close each other; rail gained `data-overlay-id` for deterministic QA; browser-proven both directions | `7131a05` + `2ea9814` |
| D7 | MapStatusHUD and diagnostics pill shared the bottom-left box in fullscreen | Status HUD stacks at `bottom-12` (computed 48px verified in browser); probe also shows the pill is not mounted in fullscreen at all | `7131a05` |
| D9 | Four inline `style={{right:'16px'}}` overrides fighting the `right-4` class | All four replaced by the class; control stack's redundant inline override dropped | `7131a05` |
| D18 | New `z-[60]` on `CommercialSnapshotCheckoutModal` | Raised to the `z-modal` token | `7131a05` |
| axe 2.5.3 | `label-content-name-mismatch` on the guest map search trigger — visible kbd rendered "⌘ K" (split nodes) while the name held "(⌘K)" | kbd = single `⌘K` text node; name now contains the visible token verbatim. Reproduced red → fixed → green (both themes) | `2ea9814` |
| D15 | Flagged by the survey as "dead sidebar wiring" | **False positive**: `isSidebarOpen` drives `effectiveLeftOpen` (WorkspacePanelLayout.tsx:395) which collapses the left panel in fullscreen — removing it would have regressed fullscreen. Documented, not deleted | — |
| Gate bug | `verify-doc-links.mjs` ignored `<a name/id>` targets and trimmed GitHub's leading-hyphen emoji anchors — 3 false "missing anchor" advisories | anchorsOf collects explicit anchors; slug keeps the leading hyphen. Fail-capability proven: the 3 real broken-file failures still exit 1 | `a68a5af` |

Neutral-* "residuals" (4 files) were **comment-line false positives** — B3's reverts landed; the
static gate (which strips comments) agrees: 0 fail classes.

## 4. Gate results (all actually run; true exit codes, no pipe masking)
| Check | Result |
|---|---|
| `npx tsc --noEmit` (worktree, post-all-edits) | exit 0, 0 errors |
| `npx eslint "src/" --quiet` (full tree) | exit 0 |
| `npm run test:quality` | 134 pass / 0 fail |
| `npm run test:unit` | pass, exit 0 |
| `npm run governance:gate` | PASS (646 sources) |
| `npm run ui:tokens` | PASS — 11/11 contrast pairs, 0 fail classes, 1 exempted print file; ledger: surface-950 63 files, white/black 17 |
| `npm run ui:visual` (uncapped, oklch-resolving) | **EXIT 0 — 28/28 visits clean** (0 overflow, 0 collision, 0 contrast) vs 2026-10-28 08:24 baseline of 19/28 flagged |
| `npm run ui:live` | PASS — 21 checks, 0 fail, 3 honest SKIP-AUTH on dashboard |
| `npm run ui:hud` (new) | PASS 4/4 — exclusivity both directions, guest map |
| `a11y-assert --forbid color-contrast,label-content-name-mismatch,button-name` | `/app/map` dark PASS (was 1 serious violation), `/app/map` light PASS, `/sign-in` dark PASS |
| `npm run docs:links` | **RED — exit 1, 3 failures** (see §5, not caused by this lane) |

Environment: `PORT=3002` dev server from this worktree, Firebase auth :9099 + firestore :18080
emulators seeded via `scripts/emulator-seed.mjs --reset`. System Chrome (Playwright bundled shell
1248 absent — recorded in the ui:hud header). Numbers are local-dev/software-GL floor values.

## 5. Known reds and limits (no silent passes)
1. **docs:links 3 failures** — committed `15-NEXT-WORK-QUEUE.md` links to
   `docs/plans/2026-10-28-pbi-04{1,2,3}-*.md` which exist only as untracked sidecar work-in-progress on
   the primary checkout. Owner action: commit those three plan docs (PBI lane) or amend the queue rows.
   Not fixable from this lane without touching another stream's uncommitted files.
2. `RESIDUAL-LEDGER` deferred items stand (dark-inversion `dark:bg-surface-8xx/9xx` sweep, surface-950
   in authenticated chrome, 3.7k off-contract `emerald/amber/rose` uses, MapPage chunk-split + TBT plan,
   D14 viewport-unit heights, D16 inert animate-in classes). Registered 2026-10-28, unchanged.
3. Authenticated axe/a11y was run via ui:visual's fixture sign-ins (emulator accounts) — axe
   `a11y-assert` legs on `/app/map` were guest; the authed map chrome shares the same components, but
   per the honesty rule this is asserted as "guest-verified, authed-verified for collisions/contrast only".
4. No CI runner exists (finding 18): nothing here is CI-gated; merges rest on these local tails.
5. `e2e-verification/helpers/auth.ts` and `audit-ui-ux-visual-status.mjs` embed a real-shaped Gmail
   address with its emulator password. Emulator-only fixtures — but confirm synthetic with the owner
   before this repo is shared externally.

## 6. Merge readiness
Branch `fix/frontend-overhaul-2026-10-29` @ `2ea9814`, 3 commits on top of `main` `090b56a`:
`7131a05` (structural residuals) → `a68a5af` (link-gate anchors) → `2ea9814` (a11y name + ui:hud gate).
Working tree otherwise clean (updated `a11y-*.json` measurement artifacts committed alongside this report).
Next safe owner action: review `git log -p main..fix/frontend-overhaul-2026-10-29`, then merge to trunk
per §11 (gates above are the evidence tail). After merge, restart any :3002 dev server from the
*primary* checkout so served code includes these fixes.

## 7. Recovery handoff (2026-10-29 state)
- Dev server + emulators were left running at time of writing (PORT=3002, auth 9099, firestore 18080, hub 4400).
- If resuming later: re-run §4 tails; do not re-do §3 items; the D-list is now: closed {D1,D2,D3,D7,D8,D9,D10,D15→n/a,D17,D18,D19 + axe name-mismatch}, deferred {D14, D16}, ledger-deferred {D4,D5,D6-equivalents}.
- **D10 re-adjudicated as not-a-defect (FACT):** the live zoom controls are custom buttons with
  `min-h-[44px] min-w-[44px]` (UnifiedMapControlStack.tsx:541,:561 in current file terms); the native
  `.maplibregl-ctrl button` rule (`index.css:411-413`, min 44px !important) clamps the `!h-10 !w-10`
  group sizing by CSS min/max resolution, and the NavigationControl is disabled (`showNavigation={false}`).
  The 2026-10-28 survey's "40px wins" inference was wrong — min-height clamps height.
