<!--
FILE: docs/product/features/README.md
PURPOSE: Index of all CapeWise feature specifications (CW-<DOMAIN>-<NNN>-<slug>.md), status definitions, and delivery tracking.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES:
  - 2026-11-06: Added FILE header per §8.
-->
# CapeWise Feature Specifications

This directory houses the dedicated, evidence-backed feature specification documents for CapeWise capabilities.

Every material capability defined in `../feature-registry.md` maps to a specification file in this directory following the stable naming convention:

```text
CW-<DOMAIN>-<NNN>-<slug>.md
```

Each specification file provides an exhaustive definition of the feature, including:
- Standard AGENTS.md §10 documentation header.
- YAML frontmatter with ID, title, status, delivery, priority, owner, and verification date.
- User problem statement and target persona (where applicable to the audit template).
- Alignment with the core decision chain (`PROPERTY -> PARCEL -> ZONING -> PLANNING -> ENVIRONMENT -> ANALYSIS -> EVIDENCE -> DECISION`).
- Technical implementation details (routes, components, stores, services, APIs).
- Concrete repository evidence and test assertions.
- Current behavior, requirements, and acceptance criteria.

Status values mirror `../feature-registry.md` exactly. Owner values mirror the registry Owner column.

## Index of Feature Specifications (57)

