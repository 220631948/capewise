<!--
 * ============================================================
 * FILE: docs/product/features/CW-AIX-002-market-chat.md
 * PURPOSE:
 *   Spec for CW-AIX-002 (Market chat: viewport-aware property intelligence).
 *   COMPLETE/PRODUCTION/P1 capability via MarketChatPanel in MapRightRail.
 *   Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record market chat inputs/outputs and viewport-aware display.
 *   - Acceptance criteria for Market Chat tab surface.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: MarketChatPanel + MapRightRail path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md AIX row; src/components/ai/MarketChatPanel.tsx
 *   - src/components/map/rail/MapRightRail.tsx
 *
 * DATA FLOW:
 *   Input: registry capability text + evidence file headers.
 *   Output: audit spec (no runtime code).
 *
 * CHANGE NOTES:
 *   - Audit tone only; no new feature proposals.
 *   - Status mirrors registry exactly.
 *   - Registry-cited MapRightRail.tsx resolves to src/components/map/rail/
 *     MapRightRail.tsx; flagged for registry correction.
 *
 * AI AGENT NOTES:
 *   - Cite only verified repo paths; leave uncommitted per user decision.
 * ============================================================
 -->
---
id: CW-AIX-002
title: Market chat (viewport-aware property intelligence)
status: COMPLETE
delivery: PRODUCTION
priority: P1
recommendation: KEEP
owner: AI & GIS Systems Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-AIX-002: Market Chat (Viewport-Aware Property Intelligence)

## Summary

COMPLETE/PRODUCTION/P1 capability providing viewport-aware property
intelligence chat in the MapRightRail Market Chat tab.

## Current Implementation

- **Panel**: `src/components/ai/MarketChatPanel.tsx` — market chat panel.
- **Rail**: `src/components/map/rail/MapRightRail.tsx` — right rail hosting
  the Market Chat tab.
- **Host**: MapPage MapRightRail surface.

## Evidence

- `src/components/ai/MarketChatPanel.tsx` — market chat panel.
- `src/components/map/rail/MapRightRail.tsx` — right rail host.

## Current Behavior

- MapRightRail Market Chat tab surfaces viewport-aware property intelligence
  responses.

## Requirements

- Chat context must remain viewport-aware from map state inputs.
- AI answers carry tier labeling or `[general knowledge]` where applicable.

## Acceptance Criteria

- AC-1: Market Chat tab renders via the panel and rail evidence paths.
- AC-2: Viewport awareness drives chat context without breaking map hosts.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
