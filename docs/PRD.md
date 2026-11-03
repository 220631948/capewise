<!--
FILE: docs/PRD.md
PURPOSE: Product Requirements Document - canonical product requirements and scope.
LAST-VERIFIED: 2026-11-03
CHANGE NOTES: Created as part of autonomous documentation consolidation.
-->

# CapeWise Product Requirements Document (PRD)

## Product Vision
CapeWise is a multi-tenant urban property intelligence and WebGIS platform focused on Cape Town and the Western Cape. It provides property lookup, mapping, spatial analysis, evidence-based due diligence, and reporting capabilities.

## Target Users
- Property professionals (valuers, consultants, developers)
- Municipal/planning stakeholders
- Real estate analysts
- Legal/compliance teams
- General users conducting property research

## Core Capabilities (Verified from codebase)
- **Property intelligence**: Parcel/property lookup and detailed property information
- **Interactive mapping**: WebGIS with MapLibre GL, Google Maps integration, multiple base maps/layers
- **Spatial analysis**: Buffering, analysis tools, environmental/hazard overlays
- **Planning & zoning**: Permit rights, zoning information, statutory rule validation
- **Reporting & evidence**: Feasibility reports, cryptographic sealing, downloadable artifacts
- **Authentication & RBAC**: Multi-role access (super_admin, tenant_admin, standard_user) with tenant isolation
- **Commercial features**: Subscription/entitlement system with payment flows

## Non-Functional Requirements
- **Security**: Tenant isolation, server-side authorization, PII protection
- **Performance**: Code splitting, lazy loading, optimized map rendering
- **Accessibility**: WCAG compliance considerations
- **Data integrity**: Evidence provenance, source tracking
- **GIS accuracy**: EPSG:4326 coordinate system, proper CRS handling

## Scope Boundaries
- Focused on Cape Town and Western Cape
- Web-first application (React + Vite)
- Integration with municipal/open data sources
- No mobile native app (web responsive)

## Open Questions
See [docs/product/open-questions.md](product/open-questions.md) for tracked decisions.
