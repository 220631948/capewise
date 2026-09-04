# Decisions Log — CapeWise GIS + CRM Evolution

1. **Option A (Deeply Integrated In-Place Spatial-to-CRM Bridge)**:
   - User confirmed Option A.
   - Deal creation and active deal tracking are embedded directly within `RightDetailDrawer` and `CadastreDataTableModal`.
   - Spatial context (erf, address, extent, zoning, valuation, rates) is automatically piped into deal creation.
2. **Canonical 10-Stage Pipeline**:
   - Strictly adhere to `PIPELINE_STAGES` from `domain.ts` (`lead`, `qualified`, `site_analysis`, `due_diligence`, `valuation`, `negotiation`, `offer`, `under_contract`, `closed`, `lost`).
   - Kanban board supports drag-and-drop using `@dnd-kit`, persisting stage changes to Firestore.
3. **Data Integrity & Governance**:
   - Zero fabricated live data.
   - Demo/fixture deals are explicitly badged as `DEMO` and excluded from production financial totals.
   - CoCT statutory rates follow the official formula: `(taxableValuation * rateFactor) / 12`.
4. **Keyless Map Attributions**:
   - Mini-maps on landing page utilize CARTO and Esri raster tiles without private keys, maintaining required copyright attributions.
