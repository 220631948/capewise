<!--
FILE: docs/plans/2026-10-27-implementation-and-validation-plan.md
PURPOSE: Tasks, acceptance criteria and actual validation evidence for the fixes implemented in the 2026-10-27 assessment pass.
LAST-VERIFIED: 2026-10-27
AUTHORITY: Medium (implementation record for this pass)
CHANGE NOTES:
  - 2026-10-27: Authored with the assessment pass; validation tails are captured from the commands actually run in the isolated worktree.
  - 2026-10-27 (second batch): added the rates remediation, Lo19 PROJ fixture, lasso gate and derived formula text; validation re-run and recorded.
  - 2026-10-28: Added a separate merge-train recovery checklist; prior validation does not certify this checkout.
-->

# Implementation & Validation Plan — 2026-10-27

> **Plan ID:** `PLAN-2026-10-27-REPO-ASSESSMENT`
> **Base revision:** `5deb8e2` · **Branch:** `feat/repo-assessment-2026-10-27`
> **Status convention:** `Completed` · `In progress` · `Blocked` · `Not started`
> **Scope:** source fixes plus this document set. No commit, push, merge or deploy.

---

## A. Objective

Remove locally verifiable trust defects without touching the primary dirty checkout, the canonical
planning registers, or any deployed configuration. Every change must be covered by the existing
CI-run regression suite (`package.json:15`), and projection/valuation changes must be proven
against an external oracle rather than reasoned about.

## B. Task register

| ID | Task | Files | Acceptance criteria | Status |
|---|---|---|---|---|
| **T-01** | Gate `validateGeometry` on WGS84 range, Null Island, ring closure and ring arity before Turf evaluation; reject unsupported geometry types with an explicit reason | `src/services/SpatialComputationService.ts` | Out-of-range point, empty point, `[0,0]`, open ring and 3-point ring all return `isValid:false`; valid point and closed polygon return `isValid:true`; bowtie detection unchanged | **Completed** |
| **T-02** | Remove the fabricated solar fallback and the false `Tier-0 · CoCT Solar Model` badge; render a no-coverage card when `solarPotential` is absent | `src/components/env/SolarPotentialPanel.tsx` | No invented kW/MWh path remains; no CoCT-model claim; provider-present render unchanged | **Completed** |
| **T-03** | Delegate `TariffEstimator` statutory rates to `computeValuationMatrix(…, '2025')`; delete the local rate/rebate constants | `src/components/property/TariffEstimator.tsx` | No `0.006843` / `0.013686` / `residentialRebateZar` in the file; rates come from the canonical band table | **Completed** |
| **T-04** | Add regression coverage for T-01..T-03 | `src/services/planning/capewise-quality.regression.test.ts` | Three new checks; suite exits 0 | **Completed** |
| **T-05** | Record the dated assessment, defect register, plan and risk set | `docs/plans/2026-10-27-*.md` (4 files) | Documents agree with each other and with the code; `governance:gate` passes; no new `docs:links` failure | **Completed** |
| **T-06** | Verify Lo19 reprojection against a PROJ fixture | `cctOpenDataClient.ts`, regression check 40 | Fixture `45803.28, 3742119.36 → 18.5053429, -33.8047966` matches within `1e-4`; invalid/Null-Island input returns `null` | **Completed** |
| **T-07** | Remediate live hardcoded-rate sites | `valuationAppealService`, `siteAssemblyService`, `RatesScorecard`, `ValuationAppealStudioDrawer`, `CadastreDataTableModal`, `SpatialSuitabilityStudioDrawer`, `FeasibilityDossierService`, `SpatialComputationService` | Every computation delegates to the canonical matrix; zoning codes are passed through the canonical classifier; R1m probe = `312` residential / `893` commercial; no literal factors left in computations | **Completed** |
| **T-08** | Add tenant membership check to the imported-tile endpoint | `server.ts:4741-4793` | Cross-tenant tile request denied; regression test | **Blocked** — `server.ts` dirty in primary checkout (D-06) |
| **T-09** | Block lasso/box selection on any `isValid:false`, showing the reason | `src/pages/app/MapPage.tsx` | Invalid geometry does not select; `errorReason` is surfaced; valid closed rings unaffected | **Completed** |
| **T-10** | Add a canonical monthly-rates helper for callers that already know the rating category | `SpatialComputationService.coctMonthlyRates` | R1,000,000 residential = `312`, commercial = `893` (check 41) | **Completed** |
| **T-11** | Derive factor text in exports/UI from the canonical band table | `cadastreExportService.ts`, `ExportChoiceDialog.tsx`, `valuationAppealService.ts` | No literal `0.0063` / `0.0126` in generated or user-visible formula text | **Completed** |
| **T-12** | Correct the `TariffEstimator` header to match its unmounted state and mixed fiscal years | `src/components/property/TariffEstimator.tsx` | Header no longer claims a mount; rates FY2025, utilities FY2024/25 stated | **Completed** |

## C. Execution order used

1. Establish an isolated worktree from HEAD (primary checkout had 63 dirty entries).
2. Fix the service gate (T-01) and add its regression check first, so the stricter behaviour was
   proven before any UI change.
