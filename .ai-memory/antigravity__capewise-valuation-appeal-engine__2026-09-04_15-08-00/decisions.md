# Architecture & Design Decisions: Track B

## 1. Domain Model
- `ValuationRollRecord`: Represents roll entry with GV year, roll type, municipal market value, rating category, monthly rates, and source reference.
- `ValuationAnomalyReport`: Computes variance between roll cycles (e.g. GV2022 vs GV2025), flags anomaly severity (Normal, Moderate, Critical Overvaluation, Under-valuation), and calculates monthly/annual rate differential.
- `MpraObjectionPacket`: Full Section 49 Form A/B objection dossier containing applicant details, erf identifiers, proposed market valuation, comparable sales evidence grid, and statutory argument narrative.

## 2. Backend Synthesis
- Use `pdf-lib` in `server.ts` to assemble the official-style 2-page MPRA Section 49 Objection Notice with watermark, signature block, comparable sales schedule, and statutory disclaimer.
- Maintain consistency with AGENTS.md §5 CoCT tariff factor formulas and EPSG:4326 geospatial invariants.

## 3. UI/UX Workflow
- Floating/dockable `ValuationAppealStudioDrawer.tsx` matching the design system (`surface-*`, `primary-*`, design tokens from `src/index.css`).
- Direct integration into `RightDetailDrawer.tsx` under Market / Valuation tab, allowing any selected parcel to be directly evaluated or launched into the Valuation Appeal Studio.
