<!--
 * ============================================================
 * FILE: docs/product/features/CW-DAT-001-coct-arcgis-rest.md
 * PURPOSE:
 *   Spec for CW-DAT-001 (CoCT ArcGIS REST: Land Parcels + Zoning live
 *   queries). COMPLETE/PRODUCTION/P0 capability via cctOpenData client path.
 *   Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record ArcGIS live query inputs/outputs and parcel/zoning display.
 *   - Acceptance criteria for Land Parcels and Zoning layer queries.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: cctOpenDataClient + cctOpenDataConfig path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md DAT row; src/source_connectors/cctOpenDataClient.ts
 *   - src/config/cctOpenDataConfig.ts
 *
 * DATA FLOW:
 *   Input: registry capability text + evidence file headers.
 *   Output: audit spec (no runtime code).
 *
 * CHANGE NOTES:
 *   - Audit tone only; no new feature proposals.
 *   - Status mirrors registry exactly; ArcGIS verified live 2026-09-06.
 *
 * AI AGENT NOTES:
 *   - Cite only verified repo paths; leave uncommitted per user decision.
 *   - Polygon queries require esri rings + where=1=1 + outSR/inSR 4326,
 *     max 200 records, f=geojson.
 * ============================================================
 -->
---
id: CW-DAT-001
title: CoCT ArcGIS REST (Land Parcels + Zoning live queries)
status: COMPLETE
delivery: PRODUCTION
priority: P0
recommendation: KEEP
owner: Data Platform Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-DAT-001: CoCT ArcGIS REST (Land Parcels + Zoning Live Queries)

## Summary

COMPLETE/PRODUCTION/P0 capability providing live CoCT ArcGIS Land Parcels and
Zoning queries for the GIS agent and MapPage (verified live 2026-09-06).

## Current Implementation

- **Client**: `src/source_connectors/cctOpenDataClient.ts` — CoCT open data
  client for ArcGIS REST queries.
- **Config**: `src/config/cctOpenDataConfig.ts` — ArcGIS endpoint and layer
  configuration.
- **Hosts**: GIS agent and MapPage consumers.

## Evidence

- `src/source_connectors/cctOpenDataClient.ts` — open data client.
- `src/config/cctOpenDataConfig.ts` — open data config.

## Current Behavior

- GIS agent and MapPage resolve live Land Parcels and Zoning records via the
  ArcGIS REST path with GeoJSON outputs.

## Requirements

- Polygon queries use esri `rings` payloads with `where=1=1`,
  `outSR`/`inSR` 4326, 200-record cap, and `f=geojson`.
- Property layer figures exclude valuation fields; valuation resolves via
  `coctFY2025()` and registry records only.

## Acceptance Criteria

- AC-1: Live parcel and zoning queries resolve via the client and config
  evidence paths.
- AC-2: Query guards (rings, SR, record cap, GeoJSON) are preserved.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
