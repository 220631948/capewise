<!--
 * ============================================================
 * FILE: docs/product/features/CW-DAT-003-osm-overpass-nominatim.md
 * PURPOSE:
 *   Spec for CW-DAT-003 (OSM Overpass + Nominatim geocoder).
 *   PARTIAL/PRODUCTION/P1 capability via GIS agent OSM tools with /api/proxy
 *   allowlisting. Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record OSM tool inputs/outputs and proxy allowlist guards.
 *   - Acceptance criteria for Overpass and geocoder integration.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: osmQuery + osmGeocoder + proxy allowlist path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md DAT row; src/agent-core/tools/osmQuery.ts
 *   - src/agent-core/tools/osmGeocoder.ts; /api/proxy allowlist
 *
 * DATA FLOW:
 *   Input: registry capability text + evidence file headers.
 *   Output: audit spec (no runtime code).
 *
 * CHANGE NOTES:
 *   - Audit tone only; no new feature proposals.
 *   - Status mirrors registry exactly (PARTIAL/PRODUCTION).
 *
 * AI AGENT NOTES:
 *   - Cite only verified repo paths; leave uncommitted per user decision.
 *   - Hosts must match /api/proxy allowlist; Tier-1 osm + ODbL assertion.
 * ============================================================
 -->
---
id: CW-DAT-003
title: OSM Overpass + Nominatim geocoder
status: PARTIAL
delivery: PRODUCTION
priority: P1
recommendation: KEEP
owner: Data Platform Lead
confidence: MEDIUM
last_verified: 2026-09-21
---

# CW-DAT-003: OSM Overpass + Nominatim Geocoder

## Summary

PARTIAL/PRODUCTION/P1 capability providing OSM Overpass queries and Nominatim
forward/reverse geocoding via GIS agent tools behind the `/api/proxy`
allowlist. Coverage remains partial per the capability registry audit pass.

## Current Implementation

- **Tools**: `src/agent-core/tools/osmQuery.ts` and
  `src/agent-core/tools/osmGeocoder.ts` — OSM tool paths.
- **Proxy**: `/api/proxy` allowlist gating OSM egress hosts.

## Evidence

- `src/agent-core/tools/osmQuery.ts` — Overpass query tool.
- `src/agent-core/tools/osmGeocoder.ts` — Nominatim geocoder tool.

## Current Behavior

- GIS agent resolves OSM queries and geocoding through allowlisted proxy
  egress with Tier-1 sourcing.

## Requirements

- Egress hosts must remain allowlisted; Overpass and Nominatim guards from
  CW-SPA-005 apply.
- Tier-1 `source:osm` labeling with ODbL assertion is preserved.

## Acceptance Criteria

- AC-1: OSM tools resolve via the evidence paths behind the proxy allowlist.
- AC-2: Tier-1 sourcing and ODbL assertion are preserved.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
