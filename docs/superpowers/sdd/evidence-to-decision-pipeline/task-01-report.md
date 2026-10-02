# Task 01 Implementation Report: Spatial Evidence & Underwriting Snapshot Model

## Summary of Changes
1. **`src/types/domain.ts`**:
   - Defined `UnderwritingChecklistItem`, `StatutoryUnderwritingSnapshot`, `ZoningEnvelopeSnapshot`, `SpatialFindingSnapshot`, and `DealEvidenceDossier`.
   - Updated `DealRecord` to include `evidenceDossier?: DealEvidenceDossier`.
   - Updated file documentation header (§10 AGENTS.md).
2. **`src/components/deals/AddDealDialog.tsx`**:
   - Extended `AddDealDialogProps` to accept `initialData` containing `coordinates`, `erfNumber`, `zoningEnvelope`, `spatialFindings`, `areaSqm`, `areaTier`, `valuationTier`.
   - Enhanced `handleSubmit` to automatically compile the `DealEvidenceDossier` and build an initial `dueDiligenceChecklist` flagging missing/unverified fields (`valuationTier === UNAVAILABLE`, `areaTier === UNAVAILABLE`, and HPOZ heritage findings).
   - Replaced low-contrast text on the CoCT statutory calculation box with WCAG AA compliant semantic tokens (`bg-surface-100 dark:bg-surface-950`, `text-surface-900 dark:text-white`).
   - Added an expandable "Captured Underwriting & Spatial Evidence" preview accordion.
   - Enforced EPSG:4326 Null-Island coordinate validation via `isValidLngLat`.
3. **`src/components/map/RightDetailDrawer.tsx`**:
   - Enriched `AddDealDialog` instantiation to pass parcel coordinates, erfNumber, area extent, valuation tier, zoning envelope, and active spatial findings (HPOZ heritage overlay and flood hazard risk).

## Verification
- `npx tsc --noEmit` passed with 0 errors.
- `npx eslint --quiet "src/types/domain.ts" "src/components/deals/AddDealDialog.tsx" "src/components/map/RightDetailDrawer.tsx"` passed with 0 errors.
- Verified in live browser that `AddDealDialog` mounts with updated props and styles.
