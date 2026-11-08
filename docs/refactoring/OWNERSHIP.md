<!-- FILE: docs/refactoring/OWNERSHIP.md | PURPOSE: Live file-ownership ledger for the map workspace UX redesign mission (concurrent-session coordination) | LAST-VERIFIED: 2026-11-08 -->
# File Ownership Ledger — Map Workspace UX Redesign

Branch: `feat/map-workspace-redesign-v2` (checkpoint commits `9d2ae06e`, `b685381c`)
Started: 2026-11-08. Coordination rule: before editing any file, re-check `git status`;
never touch a file another session holds dirty; claim files here before P-phase edits.

## Claimed by this mission

(none yet — updated as phases claim files)

## Held by other sessions (DO NOT TOUCH)

- `README.md` — landing-copy session (observed dirty 2026-11-08 ~09:00)
- `src/components/landing/HeroSection.tsx` — same session

## Parked branches (superseded — cherry-pick source only, per owner decision 2026-11-08)

- `feat/map-redesign-tokens` (worktree u1) — overlaps landed PRs #581/#583
- `feat/map-redesign-ui-primitives` (worktree u2) — same
- `feat/map-redesign-map-surface` (worktree u3) — same
- `feat/map-workspace-v2` — unmerged workspace-store refactor; candidate foundation for P3
