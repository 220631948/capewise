<!--
FILE: docs/decisions/ADR/0007-omni-search-overlay-registry-and-landing-modernization.md
PURPOSE: Architecture decision record (cite by full path; IDs collide across sequences).
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# ADR 0007: Omni-Search Command Palette, Active Overlay Registry, and Landing Modernization

## Status
**ACCEPTED** (2026-08-31)

## Context
Following the Antigravity 3.0 remediation and browser verification mandate, the user experience requires:
1. Aligned marketing and capability copy across `src/pages/Landing.tsx` and `src/components/landing/*`.
2. A single, unified Omni-Search Command Palette (`Cmd/Ctrl + K`) replacing fragmented search bars.
3. An `ActiveOverlayRegistry` state coordinator to prevent map canvas obscuration.
4. Hardened Recharts containers preventing negative dimension warnings in detail drawers.
5. Direct upstream municipal cadastre querying with explicit offline status indicators.

## Decisions
1. **Evidence-Led Marketing & Landing Page**:
   - Reframe `src/pages/Landing.tsx` around statutory municipal due diligence, City of Cape Town Valuation Roll (GV2023/2025), SG Cadastre, and SHA-256 sealed reports.
2. **Global Omni-Search (`Cmd+K`)**:
   - Centralize address geocoding, cadastre Erf lookup, layer toggling, and AI spatial queries into `OmniSearchCommandPalette`.
3. **Active Overlay Registry**:
   - Implement `OverlayRegistryContext` ensuring mutually exclusive expansion of large panels (`RightDetailDrawer`, `GisAgentPanel`, `SimilarParcelsModal`) to preserve $\ge 75\%$ visible map canvas.
4. **Recharts Defensive Lifecycle**:
   - Enforce `min-h-[220px] w-full` styling and `ResponsiveContainer minWidth={1} minHeight={1}` across `ValuationTrendChart.tsx` and analytics previews.
5. **Direct Upstream Cadastre with Graceful Degradation**:
   - Query City of Cape Town ArcGIS Feature Servers directly, displaying structured data status banners when upstream network connectivity is restricted.

## Consequences & Tradeoffs
- **Positives**: Unified user interaction model, zero console dimension warnings, and clear provenance from landing page to PDF preflight.
- **Tradeoffs**: Requires active focus management when keyboard shortcuts trigger modals.
