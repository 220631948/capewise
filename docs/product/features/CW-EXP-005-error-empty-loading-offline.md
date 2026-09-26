<!--
 * ============================================================
 * FILE: docs/product/features/CW-EXP-005-error-empty-loading-offline.md
 * PURPOSE:
 *   Spec for CW-EXP-005 (Error, empty, loading, and offline states).
 *   PARTIAL/PRODUCTION/P1 capability with connection health and offline
 *   banner coverage. Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record state surface inputs/outputs and offline banner display.
 *   - Acceptance criteria for app-wide state coverage.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: ConnectionHealthContext + MapPage offline banner path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md EXP row; src/contexts/ConnectionHealthContext.tsx
 *   - src/pages/app/MapPage.tsx (cctServerOffline banner)
 *
 * DATA FLOW:
 *   Input: registry capability text + evidence file headers.
 *   Output: audit spec (no runtime code).
 *
 * CHANGE NOTES:
 *   - Audit tone only; no new feature proposals.
 *   - Status mirrors registry exactly (PARTIAL/PRODUCTION, empty-state gaps).
 *
 * AI AGENT NOTES:
 *   - Cite only verified repo paths; leave uncommitted per user decision.
 *   - Visual fallback cards over raw native alerts.
 * ============================================================
 -->
---
id: CW-EXP-005
title: Error, empty, loading, and offline states
status: PARTIAL
delivery: PRODUCTION
priority: P1
recommendation: KEEP
owner: Product Experience Lead
confidence: MEDIUM
last_verified: 2026-09-21
---

# CW-EXP-005: Error, Empty, Loading, and Offline States

## Summary

PARTIAL/PRODUCTION/P1 capability providing app-wide error, empty, loading,
and offline states with connection health context and offline banner coverage.
Empty-state coverage remains partial per the capability registry audit pass.

## Current Implementation

- **Context**: `src/contexts/ConnectionHealthContext.tsx` — connection health
  signaling.
- **Banner**: `src/pages/app/MapPage.tsx` — `cctServerOffline` banner surface.

## Evidence

- `src/contexts/ConnectionHealthContext.tsx` — connection health context.
- `src/pages/app/MapPage.tsx` — offline banner in MapPage.

## Current Behavior

- App surfaces error, loading, and offline states with partial empty-state
  coverage.

## Requirements

- State surfaces use visual fallback cards and tailwind-styled triggers,
  never raw native alerts.
- Offline signaling reflects live connection health without fabricated
  availability.

## Acceptance Criteria

- AC-1: Connection health context drives offline and error surfaces via
  evidence paths.
- AC-2: Empty-state gaps are signaled without fabricated content.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
