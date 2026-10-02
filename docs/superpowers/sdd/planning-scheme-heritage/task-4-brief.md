# Task 4 Brief — DevelopmentRightsCard & Planning Tab / Dossier Integration

## TASK
Build the `DevelopmentRightsCard.tsx` component, mount it in `ParcelPlanningTab.tsx`, and extend the due diligence PDF dossier with statutory planning and heritage sections.

## PURPOSE
Surface the development rights calculations, secondary dwelling feasibility, and HPOZ heritage status in the user interface and exported client documents.

## USER VALUE
Users get an interactive, comprehensive planning assessment directly inside the property planning tab and in client-ready PDF reports.

## SCOPE
1. Create `src/components/planning/DevelopmentRightsCard.tsx`:
   - Consumes `DevelopmentRightsService` and `HeritageService`.
   - Layout:
     - Header: Zoning code, Zoning category, HPOZ Status chip (`VERIFIED` or `COMPUTED`).
     - Feasibility Section:
       - If Residential: Secondary Dwelling Feasibility badge (`Primary Right: Permitted`, `Conditional`, `Prohibited`), max second dwelling GFA chip, parking requirement chip, and height limits.
       - If Commercial: Max Permissible Commercial GFA, Floor Factor, Height Limit, Primary Permitted Land Uses list.
     - Setback & Envelope Breakdown: Street setback line, common boundary setback line, maximum site coverage %.
   - Styled with Tailwind design tokens (`surface-*`, `primary-*`, accessible colors).
   - Touch targets >= 44px on interactive controls.
2. In `src/components/planning/ParcelPlanningTab.tsx`:
   - Mount `DevelopmentRightsCard` at the top of the planning tab.
   - Connect active parcel properties.
3. In `src/services/dossierModel.ts` & `src/components/report/PropertyPDFReport.tsx`:
   - Add Section 5: "Statutory Development Rights & Heritage Clearance".
   - Sourced from `DevelopmentRightsService` and `HeritageService`.
   - Includes secondary dwelling eligibility, permissible bulk, and HPOZ clearance with statutory disclaimers.
4. Update `scripts/test-planning-heritage.ts` to test dossier planning model outputs.

## FILES / MODULES (Allowlist)
- `src/components/planning/DevelopmentRightsCard.tsx` (CREATE)
- `src/components/planning/ParcelPlanningTab.tsx` (MODIFY)
- `src/services/dossierModel.ts` (MODIFY)
- `src/components/report/PropertyPDFReport.tsx` (MODIFY)
- `scripts/test-planning-heritage.ts` (MODIFY)

## ACCEPTANCE CRITERIA
1. `DevelopmentRightsCard` renders correctly for both residential and commercial parcels.
2. `ParcelPlanningTab` displays the card at the top.
3. PDF report includes Section 5 when generated.
4. `npx tsc --noEmit` passes with 0 errors.
5. All test suites pass.
