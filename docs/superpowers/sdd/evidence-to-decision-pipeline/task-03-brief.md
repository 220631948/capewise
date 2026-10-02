# Task 03 Brief: Investment Committee (IC) Deal Memo PDF Export

## TASK
Build `DealMemoPDFReport.tsx` and integrate 1-click IC Deal Memo PDF export into `DealDossierDrawer.tsx`.

## PURPOSE
Equip property acquisition teams with an institutional-grade, printable/exportable Investment Committee deal memo directly from the pipeline workbench, combining deal commercial terms with frozen spatial evidence and statutory underwriting.

## USER_VALUE
Allows analysts and executives to generate polished, executive-ready IC packages for credit committee approval and loan origination in 1 click, without manual copy-pasting into slide decks or spreadsheets.

## OBSERVED_PROBLEM
Deals in `/app/deals` can only be exported as raw CSV, GeoJSON, or JSON data rows. There is no formatted, printable Investment Committee Deal Memo that visualizes the underwriting breakdown, spatial evidence, and due-diligence audit trail.

## SCOPE
- Create `src/components/deals/dossier/DealMemoPDFReport.tsx` using `react-to-print`.
- Include:
  - Header: Deal name, Erf ID, suburb, date, CapeWise Urban Property Intelligence branding.
  - Section 1: Executive Summary & Acquisition Terms (Offer amount, estimated value, projected net yield, stage).
  - Section 2: CoCT Statutory Rates & Municipal Utility Underwriting (Taxable valuation, rates factor, monthly rates, refuse, water, electricity).
  - Section 3: Development & Zoning Rights Envelope (DMS 2015, FAR, height, coverage, permissible uses).
  - Section 4: Spatial Evidence & Environmental Constraints (Buffers, heritage status, transit proximity, confidence badges).
  - Section 5: Due Diligence Audit & Verification Status (Completed vs. pending due diligence items).
  - Sign-off approval block.
- Wire print action to "Export IC Memo" button in `DealDossierDrawer.tsx`.

## OUT_OF_SCOPE
- Modifying general parcel PDF export in `/app/parcel/:id`.

## BASE_COMMIT
Commit resulting from Task 02.

## FILES_OR_MODULES
- `src/components/deals/dossier/DealMemoPDFReport.tsx` (NEW)
- `src/components/deals/dossier/DealDossierDrawer.tsx` (MODIFY)

## PROTECTED_BEHAVIOR
- Clean print CSS styles (`@media print`, page breaks, high-contrast dark text on white paper).
- Mandatory §10 file documentation headers.
- Currency formatted in ZAR (South African Rand).

## FUNCTIONAL_ACCEPTANCE_CRITERIA
1. Clicking "Export IC Memo" in `DealDossierDrawer` triggers the print/PDF preview dialog.
2. The generated memo contains acquisition terms, statutory rates, zoning envelope, spatial findings, and due diligence status.
3. Printed styling is clean, professional, and free of UI buttons or interactive drawer chrome.

## TEST_REQUIREMENTS
- `npx tsc --noEmit` must pass with 0 errors.
- `npx eslint --quiet "src/"` must pass with 0 errors.
- Live browser test in Chrome DevTools asserting print trigger and content rendering.
