# Task 3 report — Planner NL extraction for tax queries

STATUS: DONE_WITH_CONCERNS
Commit: f9e1cac72032c6d8568bea2477d0eac9e72a05ea
Branch: feat/udz-tax-dossier-hardening (base 8b3ca2ef0fac6d1707e54284ba8e8831234758c4)

## What was done
Replaced the hardcoded `capexZar: 10000000, projectType: 'refurbishment'`
planner input for `tax_udz_inquiry` with deterministic extraction from the
query text, with validated documented defaults.

`src/agent-core/planner/deterministicPlanner.ts`:
- New export `extractTaxInputs(query): { capexZar: number; projectType: UdzProjectType }`
  (plus exported `DEFAULT_TAX_CAPEX_ZAR = 10_000_000`, `MAX_TAX_CAPEX_ZAR = 10_000_000_000`).
- Amount parsing (case-insensitive, first valid amount wins): optional `R`
  prefix (`R 25 m` ok); `10m / 10 million / 10,000,000 / 10000000 / 2.5m`;
  k/m/b + thousand/million/billion multipliers; whole-Rand rounding.
  The pattern carries an optional sign so `R-5m` is seen and rejected (not
  silently re-read as `5m`), and a trailing `\b` so `13quad` never parses
  as an amount. No nested quantifiers (no ReDoS surface); no egress.
- Project-type keywords: refurbish/renovat/convert/upgrade/fit-out(/fit out)
  → `refurbishment`; new build/new erection/erect/construct/develop →
  `new_erection`; low-cost/low cost/affordable/rdp/low-income/low income →
  `low_cost_residential` (checked first, most specific). Default `refurbishment`.
- Validation: finite, > 0, ≤ 10_000_000_000, else default `10_000_000`.
  Invalid project types are unrepresentable (closed `UdzProjectType` union).
- `plan()` tax branch now uses `extractTaxInputs(query)`; `coord: center`
  passthrough unchanged (may be undefined, as before). Output shape unchanged.
- Header fixed: PURPOSE three → four intents; KEY ELEMENTS gains
  `extractTaxInputs`; RESPONSIBILITIES/DEPENDENCIES/CHANGE NOTES updated
  (dated 2026-09-14 Task 3 line). Type imported relatively from
  `../../types/tax`, matching the `taxUdzSimulator.ts` convention.

`scripts/test-udz-tax.ts` (append-only section 8 + import + header truthfulness):
- `R50m new building` → 50,000,000/new_erection; `refurbish … R2.5 million`
  → 2,500,000/refurbishment; `low-cost housing … R20m` → 20,000,000/
  low_cost_residential; `tax incentive?` → 10,000,000/refurbishment defaults;
  `R-5m`/`R0`/empty/`R`/huge `R999 billion` → default capex; `13quad` digits
  never parse; `R0 new erection` still extracts the project type.
- plan() end-to-end for `Calculate UDZ depreciation for a R50m new erection`
  yields step-1 input capex 50,000,000 + new_erection.

## Gates (all green)
- Pre-start `git status --short`: only `M src/App.tsx`,
  `M src/components/landing/PricingSection.tsx`, `M src/pages/app/MapPage.tsx`
  (known concurrent edits, untouched) — gate passed.
- `npx tsc --noEmit` → exit 0, no output.
- `npx eslint --quiet src/agent-core/planner/deterministicPlanner.ts scripts/test-udz-tax.ts` → exit 0.
- `npx tsx scripts/test-udz-tax.ts` → `TEST SUMMARY: 97 PASSED, 0 FAILED`
  (all pre-existing sections 1–7 still pass, incl. amount-less planner
  expectations; 18 new section-8 assertions pass). New passing lines quoted:
  - `✓ [PASS] R50m new building extracts capex 50,000,000 (got 50000000)`
  - `✓ [PASS] R50m new building extracts project type new_erection (got new_erection)`
  - `✓ [PASS] refurbish R2.5 million extracts capex 2,500,000 (got 2500000)`
  - `✓ [PASS] low-cost housing extracts project type low_cost_residential (got low_cost_residential)`
  - `✓ [PASS] Amount-less query keeps default capex 10,000,000 (got 10000000)`
  - `✓ [PASS] Negative R-5m falls back to default capex (got 10000000)`
  - `✓ [PASS] Section 13quad digits never parse as capex (got 10000000)`
  - `✓ [PASS] E2E plan step-1 input carries capex 50,000,000 (got 50000000)`
  - `✓ [PASS] E2E plan step-1 input carries new_erection (got new_erection)`
- Diff-check: commit contains ONLY the two allowlisted files
  (`git show --name-only HEAD` → `scripts/test-udz-tax.ts`,
  `src/agent-core/planner/deterministicPlanner.ts`). No push/reset/stash/clean;
  no subagents dispatched.

## Changed files (committed)
- `src/agent-core/planner/deterministicPlanner.ts`
- `scripts/test-udz-tax.ts`

## Concerns
- Mid-task, two NEW tracked modifications appeared that were absent from the
  clean pre-start check: `M public/maplibre-gl-shared.mjs`,
  `M public/maplibre-gl-worker.mjs`, plus untracked
  `public/maplibre-gl-shared.mjs.map` / `public/maplibre-gl-worker.mjs.map`.
  The diff is a minified vendor-bundle rewrite (build artifact regeneration by
  an external concurrent process — none of my commands write to `public/`:
  only `tsc --noEmit`, `eslint` without `--fix`, and the `tsx` test run).
  I did not touch, stage, or commit them; they remain dirty in the worktree
  alongside the 3 known concurrent edits. Next task implementer should confirm
  with the branch owner whether a concurrent build/dev-server is rewriting
  `public/` artifacts, and whether those files should be git-ignored.
- Minor judgment call: bare `develop` substring matches `developer`/`redevelop`
  (per brief's `develop (building)` keyword); accepted as specified.
- `R 25 m`-style bare-`m` suffix without an `R` prefix can theoretically read a
  radius-like `500m` as millions in a tax query; accepted per brief (`R`
  prefix optional, first valid amount wins).
