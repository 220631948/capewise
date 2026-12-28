<!--
FILE: docs/engineering/domains/municipal-valuation.md
PURPOSE: Canonical CoCT statutory valuation contract - entry points, bands, order, detection, divergences (AGENTS.md §5 detail layer).
CANONICAL-FOR: src/services/SpatialComputationService.ts, src/types/spatial.ts,
  src/components/**, src/pages/**, src/mcp/**
LAST-VERIFIED: 2026-11-11
CHANGE NOTES:
  - 2026-11-11: Added Slice 1A post-SAPOA FY2026/27 entry point (computeCoctRates, COCT_POST_SAPOA_2026_27_FACTORS, checkValuationSanityZar, Annexure 6 utility gating), updated calculateValuation commercial-detection status, and added Slice 1A tests to verification gate.
  - 2026-10-02: promoted from .claude/rules/municipal-valuation.md during instruction-system refactor; fact corrections applied
-->

# CoCT Valuation Tiers and Rate Formulas

## The one rule that matters

Never hardcode a rate factor, tariff, or exemption figure. Delegate.

```ts
// Wrong - rots the moment the next fiscal year is published
const rate = (valuationZar * 0.0063) / 12
// Right - thin wrapper delegates to the canonical entry
const matrix = SpatialComputationService.coctFY2025(valuationZar, zoning)
```

Never write `0.0063`, `0.0126`, `185`, `224`, or `300000` in UI, export, or wrapper code. Read
the value off the returned matrix instead.

**P0 TRUST - policy, not a verified fact.** `coctFY2025()` delegation is the mandated policy;
the former "(verified in source)" claim attached to it was FALSE and is retired. Known hardcode
debt (FACT, 2026-10-02): `0.0063`/`0.0126` inline at `server.ts:5991,6114,6397,6480,6563`
(`/api/planning/*` math), `src/components/landing/LiveMvpGisCard.tsx:105,137`. The SQL mirror
(`compute_valuation_rates`) was retired on 2026-10-28, so TS is the only rates implementation.
Do not extend this list; reconcile on touch.

## Canonical entry points

- `coctFY2025(valuationZar, zoning = 'Single Residential 1')` - the single FY2025 entry. Thin
  delegate to `computeValuationMatrix(valuationZar, zoning, '2025')`. Returns
  `ValuationMatrixResult`.
- `computeValuationMatrix(valuationZar, zoning, targetDateOrYear?)` - use when the caller needs a
  selectable fiscal year. Accepts a year string/number or a `Date`. The fiscal-year label is the
  calendar year in which the CoCT 1 July cycle began: January-June resolves to `year - 1`,
  July-December resolves to that same `year`. Defaults to `2025`.
- `COCT_VALUATION_BANDS` is an alias of `COCT_TEMPORAL_VALUATION_BANDS['2025']`. The per-year
  tables live in `COCT_TEMPORAL_VALUATION_BANDS`.
- `computeCoctRates(input)` (`src/services/SpatialComputationService.ts`) - canonical FY2026/27
  post-SAPOA uniform rates entry (`taxYear: '2026_27_POST_SAPOA'`, `COCT_POST_SAPOA_2026_27_FACTORS`:
  `residential: 0.007010`, `commercial: 0.016910`, `residentialMpraFloorZar: 15_000`,
  `residentialExemptionZar: 620_000`, `residentialExemptionCapZar: 8_000_000`, plus primary-source
  `sourceUrl` and `effectiveFrom`/`effectiveTo`). Supports `'residential' | 'commercial' | 'industrial'`
  (agricultural gated/throws), applies R620,000 residential exemption (R15,000 MPRA floor + R605,000
  discretionary reduction) when market value <= R8,000,000 and retains the mandatory R15,000 MPRA
  Section 17(1)(h) floor above R8,000,000 (`rebateCapExceeded`), applies 0% VAT on property rates,
  and serves verified Annexure 6 fixed utility charges (`COCT_ANNEXURE6_2026_27_METER_CHARGES` in
  `src/components/property/coctUtilityTariffs.ts`, all 38 cells verified from primary PDFs) behind
  `ANNEXURE6_FIXED_UTILITIES_VERIFIED` (`src/config/complianceFlags.ts`).
- `checkValuationSanityZar(val)` - flags suspiciously low inputs (`< 50` as `'MILLIONS_SHORTHAND'`,
  `50..49_999` as `'UNUSUALLY_LOW_ZAR'`) before rates calculation.

## Temporal bands

| Fiscal year | Residential | Commercial |
| ----------- | ----------- | ---------- |
| 2024        | 0.0061      | 0.0122     |
| 2025        | 0.0063      | 0.0126     |
| 2026        | 0.0065      | 0.0130     |

Factors are decimal fractions, not percentages. Rebate and fixed tariffs vary per band inside each
year's table; read them from the band, never from a literal.

## Commercial detection

`computeValuationMatrix` treats the parcel as commercial when the lowercased description contains
`business`, `mixed`, `commercial`, or `industrial`, OR when the first space/hyphen-delimited code
token of the uppercased zoning `startsWith` one of: `GB`, `MU`, `GI`, `CO`, `IN`.

Token-prefix matching is deliberate. A bare substring test for `IN` would misclassify
`Single Residential`, so the code splits the zoning on `/[\s-]+/` and takes token `[0]` before
testing. Do not "simplify" this back to `includes()`.

Commercial uses `commercialRateFactor`; everything else falls back to `residentialRateFactor`.

## Canonical calculation order

Implemented in `computeValuationMatrix`:

1. Clamp the input: non-numeric becomes `0`, negatives clamp to `0`.
2. Locate the band by `minValZar`/`maxValZar` range; fall back to the last band of the resolved
   fiscal year when nothing matches.
3. Statutory exemption: `exemptValueZar = isCommercial ? 0 : 300000`. Then
   `taxableValueZar = max(0, cleanValue - exemptValueZar)`.
4. `annualRates = taxableValueZar * rateFactor`; divide by 12.
5. Apply the band rebate multiplicatively to that monthly figure:
   `monthlyPropertyRatesZar = monthly * (1 - rebatePercent / 100)`.
6. Add the band's fixed tariffs (water access, electricity service, refuse) into
   `totalMonthlyUtilityEstimateZar`.

The R300,000 residential exemption IS part of the canonical path. It is applied to the valuation
before the rate factor, and the rebate is applied after. Preserve that order.

## `calculateValuation` is legacy and still live

`calculateValuation(propertyData, assessmentDate?)` is a divergent second implementation, not a
deprecated shell. It is still called from `src/components/compare/LiveCompareColumn.tsx:143`.

How it differs from the canonical path:

- Commercial detection now uses a word-boundary regex excluding `SINGLE RESIDENTIAL`
  (`/(?:^|[\s\-_/])(GB|MU|GI|LB|CI|BUS|COM|IND)(?:[\d\s\-_/]|$)|\bINDUSTRIAL\b|\bCOMMERCIAL\b|\bBUSINESS\b/i`,
  `SpatialComputationService.ts:451-453`), rather than naive substring matching, though it still
  differs from `computeValuationMatrix` (which checks `mixed` and `CO`).
- It applies NO R300,000 exemption. It subtracts the rebate amount from the full valuation
  (`rebateAmount = valuation * rebatePercent / 100`) and treats the remainder as taxable.
- It resolves the fiscal year from `assessmentDate` with an inverted July boundary relative to
  `computeValuationMatrix`.

Field-semantics trap: both return `ValuationMatrixResult`, and in both, `exemptValueZar` does NOT
mean the same thing. In the canonical path it is the R300,000 statutory exemption; in
`calculateValuation` it is the rebate amount. Two calls with the same inputs return different
`monthlyPropertyRatesZar` and two different meanings for the same field name.

Treat `calculateValuation` as a known divergence to reconcile, not as a rule to follow. Route all
new work through `coctFY2025()` or `computeValuationMatrix()`.

## Documentation drift - do not encode as fact

- The `coctFY2025` docblock accurately describes the implemented path (R300,000 residential
  exemption plus band rebate). Trust the code, and treat any prose that contradicts it as stale.
- The file-level `CHANGE NOTES` in `src/services/SpatialComputationService.ts` claims
  "dates on/after July map to the following year". That holds for `calculateValuation`, but is
  inverted for `computeValuationMatrix`, whose canonical mapping is July-December -> same year.
  Do not restate it as a general rule.
- AGENTS.md §5 examples (`GB1`, `MU`, `SR2-Commercial`) all resolve to commercial under the
  canonical detection: `GB1` and `MU` match token prefixes, and `SR2-Commercial` matches the
  `commercial` keyword. Do not add codes to that list without checking token-prefix and keyword
  coverage against `computeValuationMatrix`.

## Type contract

`MunicipalValuationBand` in `src/types/spatial.ts` is canonical. Fields: `id`, `name`,
`minValZar`, `maxValZar`, `tier`, `residentialRateFactor`, `commercialRateFactor`, `rebatePercent`,
`fixedWaterTariffZar`, `fixedElectricityServiceZar`, `fixedRefuseChargeZar`, `description`.

`ValuationMatrixResult` is the return type of both entry points and already exposes
`exemptValueZar`, `taxableValueZar`, `isCommercial`, and the resolved `band` - read those, do not recompute.

## Where the valuation number comes from

The CoCT Property FeatureServer publishes NO valuation fields. `cct_valuations` resolves registry
records only (erf, zoning, address, ward). Statutory and market valuation figures come from the
municipal valuation roll. Never add `VALUATION` or `MARKET_VALUATION` to an ArcGIS `outFields`
list. Any rate figure shown in the UI must be traceable to a roll-sourced valuation passed in.

## Verification gate

`src/services/planning/capewise-quality.regression.test.ts` pins FY2025 residential, FY2025
commercial, and FY2024 rate outputs; `scripts/slice1a.coctRatesCalculator.test.ts` and
`src/pages/__tests__/RatesCalculatorPage.unit.test.ts` verify FY2026/27 post-SAPOA `computeCoctRates()`
and `ANNEXURE6_FIXED_UTILITIES_VERIFIED` gating. All run in `npm run test:quality`.
