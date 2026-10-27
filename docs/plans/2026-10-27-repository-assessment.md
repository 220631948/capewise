<!--
FILE: docs/plans/2026-10-27-repository-assessment.md
PURPOSE: Dated, evidence-based assessment of the inspected CapeWise slice and the defects fixed on 2026-10-27.
LAST-VERIFIED: 2026-10-27
AUTHORITY: Medium (dated assessment snapshot; canonical registers and audits remain authoritative)
CHANGE NOTES:
  - 2026-10-27: Authored during the repository-assessment pass at HEAD 5deb8e2; records verified findings, documentation drift and the three implemented fixes.
  - 2026-10-27 (second batch): rates remediation across eight TS sites, canonical factor text in exports, PROJ-verified Lo19 fix, and lasso blocking on any invalid geometry.
-->

# Repository Assessment — 2026-10-27

> **Assessment ID:** `ASSESS-2026-10-27`
> **Base revision:** `5deb8e2` (`feat/pbi028-opportunity-scoring-engine`)
> **Companion documents:** [Architecture & defect register](./2026-10-27-architecture-and-defect-register.md) ·
> [Implementation & validation](./2026-10-27-implementation-and-validation-plan.md) ·
> [Risks & decisions](./2026-10-27-risks-and-decisions.md)

---

## A. Scope and evidence limits

This assessment is a **dated snapshot**, not a replacement for the standing registers
([`13-TRACEABILITY-MATRIX`](../planning/13-TRACEABILITY-MATRIX.md),
[`15-NEXT-WORK-QUEUE`](../planning/15-NEXT-WORK-QUEUE.md)) or the current audit
([`CURRENT_STATE_AUDIT`](../audits/CURRENT_STATE_AUDIT.md)). It records only what was inspected
in this pass and labels everything else as a pointer or hypothesis.

- **Worktree isolation:** the assessment ran in a clean worktree based on HEAD `5deb8e2`.
  The primary checkout carried 63 uncommitted entries on the same branch and was left untouched.
- **No runtime acceptance:** no deployed endpoint, Firestore emulator, browser journey or
  external GIS/tariff service was exercised. Findings are source-level unless a command is quoted.
- **No data operations:** no migrations, no writes outside this worktree, no commits.

## B. What the repository is (verified in this pass)

CapeWise is a React/Express urban-property intelligence platform. The inspected manifests declare
React `^19.3.1` (`package.json:111`), Vite `^8.3.5` (`package.json:131`), Express `^5.3.0`
(`package.json:94`) and Turf `@turf/kinks ^7.4.0` (`package.json:71`). The quality gate is
`npm run test:quality` (`package.json:15`), which runs six PBI regression suites plus
`src/services/planning/capewise-quality.regression.test.ts`.

The slice inspected for this pass covers four surfaces:

| Surface | Entry point | Role |
|---|---|---|
| Spatial validation | `src/services/SpatialComputationService.ts:404` | Geometry topology and WGS84 range gate for drawn/imported features |
| Spatial consumers | `src/pages/app/MapPage.tsx:2946`, `src/hooks/useSpatialValidation.ts:68` | Lasso/box selection and drawing validation |
| Environmental UI | `src/components/env/SolarPotentialPanel.tsx` | Solar potential widget (Google Solar proxy) |
| Statutory valuation UI | `src/components/property/TariffEstimator.tsx` | Municipal rates + utility estimator |

The solar widget is mounted from three places: `src/components/map/drawer/EnvironmentTab.tsx:191`,
`src/components/map/RightDetailDrawer.tsx:1817` and
`src/components/map/EnvironmentalSummaryCard.tsx:61`. `TariffEstimator` has **no importer** in
`src/` or `scripts/` at this revision; it is exported but currently unmounted.

## C. Current capability state (inspected slice only)

**Working / sound**

- `coctFY2025()` is the single canonical FY2025 entry point
  (`src/services/SpatialComputationService.ts:314`); the residential exclusion is R300,000
  (`:578`) and commercial detection tokenizes zoning codes rather than substring-matching.
- The quality suite exercises real service logic, not mocks, and exits non-zero on failure.
- Turf self-intersection detection works for bowties (`capewise-quality.regression.test.ts:189`).
- Null-Island rejection exists for buffer centres (`SpatialComputationService` change notes) and
  for dataset coordinate adapters (`capewise-quality.regression.test.ts:190-195`).

**Partial / defective**

