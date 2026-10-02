# Task 01 Brief: Spatial Evidence & Underwriting Snapshot Model

## TASK
Implement the `DealEvidenceDossier` contract and wire automatic comprehensive spatial intelligence capture into `AddDealDialog.tsx` and `RightDetailDrawer.tsx`.

## PURPOSE
Ensure that when an analyst converts a parcel or spatial analysis into an acquisition deal, the rich spatial findings (buffers, HPOZ heritage status, transit proximity), statutory rates underwriting (`coctFY2025()`), zoning envelope, and data confidence tiers are frozen into an audit-proof, immutable `evidenceDossier` on the `DealRecord`.

## USER_VALUE
Eliminates data loss between the map and the CRM. Acquisition managers and investment committees can rely on an immutable historical underwriting snapshot that doesn't silently drift when municipal valuation rolls or layers change.

## OBSERVED_PROBLEM
Currently, `AddDealDialog` only receives basic strings (`erfNumber`, `address`, `value`, `notes`). All spatial buffer results, HPOZ intersections, confidence tiers, and statutory rates calculations are lost upon deal creation. Furthermore, the rates calculation preview box in `AddDealDialog` suffers from low text contrast in light mode.

## SCOPE
- Add `DealEvidenceDossier`, `StatutoryUnderwritingSnapshot`, `ZoningEnvelopeSnapshot`, `SpatialFindingSnapshot`, and `UnderwritingChecklistItem` interfaces to `src/types/domain.ts`.
- Update `DealRecord` in `src/types/domain.ts` to include `evidenceDossier?: DealEvidenceDossier`.
- Enrich `RightDetailDrawer.tsx` `AddDealDialog` props to supply coordinates, parcel feature context, and spatial findings.
- Enhance `AddDealDialog.tsx` to automatically construct `evidenceDossier`, compile the initial due-diligence gap checklist for missing/estimated fields, display an expandable evidence preview accordion, and fix light-theme text contrast.

## OUT_OF_SCOPE
- Building the `DealDossierDrawer` in `DealsPage` (Task 02).
- PDF memo generation (Task 03).

## BASE_COMMIT
`f625613`

## FILES_OR_MODULES
- `src/types/domain.ts`
- `src/components/deals/AddDealDialog.tsx`
- `src/components/map/RightDetailDrawer.tsx`

## OWNED_INTERFACES
- `DealEvidenceDossier`
- `UnderwritingChecklistItem`
- `AddDealDialogProps`

## PROTECTED_BEHAVIOR
- All coordinates in EPSG:4326 `[longitude, latitude]`.
- CoCT FY2025 statutory rate formulas preserved without modification.
- Multi-tenancy isolation (`tenantId`, `ownerUid`) preserved.
- Mandatory §10 file documentation headers on all touched files.

## FUNCTIONAL_ACCEPTANCE_CRITERIA
1. `DealRecord` supports `evidenceDossier?: DealEvidenceDossier`.
2. `AddDealDialog` displays an expandable "Captured Underwriting & Spatial Evidence" preview showing what evidence is being frozen.
3. Created deals persist the `evidenceDossier` including coordinates, rates underwriting, zoning envelope, and due diligence checklist.
4. Text in `AddDealDialog` rates preview box is readable and meets WCAG AA contrast in both light and dark modes.

## TEST_REQUIREMENTS
- `npx tsc --noEmit` must pass with 0 errors.
- `npx eslint --quiet "src/"` must pass with 0 errors.
