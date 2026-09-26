<!--
 * ============================================================
 * FILE: docs/product/features/CW-COL-005-property-watchlists.md
 * PURPOSE:
 *   Spec for CW-COL-005 (Property watchlists). PARTIAL/PRODUCTION/P2
 *   capability hosting /app/watchlists. Mirrors CW-PLN-002 structure per
 *   feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record watchlist inputs/outputs.
 *   - Acceptance criteria for watchlists page surface.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: WatchlistsPage path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md COL row; src/pages/app/WatchlistsPage.tsx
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
 * ============================================================
 -->
---
id: CW-COL-005
title: Property watchlists
status: PARTIAL
delivery: PRODUCTION
priority: P2
recommendation: KEEP
owner: Collaboration & Workflow Lead
confidence: MEDIUM
last_verified: 2026-09-21
---

# CW-COL-005: Property Watchlists

## Summary

PARTIAL/PRODUCTION/P2 capability hosting property watchlists at
`/app/watchlists`. Coverage remains partial per the capability registry audit
pass.

## Current Implementation

- **Page**: `src/pages/app/WatchlistsPage.tsx` — watchlists surface.

## Evidence

- `src/pages/app/WatchlistsPage.tsx` — watchlists page.

## Current Behavior

- `/app/watchlists` surfaces property watchlists with partial coverage.

## Requirements

- Watchlists remain tenant-confined with role-appropriate visibility.
- Parcel references resolve to existing parcel identities.

## Acceptance Criteria

- AC-1: Watchlists page renders via the evidence path.
- AC-2: Tenant confinement is preserved for watchlist data.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