| ID | Capability | Status | Delivery | Priority | Owner | Specification File |
|:---|:------|:-------|:-------|:---------|:------|:-------------------|
| `CW-PAR-001` | ERF / parcel search (address + SG26 + suburb autocomplete) | `COMPLETE` | `PRODUCTION` | P0 | Property Intelligence Lead | [CW-PAR-001-cadastral-search.md](CW-PAR-001-cadastral-search.md) |
| `CW-PAR-002` | Parcel identity card (ERF, SG26, address, suburb, ward, area) | `COMPLETE` | `PRODUCTION` | P0 | Property Intelligence Lead | [CW-PAR-002-parcel-identity-card.md](CW-PAR-002-parcel-identity-card.md) |
| `CW-PAR-003` | Statutory badge bar (zoning, extent, monthly rates, FAR, max height) | `COMPLETE` | `PRODUCTION` | P1 | Property Intelligence Lead | [CW-PAR-003-statutory-badge-bar.md](CW-PAR-003-statutory-badge-bar.md) |
| `CW-PAR-004` | Property dossier PDF export | `PARTIAL` | `PRODUCTION` | P0 | Property Intelligence Lead | [CW-PAR-004-dossier-pdf-export.md](CW-PAR-004-dossier-pdf-export.md) |
| `CW-PAR-005` | Parcel bookmarks and notes | `PARTIAL` | `PRODUCTION` | P2 | Property Intelligence Lead | [CW-PAR-005-bookmarks-notes.md](CW-PAR-005-bookmarks-notes.md) |
| `CW-PAR-006` | Multi-parcel portfolio summary | `PARTIAL` | `BETA` | P2 | Property Intelligence Lead | [CW-PAR-006-multi-parcel-portfolio.md](CW-PAR-006-multi-parcel-portfolio.md) |
| `CW-PLN-001` | Base zone lookup (SR1, GR, GB, MU, SR2) with DMS 2015 scheme rules | `COMPLETE` | `PRODUCTION` | P0 | Urban Planning Lead | [CW-PLN-001-base-zoning-dms2015.md](CW-PLN-001-base-zoning-dms2015.md) |
| `CW-PLN-002` | Zoning envelope (FAR, coverage, height, setbacks) | `COMPLETE` | `PRODUCTION` | P0 | Urban Planning Lead | [CW-PLN-002-zoning-envelope.md](CW-PLN-002-zoning-envelope.md) |
| `CW-PLN-003` | Development rights card (secondary dwelling, FAR bulk, setback lines) | `COMPLETE` | `PRODUCTION` | P1 | Urban Planning Lead | [CW-PLN-003-development-rights-card.md](CW-PLN-003-development-rights-card.md) |
| `CW-PLN-004` | Heritage overlay detection and boundary display | `PARTIAL` | `BETA` | P1 | Urban Planning Lead | [CW-PLN-004-heritage-overlay.md](CW-PLN-004-heritage-overlay.md) |
| `CW-PLN-005` | Site Assembly Studio (multi-parcel consolidation) | `PARTIAL` | `EXPERIMENTAL` | P2 | Urban Planning Lead | [CW-PLN-005-site-assembly-studio.md](CW-PLN-005-site-assembly-studio.md) |
| `CW-VAL-001` | CoCT statutory rates computation (FY2024/2025/2026) | `COMPLETE` | `PRODUCTION` | P0 | Valuation & Finance Lead | [CW-VAL-001-statutory-rates-coct.md](CW-VAL-001-statutory-rates-coct.md) |
| `CW-VAL-002` | Comparable Sales Finder with distance-weighted CMA | `COMPLETE` | `PRODUCTION` | P1 | Valuation & Finance Lead | [CW-VAL-002-comparable-sales-finder.md](CW-VAL-002-comparable-sales-finder.md) |
| `CW-VAL-003` | UDZ tax incentive simulator | `COMPLETE` | `PRODUCTION` | P1 | Valuation & Finance Lead | [CW-VAL-003-udz-tax-simulator.md](CW-VAL-003-udz-tax-simulator.md) |
| `CW-VAL-004` | AI-assisted market valuation (AVM with confidence) | `COMPLETE` | `PRODUCTION` | P1 | Valuation & Finance Lead | [CW-VAL-004-ai-market-valuation.md](CW-VAL-004-ai-market-valuation.md) |
| `CW-VAL-005` | Property transaction history | `PARTIAL` | `BETA` | P2 | Valuation & Finance Lead | [CW-VAL-005-transaction-history.md](CW-VAL-005-transaction-history.md) |
| `CW-ENV-001` | Cape Flats flood/stormwater hazard detection | `COMPLETE` | `PRODUCTION` | P0 | Environmental Intelligence Lead | [CW-ENV-001-stormwater-flood-hazard.md](CW-ENV-001-stormwater-flood-hazard.md) |
| `CW-ENV-002` | Air quality, wildfire, and NDVI risk panel | `COMPLETE` | `PRODUCTION` | P1 | Environmental Intelligence Lead | [CW-ENV-002-air-quality-wildfire-ndvi.md](CW-ENV-002-air-quality-wildfire-ndvi.md) |
| `CW-ENV-003` | 500m catchment buffer + amenity scanner | `COMPLETE` | `PRODUCTION` | P0 | Environmental Intelligence Lead | [CW-ENV-003-catchment-buffer-amenity.md](CW-ENV-003-catchment-buffer-amenity.md) |
| `CW-ENV-004` | Solar potential assessment | `PARTIAL` | `BETA` | P2 | Environmental Intelligence Lead | [CW-ENV-004-solar-potential.md](CW-ENV-004-solar-potential.md) |
| `CW-MAP-001` | MapLibre GL EPSG:4326 cadastral canvas | `COMPLETE` | `PRODUCTION` | P0 | Frontend UI Lead | [CW-MAP-001-cadastral-canvas.md](CW-MAP-001-cadastral-canvas.md) |
| `CW-MAP-002` | Layer panel (categories, visibility, opacity, legend) | `COMPLETE` | `PRODUCTION` | P0 | Frontend UI Lead | [CW-MAP-002-layer-panel.md](CW-MAP-002-layer-panel.md) |
| `CW-MAP-003` | Unified top-center spatial action pill (draw, select, buffer, measure) | `COMPLETE` | `PRODUCTION` | P1 | Frontend UI Lead | [CW-MAP-003-spatial-action-pill.md](CW-MAP-003-spatial-action-pill.md) |
| `CW-MAP-004` | Canvas workspace panels (left discovery rail, right drawer, resizable layout) | `COMPLETE` | `PRODUCTION` | P0 | Frontend UI Lead | [CW-MAP-004-workspace-canvas-layout.md](CW-MAP-004-workspace-canvas-layout.md) |
| `CW-MAP-005` | 3D terrain + building extrusion | `PARTIAL` | `BETA` | P2 | Frontend UI Lead | [CW-MAP-005-3d-terrain-extrusion.md](CW-MAP-005-3d-terrain-extrusion.md) |
| `CW-MAP-006` | Saved map views and basemap presets | `PARTIAL` | `PRODUCTION` | P2 | Frontend UI Lead | [CW-MAP-006-saved-views-presets.md](CW-MAP-006-saved-views-presets.md) |
| `CW-SPA-001` | Draw and edit geometry (polygon, line, point) | `COMPLETE` | `PRODUCTION` | P1 | GIS Systems Architect | [CW-SPA-001-draw-edit-geometry.md](CW-SPA-001-draw-edit-geometry.md) |
| `CW-SPA-002` | Distance and area measurement | `COMPLETE` | `PRODUCTION` | P1 | GIS Systems Architect | [CW-SPA-002-distance-area-measurement.md](CW-SPA-002-distance-area-measurement.md) |
| `CW-SPA-003` | Parametric geodesic buffer analysis | `COMPLETE` | `PRODUCTION` | P0 | GIS Systems Architect | [CW-SPA-003-geodesic-buffer.md](CW-SPA-003-geodesic-buffer.md) |
| `CW-SPA-004` | Parcel intersection and spatial filter | `PARTIAL` | `PRODUCTION` | P0 | GIS Systems Architect | [CW-SPA-004-spatial-intersection-overlap.md](CW-SPA-004-spatial-intersection-overlap.md) |
| `CW-SPA-005` | OSM Overpass spatial queries (amenity, transport, POI) | `PARTIAL` | `BETA` | P2 | GIS Systems Architect | [CW-SPA-005-osm-overpass-queries.md](CW-SPA-005-osm-overpass-queries.md) |
| `CW-DEC-001` | Development feasibility summary (zoning envelope + rates + flood risk) | `COMPLETE` | `PRODUCTION` | P1 | Principal Product Strategist & Urban Planning Lead | [CW-DEC-001-development-feasibility-summary.md](CW-DEC-001-development-feasibility-summary.md) |
| `CW-DEC-002` | Deals / acquisition pipeline (CRM Kanban) | `COMPLETE` | `PRODUCTION` | P1 | Principal Product Strategist & Urban Planning Lead | [CW-DEC-002-deals-pipeline.md](CW-DEC-002-deals-pipeline.md) |
| `CW-DEC-003` | Scenario comparison (multi-parcel or multi-zoning) | `PARTIAL` | `BETA` | P1 | Principal Product Strategist & Urban Planning Lead | [CW-DEC-003-scenario-comparison.md](CW-DEC-003-scenario-comparison.md) |
| `CW-AIX-001` | GIS spatial agent (natural-language + ArcGIS + OSM) | `COMPLETE` | `PRODUCTION` | P0 | AI & GIS Systems Lead | [CW-AIX-001-gis-spatial-agent.md](CW-AIX-001-gis-spatial-agent.md) |
| `CW-AIX-002` | Market chat (viewport-aware property intelligence) | `COMPLETE` | `PRODUCTION` | P1 | AI & GIS Systems Lead | [CW-AIX-002-market-chat.md](CW-AIX-002-market-chat.md) |
| `CW-AIX-003` | AI parcel insight (Gemini-powered, PII-scrubbed) | `PARTIAL` | `PRODUCTION` | P1 | AI & GIS Systems Lead | [CW-AIX-003-ai-parcel-insight.md](CW-AIX-003-ai-parcel-insight.md) |
| `CW-AIX-004` | Firebase AI Logic (on-device Gemini Nano + cloud fallback) | `PARTIAL` | `BETA` | P2 | AI & GIS Systems Lead | [CW-AIX-004-firebase-ai-logic.md](CW-AIX-004-firebase-ai-logic.md) |
| `CW-COL-001` | Projects workspace (create, add parcels, drawings) | `COMPLETE` | `PRODUCTION` | P1 | Collaboration & Workflow Lead | [CW-COL-001-projects-workspace.md](CW-COL-001-projects-workspace.md) |
| `CW-COL-002` | Saved drawings and spatial annotations | `COMPLETE` | `PRODUCTION` | P1 | Collaboration & Workflow Lead | [CW-COL-002-saved-drawings-annotations.md](CW-COL-002-saved-drawings-annotations.md) |
| `CW-COL-003` | Tasks and workflow management | `PARTIAL` | `PRODUCTION` | P2 | Collaboration & Workflow Lead | [CW-COL-003-tasks-workflow.md](CW-COL-003-tasks-workflow.md) |
| `CW-COL-004` | Team collaboration panel | `PARTIAL` | `BETA` | P2 | Collaboration & Workflow Lead | [CW-COL-004-team-collaboration-panel.md](CW-COL-004-team-collaboration-panel.md) |
| `CW-COL-005` | Property watchlists | `PARTIAL` | `PRODUCTION` | P2 | Collaboration & Workflow Lead | [CW-COL-005-property-watchlists.md](CW-COL-005-property-watchlists.md) |
| `CW-DAT-001` | CoCT ArcGIS REST (Land Parcels + Zoning live queries) | `COMPLETE` | `PRODUCTION` | P0 | Data Platform Lead | [CW-DAT-001-coct-arcgis-rest.md](CW-DAT-001-coct-arcgis-rest.md) |
| `CW-DAT-002` | Azure Blob Storage (SAS-gated uploads) | `COMPLETE` | `PRODUCTION` | P1 | Data Platform Lead | [CW-DAT-002-azure-blob-storage.md](CW-DAT-002-azure-blob-storage.md) |
| `CW-DAT-003` | OSM Overpass + Nominatim geocoder | `PARTIAL` | `PRODUCTION` | P1 | Data Platform Lead | [CW-DAT-003-osm-overpass-nominatim.md](CW-DAT-003-osm-overpass-nominatim.md) |
| `CW-DAT-004` | Data status dashboard and source health | `PARTIAL` | `BETA` | P2 | Data Platform Lead | [CW-DAT-004-data-status-dashboard.md](CW-DAT-004-data-status-dashboard.md) |
| `CW-ENT-001` | Multi-tenant RBAC (super_admin, tenant_admin, standard_user) | `COMPLETE` | `PRODUCTION` | P0 | Platform & Tenancy Lead | [CW-ENT-001-multi-tenant-rbac.md](CW-ENT-001-multi-tenant-rbac.md) |
| `CW-ENT-002` | Tenant admin panel (users, roles, permissions) | `COMPLETE` | `PRODUCTION` | P0 | Platform & Tenancy Lead | [CW-ENT-002-tenant-admin-panel.md](CW-ENT-002-tenant-admin-panel.md) |
| `CW-ENT-003` | Super admin dashboard (platform-wide oversight) | `COMPLETE` | `PRODUCTION` | P0 | Platform & Tenancy Lead | [CW-ENT-003-super-admin-dashboard.md](CW-ENT-003-super-admin-dashboard.md) |
| `CW-ENT-004` | GA4 analytics consent (POPIA-compliant) | `COMPLETE` | `PRODUCTION` | P0 | Platform & Tenancy Lead | [CW-ENT-004-ga4-analytics-consent.md](CW-ENT-004-ga4-analytics-consent.md) |
| `CW-ENT-005` | Impersonation audit logs | `PARTIAL` | `PRODUCTION` | P1 | Platform & Tenancy Lead | [CW-ENT-005-impersonation-audit-logs.md](CW-ENT-005-impersonation-audit-logs.md) |
| `CW-EXP-001` | WCAG 2.2 AA focus ring + keyboard navigation | `COMPLETE` | `PRODUCTION` | P0 | Product Experience Lead | [CW-EXP-001-wcag-focus-keyboard.md](CW-EXP-001-wcag-focus-keyboard.md) |
| `CW-EXP-002` | Responsive map canvas (mobile + tablet + desktop) | `COMPLETE` | `PRODUCTION` | P0 | Product Experience Lead | [CW-EXP-002-responsive-map-canvas.md](CW-EXP-002-responsive-map-canvas.md) |
| `CW-EXP-003` | Map canvas clear-center (no floating HUD occlusion) | `COMPLETE` | `PRODUCTION` | P1 | Product Experience Lead | [CW-EXP-003-clear-center-canvas.md](CW-EXP-003-clear-center-canvas.md) |
| `CW-EXP-004` | Onboarding flow | `PARTIAL` | `PRODUCTION` | P2 | Product Experience Lead | [CW-EXP-004-onboarding-flow.md](CW-EXP-004-onboarding-flow.md) |
| `CW-EXP-005` | Error, empty, loading, and offline states | `PARTIAL` | `PRODUCTION` | P1 | Product Experience Lead | [CW-EXP-005-error-empty-loading-offline.md](CW-EXP-005-error-empty-loading-offline.md) |

## Governance Notes

- `ADR-0001` (`../decisions/ADR-0001-feature-registry-governance.md`, IMPLEMENTED) and `ADR-0016` (`../decisions/ADR-0016-feature-registry-governance.md`, PROPOSED) share the same slug/topic — flagged as a duplicate in `../feature-registry.md` Governance Notes. Consolidation (keep ADR-0001, retire/merge ADR-0016) is pending user review; no ADR files were changed in this pass.
- Registry evidence discrepancies vs disk are annotated in `../feature-registry.md` Governance Notes and in the affected specs (`CW-VAL-002`, `CW-DEC-002`, `CW-AIX-002`).
