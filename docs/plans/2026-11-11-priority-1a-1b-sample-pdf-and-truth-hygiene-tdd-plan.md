<!--
FILE: docs/plans/2026-11-11-priority-1a-1b-sample-pdf-and-truth-hygiene-tdd-plan.md
PURPOSE: Executable Stage 9 TDD Implementation Plan for Priority 1A (PBI-NEXT-1 Static Redacted Sea Point SAMPLE PDF, Unified R199/R450 Tier Comparison Table, WD-STAT-01 POPIA Warranty Gate) and Priority 1B (Truth-Hygiene Cleanup in rentalService.ts and riskService.ts), branched from feat/slice-1a-truth-rates-security.
LAST-VERIFIED: 2026-11-11 (Rev 3 — Goldfish Stage 9 PASS: 0 Blockers, 0 Majors, 3 Nits polished; grounded against feat/slice-1a-truth-rates-security @ 65d4e260)
AUTHORITY: STAGE9_READY (EGM Stage 9 Verified PASS — Zero Product Code Until Explicit IMPLEMENT & Isolated Worktree Created)
CHANGE NOTES:
  - 2026-11-11 (Rev 3 — Goldfish Stage 9 PASS & Nit Polish): Captured Goldfish Re-Audit PASS (0 Blockers, 0 Majors); updated rentalService.ts (:6-7,:12-13,:49-54) & riskService.ts (:55,:201-215,:238-272,:292-389) header/range citations and added ParcelDetailPage.tsx formatRiskSubScoreDisplay assertion in TC-1B-3.
  - 2026-11-11 (Rev 2 — Goldfish Stage 9 Remediation):
    - Blocker 1 fix: Removed inverted dark:bg-surface-800 dark:text-surface-300 dark:border-surface-600 overrides on 'Unknown' badge in PropertyRiskPanel.tsx (src/index.css:330-339 already inverts surface-* in .dark); replaced dark:text-white with text-surface-900 (Nit 2).
    - Blocker 2 fix: Changed 'FY2026_27_POST_SAPOA' to exact TS literal '2026_27_POST_SAPOA' (SpatialComputationService.ts:144,150,1119).
    - Blocker 3 fix: Specified zlib.inflateSync FlateDecode PDF stream inspection + PDFDocument.load() metadata checks in TC-1A-2, exact AuthProvider/WorkspaceProvider/MemoryRouter + JSDOM/createRoot/act harness in TC-1A-3, and shared pure formatRiskSubScoreDisplay() helper for PropertyRiskPanel + ParcelDetailPage in TC-1B-3.
    - Blocker 4 fix: Replaced cross-worktree CONCEPTS-BRIEF.md relative link with non-link backticked path so npm run docs:links passes on feat/priority-1a-1b-sample-truth.
    - Major 1 fix: Replaced redundant PRICING card loop in CommercialSnapshotCheckoutModal.tsx:424-459 with DossierTierComparisonTable, derived PRICING from DOSSIER_TIERS, synced initialProfile/suburb on isOpen/prop changes, and used flex-col max-h-[90vh] overflow-hidden shell with overflow-y-auto body matching FeasibilityDossierExportModal.tsx:287,314.
    - Major 2 fix: Unified all Profile A/B copy across FeasibilityDossierExportModal.tsx (:316-347,:353,:387,:404-412,:462-466), fixed bg-white/emerald-* tokens on touched blocks, and added flex-wrap gap-2 on footer (:739,:744).
    - Major 3 fix: Specified DropdownMenuItem asChild wrapping <a> in RightDetailDrawer.tsx and commercialInitialProfile reset to 'TIER_1_FACTUAL' on header CTA click (:704).
    - Major 4 fix: Standardized DOSSIER_STATUTORY_DISCLAIMER import from src/services/dossierPdfService.ts:68-69 and canonical helper name getPopiaWarrantyNotice() in src/components/commercial/DossierTierComparisonTable.tsx.
    - Major 5 fix: Standardized 'Unknown / Not Assessed' string across PropertyRiskPanel.tsx and ParcelDetailPage.tsx via shared formatRiskSubScoreDisplay(), added explicit test assertions for ParcelDetailPage risk rendering & honest confidenceScore impact (75 -> 50 when distanceToCoast is null).
    - Nit 1 fix: Corrected exact line ranges in Section 2 Grounded File Map.
  - 2026-11-11: Initial Stage 9 executable plan following /grill-me Q1-Q4 resolutions.
