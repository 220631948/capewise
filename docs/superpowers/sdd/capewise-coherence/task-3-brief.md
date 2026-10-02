# Task 3 Brief — CW-DEC-003 Scenario Weighting MVP (P1)

## TASK
Upgrade /app/compare from side-by-side grid (60%) to weighted scenario comparison with criteria, scores, audit trail.

## PURPOSE
Close weakest workflow WF-DEC-001 60%->85%. Turns EVIDENCE->DECISION into defensible choice.

## USER VALUE
Acquisition lead weights zoning bulk, rates, flood risk, comps PSM; sees ranked scenarios + rationale + export.

## SCOPE
- `src/pages/app/ComparePage.tsx` + `src/components/compare/*` (read LiveCompareColumn, AIComparisonSummary, CompareContext first): add criteria weights (sliders 0-5, default: bulk 4, rates 3, flood 4, comps 3), normalized 0-100 per criterion from existing parcel fields (FAR bulk, monthly rates, flood score inverted, avg PSM delta), weighted total, rank badge, "Why leading" sentence with source links (zoning tab, valuation tab, env tab).
- Decision log: timestamp + weights + top pick saved to Firestore project/deal notes? If persistence risky, localStorage + Export CSV/PDF snippet. Distinguish observed vs inferred; no fabricated ownership/valuation.
- FILE headers, tokens, keyboard + responsive (compare 2-4 cols collapse on mobile).

## OUT OF SCOPE
- New AI model, approval workflow, notifications, 3D, backend optimizer.

## FILES
- src/pages/app/ComparePage.tsx, src/components/compare/LiveCompareColumn.tsx (score display), new src/components/compare/WeightingBar.tsx (small), src/hooks/useCompareState (if exists) — minimal diff.

## ACCEPTANCE
- [ ] 2 parcels produce deterministic ranking; changing weight flips rank logically.
- [ ] Empty (0-1 items) shows CTA to map; error (missing valuation) shows "Insufficient data" not hallucinated score.
- [ ] Weights persist per session; export includes weights + evidence links.
- [ ] lint/tsc pass; no PII leak across tenants (compare scoped to session tenantId).

## TESTS
- Unit: scoring fn (equal weights tie, flood 0 weight ignores risk). Manual: compare 2 known erven, screenshot ranked view.

## STOP
- If CompareContext tenant scoping unclear, keep weighting client-only and log OQ, do NOT touch auth.
