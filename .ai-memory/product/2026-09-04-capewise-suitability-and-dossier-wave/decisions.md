# Decisions Log — CapeWise Suitability Studio & Cryptographic Dossier Wave

## Strategic Alignment Decisions (from /grill-me)
1. **Core Feature Wave**: Combined Power Wave: Spatial Multi-Criteria Decision Analysis (MCDA) Suitability Studio (Track A) + Cryptographic Due Diligence Dossier Center (Track C).
2. **Architecture**: Full Server Geoprocessing — Offload all spatial intersection, multi-criteria weight scoring, and SHA-256 cryptographic digest computation to Node.js Express backend endpoints with cached responses.
3. **UX & Placement**: Integrated Map Studio Drawer + Property Workspace — Floating interactive studio directly on `/app/map` with 1-click launch from any selected property via `ContextualSpatialActionBar` and `RightDetailDrawer`.

## Technical & Domain Invariants
- **Coordinate Standard**: EPSG:4326 `[longitude, latitude]` across all API endpoints, models, and exports.
- **Null-Island Guardrails**: Hard rejection on `[0,0]`.
- **Cryptographic Attestation**: SHA-256 digest computed over canonicalized parcel facts (erf, suburb, zoning, valuation, rates, suitability score, constraints, timestamp, tenantId).
- **Design System**: Exclusively use `surface-*` (50–950) and `primary-*` tokens from `src/index.css`. Zero raw hex colors.
- **Documentation**: 45+ line `FILE:` documentation headers on all created and modified source files.
- **Zero Raw Alerts**: Use `useToast` or `ConfirmDialog` primitives.