-->

# Priority 1A + 1B Executable TDD Implementation Plan — Static `SAMPLE` PDF, Tier Clarity & Truth Hygiene

> **Status:** `STAGE9_READY` (Goldfish Stage 9 Re-Audit `PASS`: `0` Blockers, `0` Majors; Rev 3 Nit polish applied — Zero product code modified; awaiting explicit `IMPLEMENT`)  
> **Base Branch:** `feat/slice-1a-truth-rates-security` (`65d4e260`, clean isolated worktree `../capewise-slice-1a`)  
> **Target Worktree:** Create fresh isolated worktree `../capewise-priority-1ab` on new branch `feat/priority-1a-1b-sample-truth` off `feat/slice-1a-truth-rates-security` (`65d4e260`)  
> **Source Concepts Brief:** `docs/competitive/2026-11-11-v3/CONCEPTS-BRIEF.md` (`Priority 1A` + `Priority 1B`; plain path reference so `npm run docs:links` passes independently of branch merge order)

---

## 0. Scoped Instruction Chain (Load Before Editing)

Per [`AGENTS.md`](../../AGENTS.md) §20.3, implementers MUST read parent-to-child instructions prior to modifying any file under protected directories:
1. Root [`AGENTS.md`](../../AGENTS.md) — non-negotiable GIS, design token (`surface-50..900`, `primary-*`, `state-*`, `focus-ring`), valuation (`computeCoctRates()`/`coctFY2025()`), POPIA, file-header (`§8`), and `governance:gate` (`§N`-free user text) rules.
2. [`docs/AGENTS.md`](../AGENTS.md) — governs `docs/plans/` and register/link sync.
3. [`src/components/AGENTS.md`](../../src/components/AGENTS.md) — governs `src/components/commercial/`, `src/components/map/`, `src/components/planning/permitwise/`, `src/components/risk/`, and `src/pages/app/ParcelDetailPage.tsx`.
4. `src/services/`, `src/config/`, `src/types/`, `public/samples/`, and `scripts/` have no nested `AGENTS.md` files; root `AGENTS.md` + `docs/engineering/domains/` govern.

---

## 1. Scope Boundaries & Grounded Baseline Audit (`feat/slice-1a-truth-rates-security` @ `65d4e260`)

### 1.1 Included in This Slice (Priority 1A + Priority 1B)

