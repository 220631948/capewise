# Task 2 Brief — Enhanced Property Overview Card

## TASK
Refactor the overview tab in RightDetailDrawer into a clean, scannable property summary
card with structured sections, key metrics at a glance, and one-click action buttons.

## PURPOSE
The current overview tab is a vertical scroll of unstructured fields. Users need a
consolidated "property snapshot" showing the most important metrics immediately, with
clear visual hierarchy and quick actions.

## USER VALUE
Analysts can assess a property in seconds without scrolling through 12 tabs. The key
decision-driving metrics (valuation, area, zoning, rates) are visible immediately.

## SCOPE
1. Create `src/components/property/PropertyOverviewCard.tsx`:
   - Structured layout with 3 visual zones:
     a) **Identity header**: Address, Erf number, SG26 code, suburb, municipality
     b) **Key metrics grid** (2x3 or 3x2): Area (m²), Zoning (with ConfidenceBadge),
        Municipal Valuation (ZAR), Monthly Rates (ZAR), Land-use, UDZ status
     c) **Quick actions row**: "Add to Deals", "Ask AI", "Generate Report", "Compare"
   - Consumes `ErfRecord` (same as current drawer), plus `ConfidenceBadge` from Task 1
   - Emits action callbacks: onAddDeal, onAskAI, onGenerateReport, onCompare
2. In `RightDetailDrawer.tsx`, replace the overview tab content with `<PropertyOverviewCard />`
   - Keep the existing overlay strip below (now with confidence badges from Task 1)
   - Preserve all existing action wiring (AddDealDialog, AI bridge, etc.)

## OUT OF SCOPE
- Restructuring other tabs
- Adding new data fetching or API calls
- Modifying the tab navigation itself

## FILES / MODULES
- CREATE: `src/components/property/PropertyOverviewCard.tsx`
- MODIFY: `src/components/map/RightDetailDrawer.tsx` (overview tab section)

## INTERFACES
- Props: `{ feature: ErfRecord, onAddDeal, onAskAI, onGenerateReport, onCompare, className? }`
- Consumes: `ConfidenceBadge` from `@/components/ui/ConfidenceBadge`
- Consumes: `DataConfidenceTier` from `@/types/confidence`

## DEPENDENCIES
- Task 1 (ConfidenceBadge component and types)
- lucide-react icons
- Tailwind surface-*/primary-* tokens

## ACCEPTANCE CRITERIA
1. PropertyOverviewCard renders identity, metrics, and actions in structured layout
2. Overview tab in drawer uses the new card
3. All action buttons wire to existing handlers (AddDealDialog, AI rail, report, compare)
4. Metrics show correct ConfidenceBadge tiers
5. `npx tsc --noEmit` passes
6. `npx eslint --quiet "src/"` passes

## TEST REQUIREMENTS
- TypeScript compilation verifies type correctness
- Visual review of card layout

## SECURITY REQUIREMENTS
- No PII exposure beyond existing drawer behavior

## GIS REQUIREMENTS
- No coordinate manipulation

## ACCESSIBILITY REQUIREMENTS
- Card heading structure (h3/h4)
- Action buttons: descriptive aria-labels, 44px min touch target, focus-visible ring
- Metrics announced by screen readers via semantic HTML

## PERFORMANCE REQUIREMENTS
- No new network requests; all data from existing props
- Memoize expensive computations (valuation matrix) if not already memoized

## EVIDENCE REQUIREMENTS
- `npx tsc --noEmit` exit 0
- `npx eslint --quiet "src/"` exit 0

## STOP CONDITIONS
- Do not restructure other tabs
- Do not add new API calls
- Do not modify the tab bar itself
