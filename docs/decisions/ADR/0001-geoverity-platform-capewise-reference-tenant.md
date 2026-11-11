<!--
FILE: docs/decisions/ADR/0001-geoverity-platform-capewise-reference-tenant.md
PURPOSE: Architecture decision record (cite by full path; IDs collide across sequences).
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# ADR 0001: GeoVerity Platform Hierarchy & CapeWise Reference Tenant

## Status
**ACCEPTED** (2026-08-31)

## Context
The platform initially originated as **CapeWise**, a dedicated urban property intelligence and municipal valuation GIS tool for the City of Cape Town (CoCT), South Africa.
As the platform expands toward multi-region spatial intelligence, environmental risk analysis, evidence management, and automated report publication, a flexible platform architecture is required that avoids locking the overarching software into a single geographic municipality, while preserving all existing CoCT statutory valuation models and data packs.

## Decision
1. **Platform Hierarchy**:
   Adopt **GeoVerity** as the unified platform parent name:
   - **GeoVerity Intelligence**: Spatial calculation, scoring models, and market analytics.
   - **GeoVerity Maps**: MapLibre vector tile rendering, Deck.gl layers, and 3D terrain/solar simulations.
   - **GeoVerity Evidence**: Field observations, property notes, provenance tracking, and data source connectors.
   - **GeoVerity Research**: Socratic research briefs, cadastral lookup, and zoning risk parsing.
   - **GeoVerity Agent**: Supervised agentic orchestration and structured Gemini AI reasoning.
   - **GeoVerity Reports**: Publication preflight, deterministic finding compilation, and immutable sign-off.

2. **Reference Tenant**:
   - **CapeWise** is retained as the flagship reference tenant and verified municipal data pack for the City of Cape Town (CoCT).
   - All statutory valuation bands, Erf cadastres, Hartebeesthoek94 reprojection rules, and CoCT municipal rates logic remain active and fully supported as the premier regional data pack.

## Consequences & Tradeoffs
- **Positives**: Enables seamless expansion to other metros/countries (e.g. Johannesburg, London, Singapore) without renaming core schemas or rebuilding the UI shell.
- **Tradeoffs**: Requires maintaining clear separation between platform-generic interfaces (e.g. `SpatialComputationService`, `evidenceLedger`) and tenant-specific data packs (`COCT_TEMPORAL_VALUATION_BANDS`).