1. **Priority 1A (`PBI-NEXT-1` — Conversion & Clarity Quick-Win):**
   - **Static Redacted `SAMPLE` PDF Asset + Reproducible Generator:** Add `scripts/generate-sample-sea-point-pdf.ts` using `pdf-lib` (`^1.17.1`), `computeCoctRates()` (`src/services/SpatialComputationService.ts:1099`), and `DOSSIER_STATUTORY_DISCLAIMER` imported from `src/services/dossierPdfService.ts:68-69` to deterministically build `public/samples/capewise-sample-sea-point.pdf` (2 pages: Page 1 Tier 1 Factual preview, Page 2 Tier 2 Feasibility envelope preview, clearly stamped `SAMPLE - REDACTED SEA POINT EXAMPLE (NON-STATUTORY)`). Commit the generated static `public/samples/capewise-sample-sea-point.pdf` cleanly so runtime serving costs zero PDF generation overhead and avoids free dynamic per-parcel generation.
   - **Shared Tier Comparison & `WD-STAT-01` Catalog:** Create `src/components/commercial/DossierTierComparisonTable.tsx` exporting `DOSSIER_TIERS`, `getPopiaWarrantyNotice()`, and `<DossierTierComparisonTable />` (side-by-side Tier 1 `R199` vs Tier 2 `R450` comparison table + `View Sample PDF (Sea Point Example)` CTA link + `WD_STAT_01_NO_PI_CLEARED` boundary notice).
   - **Mandatory `WD-STAT-01` Legal Warranty Gate:** Add `export const WD_STAT_01_NO_PI_CLEARED = false as const;` to `src/config/complianceFlags.ts`. Always use `getPopiaWarrantyNotice(cleared: boolean = WD_STAT_01_NO_PI_CLEARED): string` exported from `src/components/commercial/DossierTierComparisonTable.tsx` across Priority 1A UI and tests. When `WD_STAT_01_NO_PI_CLEARED === false`, display a scoped informational notice and forbid unqualified `"NO PI — POPIA Safe"`, `"POPIA Safe to Share"`, or `"Share with Banks"` claims.
   - **Mount Surfaces:**
     - `src/components/commercial/CommercialSnapshotCheckoutModal.tsx`: derive `PRICING` (`:131-142`) directly from `DOSSIER_TIERS`; sync `selectedProfile` and `selectedSuburb` via `useEffect` whenever `initialProfile`, `suburb`, or `isOpen` changes (`:113-114`) and reset `selectedProfile` cleanly in `handleClose` (`:146-152`); switch outer panel (`:337`) to `w-full max-w-2xl max-h-[90vh] mx-4 flex flex-col overflow-hidden bg-surface-100 border border-surface-300 rounded-xl shadow-2xl` with scrollable body (`:355` `flex-1 overflow-y-auto p-6 space-y-6`); **replace** the redundant profile button cards (`:424-459`) with `<DossierTierComparisonTable variant="full" selectedProfile={selectedProfile} onSelectTier={setSelectedProfile} />` so there is only one selector UI plus the sample PDF link and POPIA notice.
     - `src/components/map/drawer/types.ts` + `src/components/map/RightDetailDrawer.tsx` + `src/components/map/drawer/PropertyTab.tsx`: add optional `onOpenCommercialCheckout?: (initialProfile?: DossierProfile) => void` on `DrawerTabContext` (`src/components/map/drawer/types.ts:255`, inherited by `DrawerTabComponentProps` at `:262`); track `commercialInitialProfile` state in `RightDetailDrawer.tsx`; reset `commercialInitialProfile` to `'TIER_1_FACTUAL'` inside header CTA `:704` (`onClick={() => { setCommercialInitialProfile('TIER_1_FACTUAL'); setIsCommercialModalOpen(true); }}`); wrap the new `View Sample PDF (Sea Point Example)` menu item inside `<DropdownMenuItem asChild ...><a href="/samples/capewise-sample-sea-point.pdf" target="_blank" rel="noopener noreferrer">...</a></DropdownMenuItem>` (`:724-742`); pass `onOpenCommercialCheckout` in `tabContext` (`:659`) and `initialProfile={commercialInitialProfile}` (`:988`); mount `<DossierTierComparisonTable variant="compact" onSelectTier={onOpenCommercialCheckout} />` inside `PropertyTab.tsx` below `ParcelNextActionPanel` (`:216`).
     - `src/components/planning/permitwise/FeasibilityDossierExportModal.tsx`: align all Tier 1 / Tier 2 copy (`:316-347` selector buttons, `:353` loading copy, `:387` active entitlement banner, `:404-412` unentitled summary, `:462-466` profile badge); replace raw Tailwind token violations on touched blocks (`:323,338` `bg-white` -> `bg-surface-50`; `:391,399,768` `bg-emerald-600 text-white` / `hover:bg-emerald-500` -> `bg-state-success text-surface-50 hover:bg-state-success/90` or `bg-primary-600 text-surface-50`; `:381-386,416,462` `emerald-*` -> `state-success`); update footer (`:739` `flex flex-wrap items-center justify-between gap-2`, `:744` `flex flex-wrap items-center gap-2`) to include `<a href="/samples/capewise-sample-sea-point.pdf" target="_blank" rel="noopener noreferrer">` styled as outline action button (`min-h-[44px]`). Leave untouched historical reference at `:563` (`coctFY2025` rates label) out of Priority 1A scope.

