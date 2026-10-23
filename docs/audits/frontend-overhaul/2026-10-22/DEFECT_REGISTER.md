<!--
FILE: docs/audits/frontend-overhaul/2026-10-22/DEFECT_REGISTER.md
PURPOSE: Evidence-separated defect and residual-risk register for frontend remediation.
LAST-VERIFIED: 2026-10-22
CHANGE NOTES: Initial source findings; reproduction and closure require current browser evidence.
-->

# Defect register

All entries are this run's findings; the 2026-10-18 dossier is preserved as history. `ROOT_CAUSE_IDENTIFIED` denotes source evidence, not a browser pass. Owner/integrator: primary agent. No known P0 is established by this audit.

| ID | Severity / category | Route/component/source | Reproduction / expected vs actual / root cause | Implementation | Verification / dependency / risk |
|---|---|---|---|---|---|
| FO22-001 | P1 responsive access | Guest `/app/map`; `WorkspacePanelLayout.tsx:464-501,632-647`, `MapPage.tsx:568-571` | Cold-load below 1024px. Expected discovery/layers opener; discovery initializes closed and the opener exists only in desktop branch. Guest 320×568 accessibility snapshot contains no discovery opener. | VERIFIED_FIXED | Added in-flow labelled `Layers & discovery` action row + portalled Radix dialog sheet (Escape, focus containment, return to trigger). Regressions `frontend-primitives` discovery 320/390/768 and guest-map 390 PASS; desktop affordance preserved; map resize untouched. |
| FO22-002 | P2 text contrast | Shared `ui/Button.tsx:71,75`; primary/default consumers | Hover normal-size primary label. Expected ≥4.5:1; white on primary-500 calculates ~3.23:1. | VERIFIED_FIXED | Primary/default hover changed to primary-700; axe `color-contrast` clean on fixture light+dark primary-hover test PASS. Residual: explicit `hover:bg-primary-500` overrides in SignIn/SignUp/Register/Sources/Map3D/Deals pages remain (separate scoped change). |
| FO22-003 | P2 notification contrast | Root Toaster / `ui/Toast.tsx:73-77,138` | Render success/warning/info with descriptions. Expected readable text over map/page; semantic text on translucent same-color fill yields low contrast and depends on backdrop. | VERIFIED_FIXED | Semantic variants now use opaque theme-flipping surface + surface-900 text; semantic color retained for border/icon. axe `color-contrast` clean light+dark. |
| FO22-004 | P1 theme/reflow | Deals + map table export; `export/ExportChoiceDialog.tsx:149,252-300,393` | Open export in dark theme and short viewport. White labels meet inverted near-white surfaces; header/body/footer height budgets are independent and outer overflow is hidden. | VERIFIED_FIXED | Surface/foreground pairs now theme-flip; single bounded scroll region; axe within dialog clean light+dark at 320×320, 667×320, 1440×900; zero-row/busy guards and select->csv callback unchanged; rate/provenance copy preserved. |
| FO22-005 | P2 keyboard focus | Saved maps/roles/users/settings/map confirmations; `ui/ConfirmDialog.tsx:83-84` | Open from ordinary button, Escape/cancel. Expected return to opener; controlled Radix root has no trigger or default return target. | VERIFIED_FIXED | Captures opener in `onOpenAutoFocus`, restores on close unless caller supplies `onCloseAutoFocus`. Escape-return-focus test PASS light+dark; disconnected-opener guard preserved. |
| FO22-006 | P1 mode-menu clipping (REPRODUCED) | Map `DockedHUDToolbar.tsx` | Guest 320×568: open Select menu — first item rect x25 y175 w162 h32, but `elementFromPoint` at center is the MapLibre canvas; menu is an absolute child of the `overflow-x-auto` toolbar. | VERIFIED_FIXED | Reproduced, then owner approved replacing Select/Draw split controls with one portalled `DropdownMenu` trigger each. Menus now portalled/keyboard-collision-handled; fixture `mode menus escape clipping` 320+1440 PASS and guest-map menu/zoom/pan test PASS. Radix dismissal/Escape/focus-restore; no manual z-index. |
| FO22-007 | P1 candidate overlay wiring | Map toolbar/store vs `MapPage.tsx:892,1461,3440,4329,6013`; `MapLegend.tsx:117-142` | AI Query/buffer/legend buttons then Escape. Store and rendered local booleans diverge. | DISCOVERED | Source wiring; reproduce individual surfaces. State unification may need scoped approval if nonlocal. |
| FO22-008 | P2 candidate embedded sizing | `map/rail/MapRightRail.tsx:98-103,162-170`, `agent/UnifiedIntelligenceRail.tsx:341-347` | Open embedded agent alongside details. Child fixed viewport width escapes 320px parent slot. | DISCOVERED | Source mismatch; rendered bounds unverified. |
| FO22-009 | P1 candidate camera restoration | `MapPage.tsx:4388-4392,4302-4309,2643-2649` | Compare top/bottom 3D; restore saved camera. Some paths set React state while map uses initialViewState. | BLOCKED | Saved/authenticated scenarios require approved test target. No camera edits without evidence. |
| FO22-010 | P1 candidate dialog clipping | Drawings `drawings/EditDrawingDialog.tsx:128,320-329` | Open editor at short height. Local overflow-hidden defeats shared dialog scrolling. | DISCOVERED | Real route requires test environment; isolated reproduction needed. |
| FO22-011 | P1 candidate keyboard modality | App search `search/OmniSearchPalette.tsx:221-236,932-943` | Open search, Tab through ends, close. Ordinary div overlay lacks dialog focus containment/return. | DISCOVERED | Guest app search can be tested; no broad replacement until behavior examined. |
| FO22-012 | P2 provenance/status accuracy | Public `/sources` | Catalog labels metadata-only providers as live; current runtime shows operational Firestore despite client emulator unavailable. A successful URL/health probe is not dataset/auth/license verification. | DEFERRED | Separate provenance/diagnostics investigation; do not rewrite legal claims or backend contracts under a visual patch. |

