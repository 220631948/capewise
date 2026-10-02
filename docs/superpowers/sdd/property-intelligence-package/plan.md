# Implementation Plan — Property Intelligence Package

Branch: `feat/property-intelligence-package`
Base commit: `84eab50` (merged main + baseline external edits)
Campaign: 5-feature coherent property intelligence upgrade.

## Why this package

Product backlog analysis reveals the core property inspection journey (search → select
→ inspect → decide → export) suffers from three systemic weaknesses:

1. **Data trust crisis**: Binary LIVE/DEMO labels conflate real data, algorithmic
   computations, AI estimates, and outright fabricated placeholders (heritage overlay).
2. **Fragmented inspection UX**: 12+ drawer tabs with no consolidated summary card.
3. **Synthetic comparables**: CMA finder uses deterministic fake properties instead
   of the 700k+ offline cadastre index that already exists.
4. **Weak export**: PDF pipeline doesn't capture full intelligence stack.
5. **Search-to-insight gap**: OmniSearch results lack property preview data.

The selected 5-feature package addresses the complete journey in dependency order.

## Features

- F1: Data Confidence Badges — 4-tier (VERIFIED/COMPUTED/ESTIMATED/UNAVAILABLE),
  remove heritage fabrication, add source citations throughout drawer
- F2: Enhanced Property Overview Card — consolidated scannable header with key metrics,
  provenance indicators, and one-click actions
- F3: Comparable Sales Data Upgrade — real cadastre-sourced nearby parcels scored by
  zoning/area/proximity, `coctFY2025()` valuations, transaction data marked UNAVAILABLE
- F4: Property Export Hardening — PDF includes valuation, zoning, env summary,
  comparable sales, provenance trail
- F5: Search Result Preview Cards — OmniSearch dropdown shows inline property data
  (area, zoning, confidence badge)

## Tasks

- Task 1 — Confidence type system + heritage fabrication removal (F1 foundation)
- Task 2 — Enhanced property overview card (F2)
- Task 3 — Comparable sales data upgrade (F3)
- Task 4 — Property export hardening (F4)
- Task 5 — Search result preview cards (F5)

## Dependency graph

```
Task 1 (confidence types + badge component + heritage fix)
   ↓
Task 2 (overview card — consumes confidence badges from Task 1)
   ↓ (optional)
Task 3 (CMA upgrade — independent file set, can parallel after T1)
   ↓
Task 4 (export — consumes F1 badges + F3 comparables data)
   ↓
Task 5 (search previews — independent, parallel-safe after T1)
```

Shared-surface scan:
- Task 1 ↔ Task 2: share `RightDetailDrawer.tsx`. T1 adds badges; T2 refactors overview tab.
  Order: T1 first (T2 consumes badge components). Conflict risk: LOW (additive).
- Task 1 ↔ Task 3: no file overlap. INDEPENDENT after T1 types.
- Task 3 ↔ Task 4: share `ComparablePropertySale` type. T3 produces real data; T4 consumes
  for export. Order: T3 first. Conflict risk: LOW.
- Task 4 touches PDF utils + RightDetailDrawer export button. Task 2 touches overview tab
  in the same file. Order: T2 before T4. Conflict risk: LOW (different sections).
- Task 5 touches `OmniSearchPalette.tsx` only. No overlap with T1–T4. INDEPENDENT.

Execution order: T1 → T2 → T3 → T4 → T5 (strictly sequential per SDD).

## Global constraints (bind every task)

- EPSG:4326 `[lng, lat]` everywhere; reject `[0,0]`; enforce valid ranges.
- Never fabricate ownership/valuation/zoning/geometry/transactions/planning/market data.
  Distinguish VERIFIED / COMPUTED / ESTIMATED / UNAVAILABLE.
- `coctFY2025()` stays the sole FY2025 rates entry; never hardcode municipal rates.
- Design tokens: `surface-*` + `primary-*` only; no raw hex, no second design system.
- §10 FILE headers on every touched file; keep PURPOSE/CHANGE NOTES truthful.
- No `alert()`; toasts/fallback cards only. A11y: labels, roles, keyboard paths.
- Tenant isolation untouched; no secrets; no push/merge/publish.
- Map stability: no change may regress `/app/map` lifecycle.
- Test evidence required for every fix claim; never fabricate results.
- Confidence badge colors: green (VERIFIED) → blue (COMPUTED) → amber (ESTIMATED) → gray (UNAVAILABLE).