2. **Priority 1B (Truth-Hygiene Defect Cleanup — Scoped to Verified Files on Base Branch):**
   - **1B.1 Delete Hardcoded `7%` Rental Yield Guess (`src/services/rentalService.ts`):**
     - Remove the `else if (municipalValuation && municipalValuation > 0)` fallback (`:95-103`, `assumedYieldPercentage = 0.07`, `method = 'Valuation-roll Yield Proxy'`, `score = 45`) so missing rental comparables (`validRentals.length === 0`) fall cleanly through to `method = 'Estimate not available'`, `estimatedMonthlyRent: null`, `confidenceScore: null`, `confidenceCategory: null`, `dataSources: []`.
     - Preserve optional `_municipalValuation?: number` parameter at `:66` for caller compatibility (`src/hooks/useRentalEstimate.ts:68`), and update `FILE:` header notes (`:6-7`, `:12-13`, `:49-54`) removing the stale `7%` / `0.07` valuation-roll yield proxy claims.
   - **1B.2 Delete Hardcoded `infraScore = 10` & Fabricated Fibre Claim (`src/services/riskService.ts`):**
     - Widen `src/types/risk.ts:44-49` `RiskSubScore`: `score: number | null;`, `label: RiskBand | 'Unknown';`.
     - In `src/services/riskService.ts:134-146`: delete `const infraScore = 10` and `infraFactors = [..., 'Fibre-to-the-home coverage: 100%']`; push `'Services Risk'` to `missingData` and emit `{ category: 'Services Risk', score: null, label: 'Unknown', factors: ['Municipal services & fibre coverage: Unknown / Not Assessed (no live municipal telemetry feed)'] }`; update `CHANGE NOTES` (`:55`) documenting `Unknown / Not Assessed` unassessed telemetry.
     - Guard weighted `totalScore` loop (`:162-170`): skip sub-scores where `s.score === null` so `Services Risk` (`weight 0.1`) is excluded from `weightSum` rather than diluting assessed risk categories. Note exact effect on `confidenceScore = Math.max(0, 100 - missingData.length * 25)`: adding `'Services Risk'` caps `confidenceScore` at `75` (`'Moderate'`) when coast distance and zoning are present, or `50` (`'Moderate'`) when `distanceToCoast === null` (e.g. `ParcelDetailPage.tsx:210`).
     - Preserve `CAPE_FLATS_LOW_LYING_SUBURBS` (`:201-215`), `isCapeFlatsLowLyingCatchment()` (`:238-272`), and `evaluateFloodAndWaterTableRisk()` (`:292-389`) untouched.
   - **1B.3 Shared Neutral `'Unknown / Not Assessed'` Sub-Score Display (`PropertyRiskPanel.tsx` + `ParcelDetailPage.tsx`):**
     - Export pure helper `formatRiskSubScoreDisplay(sub: RiskSubScore)` from `src/components/risk/PropertyRiskPanel.tsx` returning `{ labelText, scoreText, badgeClass, barClass }`:
       - When `sub.label === 'Unknown' || sub.score === null`: `labelText = 'Unknown / Not Assessed'`, `scoreText = 'Unknown / Not Assessed'`, `badgeClass = 'bg-surface-100 text-surface-700 border-surface-300'`, `barClass = 'bg-surface-400'`. Notice `src/index.css:259-268,330-339` already flips `surface-100/700/300` automatically in `.dark` — **DO NOT** add `dark:bg-surface-800` / `dark:text-surface-300` / `dark:border-surface-600` overrides!
     - In `PropertyRiskPanel.tsx`: replace `dark:text-white` (`:117`) with `text-surface-900` and consume `formatRiskSubScoreDisplay(sub)` in `subScores.map` (`:126-140`).
     - In `ParcelDetailPage.tsx:525-554`: consume `formatRiskSubScoreDisplay(sub)` for the strip color, badge class, and `sub.score === null` text (`'Unknown / Not Assessed'` instead of `'null/100'`).

### 1.2 Explicitly Excluded / Deferred (`CON-01` / Separate WIP Branch)

- `src/services/suburbValuationService.ts`, `src/pages/app/SuburbIndexPage.tsx`, and `scripts/suburbValuationService.test.ts` do **not** exist on `feat/slice-1a-truth-rates-security` (`65d4e260`) or `origin/master`; they reside only on local `/home/mr/Desktop/capewise` branch `fix/qa-handover-audit-2026-11` (`08e3f9f5`) and remain deferred there / behind `COCT_COMMERCIAL_CLEARANCE_APPROVED`.

---

## 2. Grounded File Map (Exact Verified Paths & Line Targets on `65d4e260`)