## Coverage limits

User deferred existing non-production target. Role-dependent workspaces, saved-map restoration, persistence, uploads, paid exports and permissions are NOT VERIFIED. Legal/data research is separate evidence, never ingestion approval. Native screen reader, physical touch, Firefox/WebKit, real-device zoom and GPU metrics require explicit executed probes before being claimed.

## Gate status (this session, worktree frontend-overhaul-20261022)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | PASS |
| `npx eslint src/` + changed specs | PASS |
| `npm run test:quality` | PASS (66 tests) |
| `npm run build` | PASS (chunk-size warnings only) |
| `npm run governance:gate -- --dir .` | PASS |
| `npm run security:gate` (staged) | PASS — clean |
| Playwright `frontend-primitives` (dev fixture, both themes) | 16 PASS |
| Playwright `frontend-responsive` matrix (10 widths × 2 themes + 5 public routes) | 36 PASS (52 total with primitives) |
| Playwright `rrp-v4-layout.spec.ts` (trunk regression) | **BLOCKED — needs seeded Firebase emulators (:9099); fails in `signInViaUi` before any layout assertion** |
| `npm run docs:links` | PASS (0 gating failures) — two pre-existing links repaired with owner authorization |

Post-rebase state: branch rebased onto trunk `fdd78db` (react-resizable-panels v4 migration). The rebase produced no textual conflicts, but `tsc` initially failed because `node_modules` still held v2.1.7 while the lockfile requires 4.14.8; `npm ci` resolved it and all gates above were re-run green afterwards. Desktop v4 drag/collapse/persistence remain unexecuted (emulator-blocked), so trunk's layout regression is not re-certified here.

`docs:links` originally failed on two gating links unrelated to this work and owned elsewhere: `docs/audits/frontend-overhaul/2026-10-18/FINAL_REPORT.md → ../../../../qa_artifacts/app-map/02-mobile-360.png` (screenshot lives in gitignored `qa_artifacts/`) and `docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md → ../../PROJECT_MAP.md` (root `*.md` is ignored and has no negation, so the atlas exists only as an untracked local file and is absent from a fresh clone). With explicit owner authorization they were repaired by citing both targets as evidence text rather than linking absent files; the gate now passes with 0 gating failures and no document meaning changed.

## Open / blocked

- Authenticated + role coverage still untested (owner deferred the non-production target): saved workspaces, detail drawer, permission routes, real exports, uploads — not a pass.
- FO22-007..011 remain DISCOVERED/BLOCKED (overlay wiring, embedded-rail offset, camera divergence, EditDrawingDialog overflow, OmniSearchPalette dialog semantics) — each needs reproduction + approval before change.
- FO22-012 provenance/status accuracy deferred; residual `hover:bg-primary-500` overrides in public/auth pages are a separate approved sweep.

## Integration record

- `feat/frontend-overhaul-20261022` is 5 commits on top of trunk `fdd78db`, pushed with an explicit refspec. Its upstream now tracks `origin/feat/frontend-overhaul-20261022`, removing the earlier hazard where a bare `git push` would have targeted `origin/master`.
- PR **#484** opened against the dynamically resolved trunk (`master`): https://github.com/220631948/capewise/pull/484
- `docs:links` was repaired with owner authorization and passes with 0 gating failures; no gate was waived.
- The main checkout remains on `feat/pbi029-massing-and-feasibility-dossier` with a dirty tree owned by another session. It was never checked out, stashed, reset, or edited from this work.
- Trunk integration is the owner's review/merge decision. No force-push or history rewrite occurred.
- Repository CI cannot certify this branch: `CI & Security Checks` fails at job setup with zero steps in about 2 seconds on `master` (run 39777012898) and on every recent branch. CodeQL, PR Title Lint and PR Labeler also fail on `master`. These are pre-existing automation failures; the exact `validate` command list was run locally and passes. CI logs are not readable with the available token.
- `.gitleaks.toml` now excludes generated `dist/` and `dist-*/` output. CI builds before the filesystem gate, and gitleaks `dir` mode does not honour `.gitignore`, so bundled copies of already-scanned source produced false generic-api-key findings. A synthetic AWS-key control still triggers detection (exit 1), and source/history scanning is unchanged.
