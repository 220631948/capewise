# Implementation Plan — Dossier Trust: real numbers, gated AI

Branch: `feat/udz-tax-dossier-hardening`
Base commit: `b90e315f6658bf844c926f41bf7d2b7af4d05456`
Campaign start (UTC): 2026-09-14T10:39:52Z
Theme: every client-visible figure is real or explicitly unknown; every
expensive AI call is authenticated or quota-bound.

## Why this package

Discovery found two P0 trust defects with a shared theme:
1. `PropertyPDFReport` (client-ready PDF dossier, 4 call sites) fabricates
   figures: risk score from ERF digits, hardcoded 1.8km coast distance, R1.85M
   fallback value, invented 3.8% p.a. history, "High (AVM)" confidence and
   "Verified Spatial Record" badge — a direct property-data-integrity violation.
2. TD-1/R-1 (High): legacy `POST /api/gemini` chat/insights actions are
   unauthenticated quota-burn vectors (thinking + search-grounded pro models).

Scores (coarse 1-5): de-fabrication UV5/EV5/F5 → P0; auth gate SEC5/F4 → P0
(guest risk mitigated by local fallbacks); dossier tax section UV4/R5/F5 → P1.
Rejected this campaign: flood badge, autocomplete badges (polish, need product
input), official UDZ dataset (external dep), TD-2/TD-3 (low leverage).

## Tasks

- Task 1 (P0) — Dossier de-fabrication: pure `buildDossierModel()` with
  null/unknown states; component consumes it, props unchanged;
  `scripts/test-dossier-trust.ts`.
- Task 2 (P0) — Gate gemini chat/insights with Firebase ID token (mirror
  areaSummary); client token forwarding + 401→local-fallback; parseQuery stays
  public (ruling below); file-content regression tests; resolve TD-1/R-1 rows.
- Task 3 (P1) — Dossier Section 4: UDZ tax summary via UdzTaxService +
  prominent indicative-boundary export warning (closes prior review nit).

## Dependency graph

Task 1 → Task 3 share `src/services/dossierModel.ts`,
`src/components/report/PropertyPDFReport.tsx`, `scripts/test-dossier-trust.ts`
(sequential, T1 produces, T3 consumes — LOW risk). Task 2 is file-disjoint
(server.ts, geminiService, 2 panels, own test script, debt docs) but still runs
sequentially (one agent at a time, shared worktree).

## Collision note (external campaign active)

An external agent is running its own task sequence on this branch (confidence
badges b90e315, drawer edits). Our allowlists are disjoint from its known scope
(drawer/confidence/domain). Implementers must pre-start verify and BLOCK on any
new foreign dirt. Never touch, commit, or reset non-allowlisted files.

## Global constraints (bind every task)

- EPSG:4326 `[lng, lat]`; reject `[0,0]`; real/unknown labeling for every figure
  (never fabricate ownership/valuation/zoning/geometry/transactions/risk).
- `coctFY2025()` sole FY2025 rates entry; surface-*/primary-* tokens only.
- §10 FILE headers truthful on every touched file. No `alert()`. No push/merge.
- Guest map journey (D-01 public-first) must keep working via local fallbacks.
- Test evidence for every claim (tsx suites + file-content assertions where the
  server boots on import). Never fabricate results.