| File Path (in `../capewise-slice-1a` base) | Action | Verified Current State (`file:line`) | Planned Change |
|---|---|---|---|
| `src/config/complianceFlags.ts` | Edit | Exports `ANNEXURE6_FIXED_UTILITIES_VERIFIED` (`:18`) & `COCT_COMMERCIAL_CLEARANCE_APPROVED` (`:20`) | Add `export const WD_STAT_01_NO_PI_CLEARED = false as const;` |
| `scripts/generate-sample-sea-point-pdf.ts` | Create | Absent | Deterministic `pdf-lib` + `computeCoctRates()` (`'2026_27_POST_SAPOA'`) + `DOSSIER_STATUTORY_DISCLAIMER` generator |
| `public/samples/capewise-sample-sea-point.pdf` | Create | Absent | Static PDF artifact written by `npx tsx scripts/generate-sample-sea-point-pdf.ts` |
| `src/components/commercial/DossierTierComparisonTable.tsx` | Create | Absent | Exports `DOSSIER_TIERS`, `getPopiaWarrantyNotice()`, `<DossierTierComparisonTable />` (`variant`: `'full' \| 'compact'`) |
| `src/components/commercial/CommercialSnapshotCheckoutModal.tsx` | Edit | `selectedProfile` (`:113`), `PRICING` (`:131-142`), `handleClose` (`:146-152`), dialog (`:337`), body (`:355`), cards (`:424-459`) | Derive `PRICING` from `DOSSIER_TIERS`, add `initialProfile`/`suburb`/`isOpen` sync, scrollable `max-w-2xl` layout, replace `:424-459` with `<DossierTierComparisonTable>` |
| `src/components/map/drawer/types.ts` | Edit | `onOpenRatesCalculator` on `DrawerTabContext` (`:251`), extended by `DrawerTabComponentProps` (`:262`) | Add `onOpenCommercialCheckout?: (initialProfile?: DossierProfile) => void;` to `DrawerTabContext` |
| `src/components/map/RightDetailDrawer.tsx` | Edit | `tabContext` (`:607-662`), header CTA (`:701-710`), `DropdownMenuContent` (`:723-743`), modal mount (`:982-998`) | Track `commercialInitialProfile` (reset to `'TIER_1_FACTUAL'` at `:704`), add `<DropdownMenuItem asChild>` sample PDF `<a>`, wire `onOpenCommercialCheckout` into `tabContext` |
| `src/components/map/drawer/PropertyTab.tsx` | Edit | `ParcelNextActionPanel` (`:216`) + `ParcelNotesPanel` (`:217`) | Destructure `onOpenCommercialCheckout`, mount `<DossierTierComparisonTable variant="compact" onSelectTier={onOpenCommercialCheckout} />` |
| `src/components/planning/permitwise/FeasibilityDossierExportModal.tsx` | Edit | Selector (`:316-347`), loading (`:353`), banners (`:381-419`), badge (`:462-466`), footer (`:738-814`) | Align Tier 1/2 copy across `:316-466`, replace touched `bg-white`/`emerald-*` tokens with `surface-*`/`state-success`, add wrapped sample PDF `<a>` in footer (`:739,:744`) |
| `src/services/rentalService.ts` | Edit | Hardcoded `0.07` fallback (`:95-103`) | Delete fallback branch so missing comparables return `'Estimate not available'` (`estimatedMonthlyRent: null`, `confidenceScore: null`, `confidenceCategory: null`) |
| `src/types/risk.ts` | Edit | `RiskSubScore` (`:44-49`) | Widen `score: number \| null`, `label: RiskBand \| 'Unknown'` |
| `src/services/riskService.ts` | Edit | Hardcoded `infraScore = 10` & fibre claim (`:134-146`), `weightSum` (`:162-170`) | Emit `Services Risk` (`score: null, label: 'Unknown'`), push `'Services Risk'` to `missingData`, skip `score === null` in `weightSum` |
| `src/components/risk/PropertyRiskPanel.tsx` | Edit | `getBandStyles` (`:54-61`), `:117` `dark:text-white`, `:126-140` `subScores.map` | Export `formatRiskSubScoreDisplay(sub)`, replace `:117` with `text-surface-900`, support `'Unknown'` with non-inverted `bg-surface-100 text-surface-700 border-surface-300` |
| `src/pages/app/ParcelDetailPage.tsx` | Edit | `subScores.map` (`:525-554`), score pill (`:542`) | Consume `formatRiskSubScoreDisplay(sub)` so `null` score displays `'Unknown / Not Assessed'` cleanly |
| `scripts/priority1ab.samplePdfAndTruthHygiene.test.ts` | Create | Absent | Fail-First (`node:test`) covering Priority 1A + Priority 1B invariants and UI rendering |
| `package.json` | Edit | `test:quality` (`:16`) | Append `scripts/priority1ab.samplePdfAndTruthHygiene.test.ts` |

---

## 3. Exact Behavioral & Interface Specifications

