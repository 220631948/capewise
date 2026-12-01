---
description: City of Cape Town statutory rate math - coctFY2025/computeValuationMatrix as the only canonical entry, band tables, commercial zoning detection, and the live calculateValuation divergence
paths:
  - "src/services/SpatialComputationService.ts"
  - "src/types/spatial.ts"
  - "src/components/**"
  - "src/pages/**"
  - "src/mcp/**"
---

## Source of record (adapter — introduces no facts)

Upstream chain this file compresses, in precedence order:

1. `AGENTS.md` — "Municipal Valuation Tiers"
2. `docs/engineering/domains/municipal-valuation.md`

AGENTS.md: adapters may compress, never extend. Any line below that is not traceable to the chain above is a defect — promote the fact upstream, then delete it here. Do not fix drift by editing this file.


# CoCT Valuation (adapter)

- Never hardcode rate factors, tariffs, or exemptions; delegate to `coctFY2025()` / `computeValuationMatrix()`. Delegation is POLICY, not a verified source fact — known hardcode debt: `server.ts:5991,6114,6397,6480,6563`, `LiveMvpGisCard.tsx:105,137`. The SQL mirror was retired 2026-10-28.
- Canonical order: R300,000 residential exemption → band lookup → `taxable * factor / 12` → band rebate multiplicatively → fixed tariffs into `totalMonthlyUtilityEstimateZar`. Preserve that order.
- Commercial detection = keyword match OR token-prefix `GB/MU/GI/CO/IN` on the first `[\s-]`-split token; never "simplify" back to `includes()`.
- `calculateValuation` is legacy, still live at `LiveCompareColumn.tsx:143`, divergent — its `exemptValueZar` means rebate amount, not the statutory exemption. Known divergence to reconcile.
- Gate: `npx tsx src/services/planning/capewise-quality.regression.test.ts` after any band/exemption/rebate/detection change.

Read `docs/engineering/domains/municipal-valuation.md` before editing these paths.
Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.
