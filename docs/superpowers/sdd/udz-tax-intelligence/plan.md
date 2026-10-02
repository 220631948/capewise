# Implementation Plan — UDZ Tax & Investment Intelligence (verify, trust-label, complete)

Branch: `feat/udz-tax-dossier-hardening`
Base commit: `99886f0ebd5728fff1c2f548318ba7746b47c468`
Campaign: land the in-flight SARS Section 13quad UDZ WIP as verified, trust-labeled product value.

## Why this package

Continuity reconciliation found a coherent, nearly complete UDZ tax-dossier feature set
uncommitted on this branch (engine + boundaries + studio UI + map layer + agent tool +
API endpoint + 68 passing tests). Starting unrelated features on top of failing gates
would compound risk. The highest verified value per execution budget is:

1. Repair the gates (tsc + whitespace) so the branch is green.
2. Fix the one material trust defect: hand-drawn boundary polygons are labeled
   "authoritative/verified" — they must be labeled indicative with provenance
   (property-data-integrity rule: never present approximated geometry as official).
3. Remove the hardcoded R10m/refurbishment planner input by extracting capex and
   project type from the NL query, keeping documented defaults.

## Tasks

- Task 1 — Gate repair: turf type errors + trailing whitespace; tsc/eslint/test green.
- Task 2 — Boundary provenance & trust labeling: indicative labeling + provenance
  fields from data layer through service, studio UI, and agent evidence; tests.
- Task 3 — Planner NL extraction: parse capex/project-type from tax queries with
  validated defaults; fix stale planner header; tests.

## Dependency graph

Task 1 → Task 2 → Task 3 (strictly sequential; shared files across tasks)

Shared-surface scan:
- Task 1 ↔ Task 2 share `src/services/tax/UdzTaxService.ts`:
  T1 produces valid type annotations; T2 consumes the compiling file to add
  provenance fields. Conflict risk LOW. Order T1 first.
- Task 2 ↔ Task 3 share `scripts/test-udz-tax.ts`:
  T2 appends provenance assertions; T3 appends extraction assertions.
  Conflict risk LOW (append-only, sequential). Order T2 before T3.
- No other shared files. No parallel implementation; one implementer at a time.

## Global constraints (bind every task)

- EPSG:4326 `[lng, lat]` everywhere; reject `[0,0]`; enforce valid ranges.
- Never fabricate ownership/valuation/zoning/geometry/transactions/planning/market data.
  Distinguish REAL / UNKNOWN / UNAVAILABLE / STALE / ESTIMATED / DERIVED.
- `coctFY2025()` stays the sole FY2025 rates entry; never hardcode municipal rates.
- Design tokens: `surface-*` + `primary-*` only; no raw hex, no second design system.
- §10 FILE headers on every touched file; keep PURPOSE/CHANGE NOTES truthful.
- No `alert()`; toasts/fallback cards only. A11y: labels, roles, keyboard paths.
- Tenant isolation untouched; no secrets; no push/merge/publish (local commits only,
  allowlisted files per brief).
- Map stability: no change may regress `/app/map` lifecycle.
- Test evidence required for every fix claim; never fabricate results.