### 3.1 Priority 1A: Static `SAMPLE` PDF Contract (`scripts/generate-sample-sea-point-pdf.ts` -> `public/samples/capewise-sample-sea-point.pdf`)
- **Invocation & Determinism:** `export async function buildSampleSeaPointPdfBytes(): Promise<Uint8Array>` constructs an illustrative Sea Point sample using `pdf-lib`, `computeCoctRates({ marketValueZar: 4_500_000, category: 'residential', taxYear: '2026_27_POST_SAPOA' })` (`SpatialComputationService.ts:1099`), and `DOSSIER_STATUTORY_DISCLAIMER` (`import { DOSSIER_STATUTORY_DISCLAIMER } from '../src/services/dossierPdfService'`). Running `npx tsx scripts/generate-sample-sea-point-pdf.ts` writes `public/samples/capewise-sample-sea-point.pdf`.
- **Redaction & POPIA Invariants:**
  - Document title & subject identify `SAMPLE - REDACTED SEA POINT EXAMPLE (NON-STATUTORY)` and keyword tags include `SAMPLE`, `2026_27_POST_SAPOA`.
  - Uses synthetic placeholder erf `ERF 0000-SAMPLE (Sea Point Illustration)` and `SG26: REDACTED-SAMPLE` — never any real private individual name, ID/company/trust number, email, or street house number.
  - Page footers print `"PUBLIC SAMPLE ILLUSTRATION — OWNER IDENTITIES REDACTED — NOT A STATUTORY ZONING CERTIFICATE"`.
  - **Zero** `'NO PI - POPIA Safe'` or `'Safe to Share with Banks'` warranty string unless `WD_STAT_01_NO_PI_CLEARED === true` (which is `false`).
  - Rates breakdown prints `taxYear: 2026_27_POST_SAPOA`, `R4,500,000` sample valuation, `R620,000` residential reduction, `0.00701` rate factor, and `R27,199` / yr (`R2,267` / mo) computed dynamically from `computeCoctRates()`.
  - Binary magic header verified `%PDF-`, loadable via `PDFDocument.load()`, `getPageCount() >= 2`, size `>= 3 KB` and `<= 250 KB`.

### 3.2 Priority 1A: Tier Comparison Catalog & `DossierTierComparisonTable`
- **Canonical Tier Definitions (`DOSSIER_TIERS` exported from `src/components/commercial/DossierTierComparisonTable.tsx`):**
  - `TIER_1_FACTUAL`: `title = 'Tier 1 — Official Property & Valuation Fact Pack'`, `shortLabel = 'Tier 1 (R199)'`, `priceZar = 199`, `statutoryBasis = 'Section 41 Factual Record Safe Harbor (Act 36 of 2002)'` *(spelled out `"Section 41"` — NEVER `"§41"` per `governance:gate`)*.
  - `TIER_2_FEASIBILITY`: `title = 'Tier 2 — PermitWise Development Feasibility & Sealed Report'`, `shortLabel = 'Tier 2 (R450)'`, `priceZar = 450`, `statutoryBasis = 'Full DMS Massing & Section 42 Departure Screening'` *(spelled out `"Section 42"`)*.
- **Canonical `WD-STAT-01` Helper (`getPopiaWarrantyNotice`):**
  - Exported **solely** from `src/components/commercial/DossierTierComparisonTable.tsx`:
    ```ts
    export function getPopiaWarrantyNotice(
      cleared: boolean = WD_STAT_01_NO_PI_CLEARED
    ): string
    ```
  - When `cleared === false`, returns `"POPIA Notice: Personal owner details are redacted in public previews. Unqualified bank-submission POPIA warranties remain gated pending legal counsel sign-off (WD-STAT-01)."` — never containing `"NO PI — POPIA Safe"`, `"NO PI - POPIA Safe"`, or `"POPIA Safe to Share with Banks"`.
- **Component Behaviour:**
  - Props: `{ selectedProfile?: DossierProfile; onSelectTier?: (profile: DossierProfile) => void; variant?: 'full' | 'compact'; className?: string }`.
  - Renders side-by-side comparison `<table>` (inside `overflow-x-auto`) with selectable tier CTA buttons (`min-h-[44px]`) when `onSelectTier` is supplied, plus `<a href="/samples/capewise-sample-sea-point.pdf" target="_blank" rel="noopener noreferrer" className="... min-h-[44px] ...">View Sample PDF (Sea Point Example)</a>`, plus `{getPopiaWarrantyNotice()}`.
  - Design tokens strictly from `src/index.css`: `surface-*`, `primary-*`, `state-*`, `focus-ring`.

