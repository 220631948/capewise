<!--
 * ============================================================
 * FILE: docs/product/features/CW-SPA-005-osm-overpass-queries.md
 * PURPOSE:
 *   Spec for CW-SPA-005 (OSM Overpass spatial queries: amenity, transport,
 *   POI). PARTIAL/BETA/P2 capability via GIS agent OSM tools. Mirrors
 *   CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record OSM query inputs/outputs and agent tool display.
 *   - Acceptance criteria for Overpass and geocoder tool paths.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: osmQuery + osmGeocoder agent tool path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md SPA row; src/agent-core/tools/osmQuery.ts
 *   - src/agent-core/tools/osmGeocoder.ts
 *
 * DATA FLOW:
 *   Input: registry capability text + evidence file headers.
 *   Output: audit spec (no runtime code).
 *
 * CHANGE NOTES:
 *   - Audit tone only; no new feature proposals.
 *   - Status mirrors registry exactly (PARTIAL/BETA).
 *
 * AI AGENT NOTES:
 *   - Cite only verified repo paths; leave uncommitted per user decision.
 *   - Tier-1 source osm + ODbL assertion; hosts must match /api/proxy
 *     allowlist; remarks throw; limit 500 elements and 180s.
 * ============================================================
 -->
---
id: CW-SPA-005
title: OSM Overpass spatial queries (amenity, transport, POI)
status: PARTIAL
delivery: BETA
priority: P2
recommendation: KEEP
owner: GIS Systems Architect
confidence: MEDIUM
last_verified: 2026-09-21
---

# CW-SPA-005: OSM Overpass Spatial Queries (Amenity, Transport, POI)

## Summary

PARTIAL/BETA/P2 capability providing OSM Overpass amenity, transport, and POI
queries with Nominatim geocoding via GIS agent tools. Coverage remains partial
per the capability registry audit pass.

## Current Implementation

- **Tools**: `src/agent-core/tools/osmQuery.ts` (`osm_query`) and
  `src/agent-core/tools/osmGeocoder.ts` (`osm_geocoder`) — Overpass `data=`
  POST and Nominatim forward/reverse paths.

## Evidence

- `src/agent-core/tools/osmQuery.ts` — OSM Overpass query tool.
- `src/agent-core/tools/osmGeocoder.ts` — OSM geocoder tool.

## Current Behavior

- GIS agent surfaces amenity, transport, and POI queries with Tier-1
  `source:osm` labeling and ODbL assertion.

## Requirements

- Overpass requests enforce element (500), timeout (180s), and remarks-throw
  guards; Nominatim enforces `User-Agent` + `Referer`, `[0,0]` and range
  rejection, limit 5, empty-throws.
- Hosts must match the `/api/proxy` allowlist.

## Acceptance Criteria

- AC-1: OSM tools resolve amenity, transport, and POI queries within guard
  limits.
- AC-2: Tier-1 sourcing and ODbL assertion are preserved.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