- `validateGeometry` performed no WGS84 range check, no ring-closure check and treated an empty
  `Point` as one coordinate. A local probe in the standing audit recorded an out-of-range point,
  an empty point and an open polygon all passing (`CURRENT_STATE_AUDIT.md:38`). Fixed in this pass.
- `SolarPotentialPanel` fabricated `5.6 kW` / `8.4 MWh` when the provider returned no
  `solarPotential`, and badged that branch `Tier-0 · CoCT Solar Model` — a model the City does
  not publish. Fixed in this pass.
- `TariffEstimator` declared its own rates (`0.006843`, `0.013686`, R450,000 rebate) while its
  header claimed `coctFY2025()` delegation. Fixed in this pass (component is unmounted).
- Eight live hardcoded-rate sites now delegate to the canonical FY2025 matrix; the Postgres
  PL/pgSQL mirror and the wrong `%` display in `TimeSeriesSliderHUD` remain open
  (`CURRENT_STATE_AUDIT.md:39`; register D-04 residual, D-11).

**Not verified in this pass**

- PVGIS / Google Solar coverage for Cape Town, City 2026/27 tariff annexures and the VAT
  discrepancy recorded in the pending solar plan.
- Any deployed behaviour, tenant-isolation runtime check or emulator rule evaluation.

The Lo19 sign claim is no longer unverified: PROJ (`+proj=tmerc +lon_0=19 +axis=wsu`) maps
`18.5053429, -33.8047966` to `45803.28, 3742119.36`, and the old function returned the mirrored
longitude. The corrected function matches PROJ within `1e-4` (regression check 40). The audit's
original fixture still is not tracked; this pass created an independent one.

## D. Documentation-to-code discrepancies found

| # | Document claim | Code reality | Disposition |
|---|---|---|---|
| 1 | `TariffEstimator.tsx` header: "Apply coctFY2025() statutory residential rates formula" | Local constants `0.006843` / R450,000 / `0.013686`; no service import | **Fixed** — delegates to `computeValuationMatrix` |
| 2 | `SolarPotentialPanel.tsx` notes: "heuristic fallback badged Tier-0 with assumption disclaimer" | Fallback invented 14 panels / 28 m² and a non-existent CoCT model | **Fixed** — no-data card, no numbers |
| 3 | `validateGeometry` docstring: "Asserts self-intersection errors, null values, bounding dimensions, and ring complexity" | Checked self-intersection and bbox only | **Fixed** — range/ring gate added before Turf |
| 4 | `AGENTS.md` §5: "never hardcode rate factors in UI, export, or service wrappers" | Eight TS files still computed with literal factors (`CURRENT_STATE_AUDIT.md:39`) | **Fixed (TS)** — all eight delegate to `computeValuationMatrix`; the Postgres mirror remains (register D-04 residual) |
| 5 | Export/UI formula text restated `0.0063` / `0.0126` | PDF, JSON, dialog and appeal copy could drift from the band table | **Fixed** — copy derives from `COCT_FY2025_STANDARD_FACTORS` |
| 6 | `AGENTS.md` §13: egress hosts must be dual-written | `solar.googleapis.com` and `places.googleapis.com` are absent from the proxy allowlist (`CURRENT_STATE_AUDIT.md:46`) | **Open** — contract wording and enforcement disagree |

## E. Prioritised opportunities

1. **P0 — geometry gate** (implemented): corrupted geometry silently passed validation, affecting
   spatial selection and any downstream area/analysis call.
2. **P0 — solar trust** (implemented): fabricated yield carried a false municipal authority badge
   in a user-facing drawer.
3. **P0 — statutory rates** (implemented): every TS computation and generated formula string now
   delegates to the canonical FY2025 matrix. The Postgres mirror stays open because changing
   seeded bands is a migration action.
4. **P0 — Lo19 projection** (implemented): a PROJ fixture reproduced the mirroring claim; the
   inverse now matches PROJ and invalid input returns `null` instead of a Cape Town coordinate.
5. **P2 — documentation link hygiene**: the pre-existing `docs:links` failures are recorded in the
   implementation plan and were not introduced by this pass.

## F. Verdict

The inspected slice is structurally sound but carried three local trust defects plus two broader
classes — hardcoded statutory rates across UI/export code and a mirrored Lo19 inverse — that were
narrow enough to fix with fixtures and delegation. The fixes are deliberately small, source-level
and covered by the existing CI-run regression suite. The deferred P0 work (tile tenancy, dossier
sealing, egress contract) is untouched; each item needs its own plan, ownership and runtime
verification.