### 3.3 Priority 1B: `rentalService.ts` & `riskService.ts` + Shared Risk Badge Helper
- **`src/services/rentalService.ts`:** Deleting `:95-103` guarantees `calculateRentalEstimate(...)` with empty/zero `recentRentalsNearby` returns `estimatedMonthlyRent: null`, `estimationMethod: 'Estimate not available'`, `confidenceScore: null`, `confidenceCategory: null`, `dataSources: []` even when `municipalValuation > 0`.
- **`src/services/riskService.ts`:**
  - `Services Risk` emits `{ category: 'Services Risk', score: null, label: 'Unknown', factors: ['Municipal utility & fibre coverage: Unknown / Not Assessed (no live municipal telemetry feed)'] }` and appends `'Services Risk'` to `missingData`.
  - `subScores` loop skips `s.score === null` before adding to `totalScore` / `weightSum`.
- **`src/components/risk/PropertyRiskPanel.tsx` & `src/pages/app/ParcelDetailPage.tsx`:**
  - Exported helper `formatRiskSubScoreDisplay(sub: RiskSubScore)`:
    - `'Unknown'` / `null`: `labelText: 'Unknown / Not Assessed'`, `scoreText: 'Unknown / Not Assessed'`, `badgeClass: 'bg-surface-100 text-surface-700 border-surface-300'`, `barClass: 'bg-surface-400'`.
    - Numeric sub-scores keep existing band mapping (`scoreText: '${sub.score}/100'`, `labelText: sub.label`).

---

## 4. Ordered TDD Implementation Sequence (Red -> Green -> Verify)

> **Prerequisite Gate:** Obtain Goldfish Stage 9 Re-Audit `PASS` and explicit `IMPLEMENT` authorization, then run `git -C ../capewise-slice-1a worktree add ../capewise-priority-1ab -b feat/priority-1a-1b-sample-truth feat/slice-1a-truth-rates-security`. Execute all edits inside `../capewise-priority-1ab`.

