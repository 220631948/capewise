# Task 4 Report — DevelopmentRightsCard & Planning Tab / Dossier Integration

## STATUS
COMPLETE

## COMMIT
`34774ca` (feat(planning): development rights card, planning tab integration, and dossier export (Task 4))

## SUMMARY OF WORK
1. **Created `src/components/planning/DevelopmentRightsCard.tsx`**:
   - Structured into 3 zones:
     - **Zone A**: Header with Zoning Code pill (`devRights.zoningCode`), Category (`devRights.zoningCategory`), and HPOZ Status chip with `ConfidenceBadge` (`VERIFIED` or `COMPUTED`).
     - **Zone B (Adaptive Feasibility)**:
       - Residential (SR1/SR2/GR): Secondary dwelling feasibility badge (`Primary Right (Permitted)` under MPBL §35 vs `Consent Required`), metrics grid (Max footprint capped at statutory 120m², wall/roof height limits, required parking bays, site coverage ceiling), and collapsible statutory conditions with accessible 44px touch targets.
       - Commercial / Mixed-Use (GB/MU/GI): Commercial bulk metrics grid (Max Permissible GFA, Floor Factor FAR, Height Limit, Site Coverage), and primary permitted uses pills.
     - **Zone C**: Boundary Setbacks breakdown (Street, Common, Rear).
   - Follows Tailwind v4 design tokens (`surface-*`, `primary-*`, no raw hex outside design system).
   - AA contrast compliance in light and dark modes.
   - Comprehensive §10 documentation header.

2. **Modified `src/components/planning/ParcelPlanningTab.tsx`**:
   - Imported and mounted `<DevelopmentRightsCard feature={feature} />` at the top of the planning tab above the potential score hero.
   - Updated §10 documentation header with change notes.

3. **Modified `src/services/dossierModel.ts`**:
   - Added `DossierPlanningSection` interface.
   - Exported `buildPlanningSection(properties, lngLat)` consuming `DevelopmentRightsService` and `HeritageService`.
   - Safely guarded with `isValidWgs84Coord` and try/catch handlers so bad inputs or Null-Island coordinates degrade cleanly to `coordValid: false` without throwing.
   - Updated §10 documentation header with change notes and dependencies.

4. **Modified `src/components/report/PropertyPDFReport.tsx`**:
   - Added Section 5: "Statutory Development Rights & Heritage Clearance (Advisory)" rendered from `buildPlanningSection()`.
   - Surfaces HPOZ clearance with NHRA Section 34 permit requirements and gazette proclamation numbers.
   - Renders DMS 2015 development rights: zoning classification, coverage ceiling, permissible bulk GFA, secondary dwelling feasibility (residential), or commercial bulk/FAR (commercial), and building line setbacks.
   - Includes mandatory statutory advisory disclaimer:
     "Development rights are governed by the City of Cape Town Development Management Scheme (DMS 2015). Confirm all rights, zoning certificates, and setbacks with the City of Cape Town before submitting building plans or financial commitments."
   - Updated §10 documentation header.

5. **Modified `scripts/test-planning-heritage.ts`**:
   - Added Section 4: "Planning Tab & Dossier Model Integration".
   - 39 new assertions validating Bo-Kaap heritage + SR1 rights, Retreat heritage + SR1 rights, Central CBD commercial bulk rights, Durbanville clear status, Null-Island degradation, out-of-range coords, and null properties bags.
   - Test suite now has 215 total tests passing 100%.

## TEST SUMMARY
- `npx tsx scripts/test-planning-heritage.ts`: 215/215 passed, 0 failed.
- `npx eslint --quiet`: 0 errors.
- `npx tsc --noEmit`: 0 errors.

## CHANGED FILES (Allowlist)
- `src/components/planning/DevelopmentRightsCard.tsx` (CREATED)
- `src/components/planning/ParcelPlanningTab.tsx` (MODIFIED)
- `src/services/dossierModel.ts` (MODIFIED)
- `src/components/report/PropertyPDFReport.tsx` (MODIFIED)
- `scripts/test-planning-heritage.ts` (MODIFIED)

## CONCERNS / NOTES
None. All components adhere strictly to EPSG:4326 coordinate conventions, Null-Island guardrails, and non-fabrication mandates.
