<!--
FILE: docs/audits/frontend-overhaul/2026-10-22/IMPLEMENTATION_PLAN.md
PURPOSE: Scoped frontend remediation plan and interview decisions for the 2026-10-22 run.
LAST-VERIFIED: 2026-10-22
CHANGE NOTES: Created after upstream isolation, source inventory and baseline checks.
-->

# Frontend overhaul — execution plan

## Scope and decisions

- Task: user-authorized frontend overhaul, map first; DISCOVER → AUDIT → PLAN → IMPLEMENT → VERIFY.
- Baseline: `b22bbd8`; branch `feat/frontend-overhaul-20261022`. Parent orchestrator owns integration and all browser automation.
- Owner chose a fresh upstream worktree rather than mixing PBI-029 changes into this task. Original staged/unstaged work is excluded and preserved.
- Owner chose an existing non-production authenticated environment, then deferred supplying its URL/sign-in method. No emulator provisioning, credential use, authentication bypass or live-tenant testing is authorized.
- Source inspection establishes `/app/map` is guest-accessible. Guest QA is allowed; role/persistence/export end-to-end QA is blocked until an approved target is supplied.
- Native Antigravity Boost and Context7 are not exposed here. Available OpenCode specialists are used honestly, not represented as native Boost. Read-only research uses Firecrawl.
- No commits, publication, deployment, backend/schema/CRS/rates changes, rebranding, new dependencies, or governance rewrites.
- Missing requested `PROJECT_MAP.md` is recorded, not invented. Existing `PROJECT_STRUCTURE.md` and source imports provide navigation. Historical dossiers are not fresh verification.

## Acceptance and evidence rules

No defect is VERIFIED_FIXED without reproduction, targeted correction, original-condition retest and relevant regression checks. Source-only hypotheses remain distinct. Screenshots/logs live in ignored `.ai-memory/evidence/frontend-overhaul-20261022/`; this directory owns portable summaries. Full WCAG compliance, field INP or GPU pacing will not be claimed from automated tests.

## Batch A — restore narrow-map access

- **Goal/defect:** restore discovery/layer access below 1024px; FO22-001.
- **Files:** `src/components/layout/WorkspacePanelLayout.tsx`; focused Playwright regression.
- **Risk/dependencies:** medium UI interaction risk; preserve controlled callbacks, desktop panels and map state. Requires guest browser reproduction before implementation.
- **Approach:** expose the existing discovery toggle in the mobile/tablet branch; reuse existing labels, tokens and focus behavior. No GIS or persistent state changes.
- **Tests:** cold-load 320/390/768/1024/1440 widths; open/close, keyboard activation, Escape and focus; map canvas and navigation remain available.
- **Rollback:** reverse only the scoped patch after inspecting current diff; never reset user work.
- **Acceptance:** discovery opens from closed narrow view; controls stay within viewport; desktop affordance and map gestures remain intact.

## Batch B — shared contrast and modal reliability

- **Goal/defects:** FO22-002..005; primary hover, semantic notification text, export-dialog theme/reflow, confirmation return focus.
- **Files:** `Button.tsx`, `Toast.tsx`, `ConfirmDialog.tsx`, `ExportChoiceDialog.tsx` under `src/components/`; test-only isolated fixture/spec. Only reproduced issues proceed.
- **Risk/dependencies:** shared consumers across map/deals/settings; no prop contract changes. Preserve caller-provided focus handlers and export callbacks. Use existing tokens, not a parallel palette.
- **Approach:** AA-capable primary hover; opaque readable toast foregrounds with semantic accents retained; theme-flipping export surface/text pairs; captured opener fallback only when caller does not handle return focus.
- **Tests:** rendered contrast in both themes; hover/focus/disabled/loading; export scope/format callbacks and zero-row/busy guards; 320×320, 320×568, 667×320, 1440×900 reflow; Tab/Shift+Tab/Escape/return focus. Isolated fixtures do not authenticate or export real records.
- **Rollback:** reverse only changed component/test hunks; maintain baseline evidence.
- **Acceptance:** applicable text ≥4.5:1, no clipped essential controls, accessible keyboard containment/restoration, unchanged callbacks and public APIs.

## Batch C — investigate remaining map surfaces

- **Goal/defects:** FO22-006..010; toolbar clipping, overlay state mismatch, embedded rail positioning, camera commands, drawing editor scroll.
- **Files:** exact scope only after reproduction/inspection; no speculative rewrites.
- **Risk:** camera/overlay/persistence changes can affect GIS workflows. Pause material decisions and do not modify calculations or data meaning.
- **Tests:** guest flows where reachable; isolated components otherwise; authenticated/saved-camera scenarios remain blocked.
- **Acceptance:** independently demonstrated corrections only; otherwise document reproduction/blocker and next safe action.

## Batch D — wider audit and final gates

- Inventory actual routes/shared consumers, distinguish mounted vs scaffolding/aliases/proposals, and record coverage exclusions.
- Run targeted Playwright assertions, source lint, TypeScript, quality regression, production build, secrets/security/compliance/governance and documentation checks actually defined in this checkout.
- Preserve baseline results separately from post-change results. Do not alter controls or unrelated debt to make a gate pass.
- Perform docs-writer checklist, final diff hygiene, recovery checkpoint and completion interview for genuine remaining decisions.
- Final outcome must be PARTIALLY VERIFIED/BLOCKED if authenticated coverage or required acceptance remains missing.

## Initial verified baseline

- `npm ci --ignore-scripts --no-audit --no-fund`: 1168 packages installed; lockfile unchanged.
- `npx tsc --noEmit`: PASS, exit 0.
- `npx eslint src/ --quiet`: PASS, exit 0.
- `npm run test:quality`: PASS, 66 tests; embedded quality regression `SUMMARY passed=40 failed=0`.
- Local server uses port 3012, no existing environment secrets copied. Firebase client points to unavailable loopback emulators as an additional no-live-datastore guard; no emulators are provisioned.
- Guest map loaded at 320×568 through real MapLibre. Source catalog at 320×568 had document width 320 and no measured horizontal offenders. This is not complete state/contrast coverage.

## Execution outcome (2026-10-22)

- Batch A (narrow discovery) and Batch B (shared contrast/modal reliability) were **implemented and verified**; see DEFECT_REGISTER.md for per-defect evidence and gate table. Batch C (remaining map overlays/camera) and Batch D (wider audit) remain, with role-dependent coverage blocked pending an approved test target.
- Implemented scope is 6 files: `WorkspacePanelLayout`, `DockedHUDToolbar`, `Button`, `Toast`, `ConfirmDialog`, `ExportChoiceDialog`, plus new dev-only regressions and this audit dossier. No GIS, coordinate, rates, authorization, or data-semantics changes.
