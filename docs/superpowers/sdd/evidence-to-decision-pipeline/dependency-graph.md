# Dependency Graph: Evidence-to-Decision Pipeline

```mermaid
graph TD
    T1[Task 1: Evidence & Underwriting Snapshot Model] --> T2[Task 2: Slide-Over Deal Dossier Drawer in DealsPage]
    T2 --> T3[Task 3: IC Deal Memo PDF Export]
    T1 --> T4[Task 4: Live Browser E2E & Full Regression Verification]
    T2 --> T4
    T3 --> T4
```

## Surface & Contract Interactions

| Task | Owned Surface / Contract | Downstream Consumers | Conflict Risk | Execution Order |
|---|---|---|---|---|
| **Task 1** | `DealRecord.evidenceDossier` contract (`domain.ts`), `AddDealDialog.tsx`, `RightDetailDrawer.tsx` | Task 2, Task 3 | Low (additive interface on `DealRecord`) | Sequential (1st) |
| **Task 2** | `DealDossierDrawer.tsx`, `KanbanCard.tsx`, `DealsPage.tsx` | Task 3, Task 4 | Medium (composed into `DealsPage`) | Sequential (2nd) |
| **Task 3** | `DealMemoPDFReport.tsx`, export action trigger in `DealDossierDrawer` | Task 4 | Low (leaf export component) | Sequential (3rd) |
| **Task 4** | E2E Browser validation, TypeScript compilation, ESLint, production build | Whole branch | None (read-only validation) | Final (4th) |