### Phase 1: Write Fail-First Test Suite (Red)
Author `scripts/priority1ab.samplePdfAndTruthHygiene.test.ts` (wired into `package.json` `test:quality`):
- **TC-1A-1 (`WD-STAT-01` & Helper Standardization):** Assert `WD_STAT_01_NO_PI_CLEARED === false` (`src/config/complianceFlags.ts`) and `getPopiaWarrantyNotice()` (`DossierTierComparisonTable.tsx`) matches the gated boundary notice and rejects `'NO PI — POPIA Safe'` / `'Safe to Share with Banks'`.
- **TC-1A-2 (Static Sample PDF Decompressed Stream Verification):** Verify `public/samples/capewise-sample-sea-point.pdf` starts with `%PDF-`, loads via `PDFDocument.load()`, has `getPageCount() >= 2`, carries `SAMPLE` and `'2026_27_POST_SAPOA'` in title/keywords, and **decompresses** all `PDFRawStream` Flate streams (`zlib.inflateSync` inside `loadedDoc.context.enumerateIndirectObjects()`) so decoded PDF page text asserts presence of `'ERF 0000-SAMPLE'`, `'REDACTED'`, `'R620,000'` / `'0.00701'`, and **zero** occurrences of `'NO PI - POPIA Safe'`, `'Safe to Share with Banks'`, or real owner names.
- **TC-1A-3 (Interactive Checkout Modal & Tier Table Harness):** Set up `new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })` + `globalThis.IS_REACT_ACT_ENVIRONMENT = true` (mirroring `src/pages/__tests__/RatesCalculatorPage.unit.test.ts`). Render `<DossierTierComparisonTable />` and `<CommercialSnapshotCheckoutModal isOpen erfNumber="1029" suburb="Sea Point" initialProfile="TIER_1_FACTUAL" onClose={() => {}} />` via `renderToStaticMarkup` and `createRoot` + `act` clicking the Tier 2 selection button — asserting both `R199` and `R450` table rows, `/samples/capewise-sample-sea-point.pdf` anchor, `selectedProfile` sync cleanly flipping selected state, absence of `§` markers, and absence of `bg-white`/`bg-black`/`slate-`/`zinc-`/`indigo-`. Wrap `<MemoryRouter><FeasibilityDossierExportModal ... /></MemoryRouter>` / `<AuthProvider><WorkspaceProvider><MemoryRouter><PropertyTab ... /></MemoryRouter></WorkspaceProvider></AuthProvider>` (or mocked `PropertyTab` props + `<DossierTierComparisonTable variant="compact" />`) to confirm sample PDF link rendering cleanly.
- **TC-1B-1 (`rentalService.ts` Zero-Fabrication):** Call `calculateRentalEstimate(500, 'SR1', 'Cape Town', 'House', 3, [], 4_500_000)` -> assert `estimatedMonthlyRent === null`, `estimationMethod === 'Estimate not available'`, `confidenceScore === null`, `confidenceCategory === null`, `dataSources: []`. Positive control with `[{ id: 'c1', monthlyRent: 22000, date: '2026-10-01', distanceMeter: 150 }]` -> returns `22000` (`'Comparable Rentals Model'`).
- **TC-1B-2 (`riskService.ts` Honest `Services Risk` + Re-Weighted `totalScore`):** Call `calculatePropertyRisk(false, 800, true, [])` -> assert `'Services Risk'` has `score === null`, `label === 'Unknown'`, no `'Fibre-to-the-home coverage: 100%'`, `'Services Risk'` in `missingData`, `confidenceScore === 75` (`'Moderate'`), `totalScore === 10`; call `calculatePropertyRisk(false, null, true, [])` (matching `ParcelDetailPage.tsx:210`) -> assert `confidenceScore === 50` (`'Moderate'`); positive control `evaluateFloodAndWaterTableRisk('Retreat', 8, true)` passes.
- **TC-1B-3 (`PropertyRiskPanel.tsx` & `formatRiskSubScoreDisplay()` for Panel + `ParcelDetailPage`):** Assert `formatRiskSubScoreDisplay({ category: 'Services Risk', score: null, label: 'Unknown', factors: [] })` returns `'Unknown / Not Assessed'` and `'bg-surface-100 text-surface-700 border-surface-300'` (no `dark:bg-surface-800` override!), assert `renderToStaticMarkup(<PropertyRiskPanel risk={result} />)` renders `'Unknown / Not Assessed'`, `'Services Risk'`, zero `'null/100'`, and `text-surface-900` gauge label cleanly, and assert `src/pages/app/ParcelDetailPage.tsx` calls `formatRiskSubScoreDisplay` cleanly without unguarded `{sub.score}/100`.

Run `npx tsx --test scripts/priority1ab.samplePdfAndTruthHygiene.test.ts` and confirm RED failures.

### Phase 2: Implement Priority 1B Truth Hygiene (Green for 1B)
1. Edit `src/services/rentalService.ts`.
2. Edit `src/types/risk.ts`, `src/services/riskService.ts`, `src/components/risk/PropertyRiskPanel.tsx`, and `src/pages/app/ParcelDetailPage.tsx`.
3. Run `npx tsx --test scripts/priority1ab.samplePdfAndTruthHygiene.test.ts` -> confirm `TC-1B-1..3` PASS.

### Phase 3: Implement Priority 1A Sample PDF, Flag & Tier Table (Green for 1A)
1. Edit `src/config/complianceFlags.ts`.
2. Author & run `scripts/generate-sample-sea-point-pdf.ts` -> commit `public/samples/capewise-sample-sea-point.pdf`.
3. Create `src/components/commercial/DossierTierComparisonTable.tsx`.
4. Update `CommercialSnapshotCheckoutModal.tsx`, `src/components/map/drawer/types.ts`, `RightDetailDrawer.tsx`, `PropertyTab.tsx`, and `FeasibilityDossierExportModal.tsx`.
5. Run `npx tsx --test scripts/priority1ab.samplePdfAndTruthHygiene.test.ts` -> confirm ALL Priority 1A + 1B cases PASS.

### Phase 4: Full Verification & Completion Protocol
Inside `../capewise-priority-1ab`:
```bash
npx tsc --noEmit
npx eslint "src/" --quiet
npm run test:quality
npm run test:authz
npm run test:unit
npm run ui:tokens
npm run build
npm run security:scan
npm run security:gate
npm run security:env-names
npm run compliance:check
npm run docs:links
npm run docs:mermaid
npm run governance:gate -- --dir .
```
Complete repo completion protocol (`docs-writer` header/docs sync + `.ai-memory/<date>-priority-1a-1b.md` note).
