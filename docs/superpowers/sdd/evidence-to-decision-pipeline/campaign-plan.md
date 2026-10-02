# Campaign Plan: Evidence-to-Decision Pipeline Hardening

> **Campaign ID:** `capewise-evidence-to-decision-pipeline`
> **Slug:** `evidence-to-decision-pipeline`
> **Surface:** `/app/map` -> `AddDealDialog` -> `/app/deals` (`DealDossierDrawer`) -> PDF Memo Export
> **Version:** `1.0.0`
> **Author:** Principal Product Architect & Engineering Orchestrator

## 1. Problem Statement & User Journey
Currently, CapeWise allows analysts to perform rich spatial analysis (buffers, zoning massing envelopes, statutory rates calculation with CoCT FY2025 tiers, HPOZ heritage checks) on `/app/map`. However, when converting an investigated parcel into an acquisition deal (`AddDealDialog`), this intelligence is reduced to a single raw notes string. 

Once created in `/app/deals`:
- The deal has no inspection drawer inside the CRM workbench.
- The captured spatial and statutory evidence is inaccessible.
- There is no structured due-diligence verification checklist for missing municipal roll data (`UNAVAILABLE` / `ESTIMATED`).
- Investment committees cannot export a formatted deal memo linking spatial findings with transaction terms.

## 2. Feature Package Scope (3 Coherent Features)

### Feature 1: Spatial Evidence & Underwriting Snapshot Model
- **File surfaces:** `src/types/domain.ts`, `src/types/capewise.ts`, `src/components/deals/AddDealDialog.tsx`, `src/components/map/RightDetailDrawer.tsx`
- **Capabilities:**
  - Define `DealEvidenceDossier` contract with versioned underwriting snapshot, statutory rates breakdown, zoning envelope, spatial findings with `DataConfidenceTier`, and `UnderwritingChecklist`.
  - Enhance `RightDetailDrawer` and `AddDealDialog` to pass full parcel spatial context, statutory underwriting, and active spatial findings.
  - Render an expandable "Captured Underwriting & Spatial Evidence" preview inside `AddDealDialog` before submission.
  - Fix light-mode text contrast in `AddDealDialog` rates box.

### Feature 2: Slide-Over Deal Dossier Drawer in `/app/deals`
- **File surfaces:** `src/components/deals/dossier/DealDossierDrawer.tsx`, `src/components/deals/kanban/KanbanCard.tsx`, `src/components/deals/kanban/KanbanBoard.tsx`, `src/pages/app/DealsPage.tsx`
- **Capabilities:**
  - Build `DealDossierDrawer` adhering to design tokens (`surface-*`, `primary-500`, 44px min touch targets, WCAG AA).
  - Open drawer upon clicking any Kanban card or table row in `DealsPage`.
  - Present tabbed or sectioned views:
    1. **Underwriting Scorecard:** Property valuation, statutory rates breakdown (`coctFY2025()`), residential/commercial factor, rebates, fixed municipal utility charges.
    2. **Zoning & Development Rights:** DMS 2015 code, FAR, height limit, coverage, permissible uses.
    3. **Spatial Evidence & Overlays:** Buffer proximity findings (HPOZ heritage, transit, crime) with `ConfidenceBadge` indicators.
    4. **Due Diligence Gap Checklist:** Interactive verification items generated from `UNAVAILABLE` or `ESTIMATED` fields (e.g. "Deeds Office Title Deed Search", "Cadastral Survey Diagram").
  - Stage advance / regress action buttons inside drawer with toast feedback.

### Feature 3: Investment Committee (IC) Deal Memo PDF Export
- **File surfaces:** `src/components/deals/dossier/DealMemoPDFReport.tsx`, `DealDossierDrawer.tsx`
- **Capabilities:**
  - Create printable deal memo using `react-to-print` formatting.
  - Includes executive acquisition terms, frozen rates underwriting, spatial evidence summary, and due diligence completion status.
  - 1-click trigger from `DealDossierDrawer`.

## 3. Protected Invariants
- EPSG:4326 WGS84 coordinates `[longitude, latitude]` and Null-Island `[0,0]` guardrails preserved.
- CoCT FY2025 statutory rate formulas `(taxableValuation * rateFactor) / 12` preserved.
- Multi-tenant isolation: `tenantId` and `ownerUid` enforced on all deal mutations.
- Design tokens: `surface-*`, `primary-*` tokens only, shades 50-950.
- Mandatory file documentation headers (§10 AGENTS.md) on all created/modified files.
- Zero new runtime dependencies (uses existing `@radix-ui`, `lucide-react`, `react-to-print`).
