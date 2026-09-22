# CapeWise Feature Specifications

This directory houses the dedicated, evidence-backed feature specification documents for CapeWise capabilities.

Every material capability defined in `docs/product/feature-registry.md` maps to a specification file in this directory following the stable naming convention:

```text
CW-<DOMAIN>-<NNN>-<slug>.md
```

## Specification File Template

Each specification file provides an exhaustive definition of the feature, including:
- Standard AGENTS.md §10 documentation header.
- YAML frontmatter with ID, title, status, delivery, priority, owner, and verification date.
- User problem statement and target persona.
- Alignment with the core decision chain (`PROPERTY -> PARCEL -> ZONING -> PLANNING -> ENVIRONMENT -> ANALYSIS -> EVIDENCE -> DECISION`).
- Technical implementation details (routes, components, stores, services, APIs).
- Concrete repository evidence and test assertions.
- Current behavior, requirements, and acceptance criteria.

## Index of Feature Specifications

| ID | Title | Domain | Status | Specification File |
|:---|:------|:-------|:-------|:-------------------|
| `CW-PAR-001` | Cadastral Parcel & Address Search Autocomplete | Property | `COMPLETE` | [CW-PAR-001-cadastral-search.md](CW-PAR-001-cadastral-search.md) |
| `CW-PAR-002` | Parcel Identity Card & Overview | Property | `COMPLETE` | [CW-PAR-002-parcel-identity-card.md](CW-PAR-002-parcel-identity-card.md) |
| `CW-PAR-003` | Parcel Statutory Badge Bar | Property | `COMPLETE` | [CW-PAR-003-statutory-badge-bar.md](CW-PAR-003-statutory-badge-bar.md) |
| `CW-PAR-004` | Statutory Dossier PDF Export | Property | `COMPLETE` | [CW-PAR-004-dossier-pdf-export.md](CW-PAR-004-dossier-pdf-export.md) |
| `CW-PAR-005` | Spatial Bookmarks & Parcel Notes | Property | `COMPLETE` | [CW-PAR-005-bookmarks-notes.md](CW-PAR-005-bookmarks-notes.md) |
| `CW-PAR-006` | Multi-Parcel Assembly & Portfolio | Property | `COMPLETE` | [CW-PAR-006-multi-parcel-portfolio.md](CW-PAR-006-multi-parcel-portfolio.md) |
| `CW-VAL-001` | CoCT Municipal Valuation & Statutory Rates | Valuation | `COMPLETE` | [CW-VAL-001-statutory-rates-coct.md](CW-VAL-001-statutory-rates-coct.md) |
| `CW-MAP-004` | Workspace Panel Layout & Resilient Canvas | Map Canvas | `COMPLETE` | [CW-MAP-004-workspace-canvas-layout.md](CW-MAP-004-workspace-canvas-layout.md) |
| `CW-PLN-001` | Base Zoning & DMS 2015 Scheme Rules | Planning | `COMPLETE` | [CW-PLN-001-base-zoning-dms2015.md](CW-PLN-001-base-zoning-dms2015.md) |
| `CW-ENV-001` | Stormwater & Flood Hazard Intelligence | Environment | `COMPLETE` | [CW-ENV-001-stormwater-flood-hazard.md](CW-ENV-001-stormwater-flood-hazard.md) |
| `CW-SPA-004` | Spatial Layer Intersection & Boundary Overlap | Spatial | `COMPLETE` | [CW-SPA-004-spatial-intersection-overlap.md](CW-SPA-004-spatial-intersection-overlap.md) |
| `CW-DEC-001` | Development Feasibility Summary & Assessment | Decision | `COMPLETE` | [CW-DEC-001-development-feasibility-summary.md](CW-DEC-001-development-feasibility-summary.md) |
| `CW-AIX-001` | GIS Spatial AI Agent & Query Copilot | AI & Copilot | `COMPLETE` | [CW-AIX-001-gis-spatial-agent.md](CW-AIX-001-gis-spatial-agent.md) |