3. Fix the two components (T-02, T-03) and their static regression guards.
4. Reproduce Lo19 with PROJ, fix the sign and the invalid-input contract, then pin it with check 40.
5. Add the canonical monthly helper and repoint every computation site (T-07), then re-run the whole
   suite to catch rebate-related output changes.
6. Derive export/UI factor text (T-11) and block invalid lasso geometry (T-09).
7. Type-check, lint, run the quality suite, build.
8. Author/update the four dated documents; run document gates last.

## D. Validation evidence (actual, this pass)

All commands ran in `/tmp/opencode/capewise-assessment` with `node_modules` linked from the
primary checkout.

| Check | Command | Result |
|---|---|---|
| Type check | `npx tsc --noEmit` | **PASS** — exit 0, no output |
| Lint (changed files) | `npx eslint <15 changed files> --quiet` | **PASS** — exit 0, no output |
| Production build | `npm run build` | **PASS** — exit 0; 4 pre-existing `import.meta`/CJS warnings, none from changed files |
| Quality regression | `npm run test:quality` | **PASS** — `SUMMARY passed=46 failed=0`; 92/92 node tests |
| Lo19 oracle | Regression check 40 vs PROJ `+proj=tmerc +lon_0=19 +axis=wsu` | **PASS** — within `1e-4`; NaN and `[0,0]` return `null` |
| Canonical rates | Regression check 41 | **PASS** — R1m residential `312`, commercial `893` |
| Lasso gate | Regression check 42 (static) | **PASS** — no `hasSelfIntersection`-only branch remains |
| Governance leak gate | `node scripts/qa/verify-user-facing-governance-leaks.mjs --dir .` | **PASS** — 642 source files scanned, 656 candidates |
| Documentation links | `node scripts/qa/verify-doc-links.mjs` | **FAIL (pre-existing)** — see D.1 |

### D.1 Documentation-link failures

The only remaining broken links are pre-existing and unrelated to this pass:

```
docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md  ->  ../../PROJECT_MAP.md
docs/plans/2026-10-19-pbi-032-feasibility-dossier-and-3d-massing.md
                                                    ->  ../research/2026-10-21-r200-p0-evidence-gap-register.md
```

Both targets exist only as untracked files in the primary checkout (or, for `PROJECT_MAP.md`, not
at all at HEAD). They are recorded here rather than "fixed" by inventing or committing unrelated
files. The link checker also reports 7 vendored-skill breaks (non-gating) and 3 advisory anchors.

### D.2 Not run

| Check | Reason |
|---|---|
| `npm run security:scan` | Whole-history gitleaks scan is unrelated to these source edits; not run, not claimed. |
| Browser/Playwright journey | The solar no-coverage card and the lasso rejection message are render-branch changes; no browser run was available in this worktree. |
| Deployed/runtime probes | Explicitly out of scope. |
| `docs:links` green | Blocked by the two pre-existing targets above; not caused by this pass. |

## E. Rollback

Each defect group is independently revertible at file level:

- **Geometry gate (T-01):** revert `SpatialComputationService.ts` and check 37.
- **Solar trust (T-02):** revert `SolarPotentialPanel.tsx` and check 39.
- **Rates (T-03, T-07, T-10, T-11):** revert the eight call sites plus the helper/constant and
  checks 38/41. The canonical matrix itself was not changed.
- **Lo19 (T-06):** revert `cctOpenDataClient.ts` and check 40. The old code returns a tuple, the new
  code returns a nullable tuple; callers are limited to `getLiveErfRecord`.
- **Lasso (T-09):** revert `MapPage.tsx` and check 42.

No data migration, schema change or persisted state is involved, so rollback is a code revert only.

## F. Remaining work

T-08 is blocked on the dirty `server.ts`. D-06, D-07, D-08, D-09, D-11, D-12 and D-13 remain open;
their prerequisites are stated in the
[defect register](./2026-10-27-architecture-and-defect-register.md) §B.1. None should be dispatched
from this document without its own plan and, where runtime behaviour is involved, explicit
authorization. The Postgres rates mirror (D-04 residual) needs a migration decision, not another
source patch.

## G. Merge-train recovery checklist (2026-10-28)

**Base:** `67bac15` in an isolated detached recovery worktree. No merge, push, deployment,
changes to other worktrees, or changes to rate tables or authentication are authorized here.

1. Treat caller scenarios and the synthetic cadastre store as unverified; retain store-sourced
   flags when caller scenarios conflict and require exact parcel identifiers. Regression-test
   mixed inputs, false authority, invalid context and identifier collisions.
2. Keep the score card's missing parcel facts unavailable rather than inventing area or zoning;
   label reported blockers as unverified. Test valid and missing-input rendering.
3. Route the assessment's FY2025 wrappers through `coctFY2025()` without changing arithmetic;
   correct export explanations to include the existing band rebate and integer rounding.
4. Extend the existing technical-debt plan and register the change; retain prior evidence and
   explicitly record that parking quotas, statutory source verification and link targets remain open.
5. Run targeted regressions, quality suite, TypeScript, lint, build, security and documentation
   checks. Record actual results separately; earlier assessment-worktree results do not certify
   this snapshot.
