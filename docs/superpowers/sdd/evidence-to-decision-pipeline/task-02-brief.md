# Task 02 Brief: Slide-Over Deal Dossier Drawer in /app/deals

## TASK
Build and integrate `DealDossierDrawer.tsx` into `/app/deals`, wiring Kanban cards and table rows to open the drawer for in-pipeline inspection and due-diligence checklist tracking.

## PURPOSE
Provide acquisition managers with an in-context inspection drawer in `/app/deals` to review frozen statutory underwriting scorecards, zoning massing rights, spatial evidence findings, and due diligence verification items without navigating away from the CRM workbench.

## USER_VALUE
Keeps analysts focused in their deal pipeline while conducting due diligence, tracking verification gaps, and advancing deal stages.

## OBSERVED_PROBLEM
Currently, clicking a deal card in `DealsPage.tsx` does nothing. The only actions are drag/drop or clicking "Dossier", which navigates away to `/app/parcel/:id`—a generic page that re-fetches raw CCT open data and loses all CRM context (notes, stages, target close date, frozen underwriting).

## SCOPE
- Create `src/components/deals/dossier/DealDossierDrawer.tsx`.
- Wire `KanbanCard.tsx` and `DealsPage.tsx` table to set `activeDossierDeal` and open the drawer.
- Display:
  - Header: Deal title, priority, stage, close action, map locate action, and IC memo export trigger.
  - Tab 1 / Section 1: Statutory Underwriting Scorecard (rates, water, refuse, electricity, yield, valuation).
  - Tab 2 / Section 2: Zoning & Massing envelope (FAR, height, coverage, uses).
  - Tab 3 / Section 3: Spatial Evidence Findings (buffer proximity, heritage, crime) with `ConfidenceBadge` indicators.
  - Tab 4 / Section 4: Due Diligence Verification Checklist with interactive checkboxes to toggle item status.
- Wire stage advancement buttons (`Advance Stage`, `Previous Stage`) inside the drawer with toast feedback.

## OUT_OF_SCOPE
- PDF memo layout implementation (Task 03).

## BASE_COMMIT
Commit resulting from Task 01.

## FILES_OR_MODULES
- `src/components/deals/dossier/DealDossierDrawer.tsx` (NEW)
- `src/components/deals/kanban/KanbanCard.tsx` (MODIFY)
- `src/pages/app/DealsPage.tsx` (MODIFY)

## PROTECTED_BEHAVIOR
- Design tokens: `surface-*`, `primary-*`, `focus-ring`, 44px min touch targets.
- Keyboard accessibility: Escape closes drawer, visible focus rings, aria labels.
- Tenancy isolation preserved on deal updates.
- Mandatory §10 file documentation headers.

## FUNCTIONAL_ACCEPTANCE_CRITERIA
1. Clicking any Kanban card or table row in `/app/deals` opens `DealDossierDrawer`.
2. Frozen underwriting scorecard, zoning massing, spatial evidence findings, and due diligence checklist render cleanly.
3. Checking a due diligence item updates the checklist status.
4. Advancing stage inside drawer updates deal stage with toast notification.
5. Escape key or close button cleanly dismisses drawer.

## TEST_REQUIREMENTS
- `npx tsc --noEmit` must pass with 0 errors.
- `npx eslint --quiet "src/"` must pass with 0 errors.
- Live browser test in Chrome DevTools asserting drawer open, render, and close.
