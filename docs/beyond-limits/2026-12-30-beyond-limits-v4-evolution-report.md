<!--
FILE: docs/beyond-limits/2026-12-30-beyond-limits-v4-evolution-report.md
PURPOSE: Summary of CapeWise Beyond Limits v4 delivered across the 3-PR train (#1868, #1879, PR 3).
LAST-VERIFIED: 2026-12-30
CHANGE NOTES:
  - 2026-12-30: Initial authoring for Beyond Limits v4 PR train.
  - 2026-12-30: Clarified live paginated valuation-roll schema and illustrative preview status for Acquisition Radar pending live multi-layer join.
-->

# CapeWise: Beyond Limits v4 — Evolution & Delivery Report

**Date:** 2026-12-30
**Branch train:** `feat/trunk-health-and-rescue-v3` (PR #1868) → `feat/beyond-limits-v4-dxf-mcp` (PR #1879) → `feat/beyond-limits-v4-suburb-radar` (PR 3)

## 1. Current-State Assessment & Trunk Rescue (PR #1868 — `85d8d5278`)
- Fixed `origin/master` `ui:tokens` ratchet regression (`7634 > 7587`) by migrating 162 legacy `surface-*` references in `src/components/workspace/PropertyWorkspacePanel.tsx` to semantic tokens (`7486 / 7587`, 122/122 contrast pairs, 0 fail classes).
- Rescued `beyond-limits-v3` (BDM/LUM Development Pipeline `DATA-031`, Grid Capacity `DATA-032`, server-only Sentinel-2 L2A COG spectral sampler with `geotiff` excluded from client bundles, 26 agent-core tools preserving `origin/master` SSRF/egress/abort/2 MB guards).
- Rescued closed PR #1090 (`feat/suburb-billing-explorer`) pages on public zero-auth routes (`/app/services/billing`, `/app/services/arrears`, `/app/services/valuations`) with `Valuations_Suburbs_for_2022_and_2025` registered as `DATA-033` to avoid colliding with `DATA-031`.
- Re-enabled all 8 paused GitHub Actions workflows.

## 2. Architect DXF, Dossier Enrichment, MCP v2 & Agent Discovery (PR #1879 — `1c33589b3`)
- **Pillar 2A (Architect 4-layer projected DXF):** Pure-TypeScript AutoCAD R2000 (`AC1015`) ASCII DXF serializer (`$INSUNITS=6`, Local Metric, Lo19 `EPSG:2048`, UTM 34S `EPSG:32734`) with proper `AcDbEntity` / `AcDbPolyline` / `AcDbFace` / `AcDbText` subclass markers, `MultiPolygon` inset preservation, disclosed uniform conservative setback fallback, `POST /api/cad/dxf/preview` (public 2D), `POST /api/cad/dxf/massing` (auth 3D), and semantic-token `CadDxfExportCard`. Never redistributes restricted `zoning_dms` (`ODP_SPLIT_5/0`).
- **Pillar 2B (Dossier enrichment):** Wired server-only Sentinel-2 seasonal spectral delta + nearest CoCT Fire Station (`ODP_SPLIT_5/7`, `outFields=FIRE_STN_NAME` with ArcGIS `json.error` fail-closed handling) into `/api/context/property-dossier`.
- **Pillar 3A (MCP v2 & CoCT failover):** Removed hardcoded `[18.472, -34.058]` fallback at both sites in `src/mcp/capewiseMcpServer.ts`, added `ZeroInventionValue` envelopes, `CAPEWISE_MCP_TIER=core|all`, 8k-token response budget guard, `capewise_health`, `c3_service_velocity`, `suburb_stress_profile`, `capewise://datasets/index`, `capewise://reference/dms-2015`, `compare_parcels` prompt, and 5-minute `esapqa`↔`citymaps` failover + Hub Item ID resolver.
- **Pillar 3B (Agent discovery):** Upgraded `public/llms.txt`, emitted static `public/.well-known/api-catalog`, `public/.well-known/mcp.json`, and `public/.well-known/agent-skills/index.json` with SHA-256 digests, and added `Content-Type` headers in `firebase.json`.
- **Security hardening:** Eliminated a polynomial ReDoS regex in `sanitizeFileSlug` caught by CodeQL; resolved all 7 CodeRabbit review findings prior to merge.

## 3. Suburb Infrastructure Stress 360° & Acquisition Radar (PR 3)
- Registered `DATA-034` through `DATA-041` in `docs/planning/08-licence-registry.json` under City of Cape Town Open Data Policy 27781 v3 (`2024 Household Survey microdata` explicitly excluded).
- **Pillar 1 (`suburbStressService.ts`):** Live paginated ArcGIS query over `OFFICIAL_SUBURB`, `NUM_RES_PROP`, `GV2022_VAL`, and `GV2025_VAL` (single-flight TTL cache, fail-closed `upstream-unavailable` empty state on outage — zero fabricated fallback figures), `n >= 200` default leaderboard floor, `n < 5` suppression (Hanover Park rule), and industrial bulk denominator quarantine.
- **Pillar 4 (`acquisitionRadarService.ts`):** Deterministic scoring engine and API surface (public top-3 per suburb, authenticated full list, zero Deeds Office ownership claims) currently backed by clearly labeled `illustrative-preview` seed rows pending the live multi-layer join across `DATA-031`/`DATA-032`/`DATA-033`/`DATA-041`.
- **Dev-only `break-ui` harness (`src/utils/breakUiFixtures.ts`):** Gated strictly behind `import.meta.env.DEV` (`?data=worst|empty|one|1000`) and verified absent from production `dist/assets/`.

## 4. Clean-Room Competitive Synthesis & Trade-offs
- Adopted empirical small-sample suppression and industrial denominator quarantine patterns inspired by open-data neighbourhood analytics.
- Adopted static RFC 9727 `/.well-known/api-catalog`, `llms.txt`, and SHA-256 agent-skills discovery without copying proprietary code or branding.
- Adopted Go/Python MCP resilience patterns (`esapqa`↔`citymaps` failover, Hub Item ID resolution, zero-invention envelopes, response budgets) directly in TypeScript so Azure production requires zero extra language runtimes.

## 5. Validation Evidence
- PR #1868: 12/12 CI & Security checks green; merged as `85d8d5278`.
- PR #1879: 17/17 CI & Security checks green (including CodeQL and Accessibility Audit); 0 unresolved review threads; merged as `1c33589b3`.
- PR 3: Full local verification (`typecheck`, `lint`, `ui:tokens`, `build`, `qa:lazy-chunks`, `test:discover`, `governance:gate`, `jargon:gate`, `citations:gate`, `security-gate.sh --full`) executed before opening PR 3.
