# Verification Matrix: Evidence-to-Decision Pipeline

| ID | Verification Item | Target | Method | Expected Output | Status |
|---|---|---|---|---|---|
| **V-01** | TypeScript compilation | Entire repository | `npx tsc --noEmit` | Exit code 0, 0 errors | PENDING |
| **V-02** | ESLint check | Changed files | `npx eslint --quiet "src/"` | Exit code 0, 0 errors | PENDING |
| **V-03** | Evidence snapshot capture | `AddDealDialog.tsx` | Unit / Component check | `dealPayload.evidenceDossier` carries frozen rates, zoning, buffer findings, and checklist | PENDING |
| **V-04** | Light/dark theme contrast | `AddDealDialog.tsx` | Visual inspection | Terminal rates box meets WCAG AA contrast in both light and dark modes | PENDING |
| **V-05** | Deal Dossier Drawer open | `DealsPage.tsx` | Chrome DevTools live test | Clicking Kanban card or table row opens `DealDossierDrawer` without page reload | PENDING |
| **V-06** | Due diligence checklist toggle | `DealDossierDrawer.tsx` | Chrome DevTools live test | Checking DD item updates item status and reflects in progress bar | PENDING |
| **V-07** | Stage advancement from drawer | `DealDossierDrawer.tsx` | Chrome DevTools live test | Advancing stage moves card in Kanban and updates `stage` | PENDING |
| **V-08** | IC Deal Memo PDF export | `DealMemoPDFReport.tsx` | Chrome DevTools live test | Clicking "Export IC Memo" triggers formatted printable document | PENDING |
| **V-09** | Production Build | Vite + esbuild | `npm run build` | Exit code 0, clean build artifacts | PENDING |
| **V-10** | Tenant isolation & security | Firestore mutations | Code & network review | `tenantId` & `ownerUid` enforced on all deal mutations | PENDING |
