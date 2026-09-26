<!--
 * ============================================================
 * FILE: docs/product/features/CW-AIX-003-ai-parcel-insight.md
 * PURPOSE:
 *   Spec for CW-AIX-003 (AI parcel insight: Gemini-powered, PII-scrubbed).
 *   PARTIAL/PRODUCTION/P1 capability in the Intelligence tab. Mirrors
 *   CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record parcel insight inputs/outputs and PII-scrubbed display.
 *   - Acceptance criteria for Intelligence tab surface.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: IntelligenceTab + geminiService path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md AIX row; src/components/map/drawer/IntelligenceTab.tsx
 *   - src/services/geminiService.ts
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
 *   - PII scrubbing is mandatory before AI dispatch.
 * ============================================================
 -->
---
id: CW-AIX-003
title: AI parcel insight (Gemini-powered, PII-scrubbed)
status: PARTIAL
delivery: PRODUCTION
priority: P1
recommendation: KEEP
owner: AI & GIS Systems Lead
confidence: MEDIUM
last_verified: 2026-09-21
---

# CW-AIX-003: AI Parcel Insight (Gemini-Powered, PII-Scrubbed)

## Summary

PARTIAL/PRODUCTION/P1 capability providing Gemini-powered parcel insights with
PII scrubbing in the Intelligence tab. Coverage remains partial per the
capability registry audit pass.

## Current Implementation

- **Tab**: `src/components/map/drawer/IntelligenceTab.tsx` — intelligence
  tab surface.
- **Service**: `src/services/geminiService.ts` — Gemini service backing
  parcel insights.
- **Host**: `RightDetailDrawer` Intelligence tab surface.

## Evidence

- `src/components/map/drawer/IntelligenceTab.tsx` — intelligence tab.
- `src/services/geminiService.ts` — Gemini service.

## Current Behavior

- Intelligence tab surfaces PII-scrubbed AI parcel insights backed by the
  Gemini service path.

## Requirements

- Parcel inputs must be PII-scrubbed before AI dispatch.
- AI answers carry tier labeling or `[general knowledge]` where applicable.

## Acceptance Criteria

- AC-1: Intelligence tab renders parcel insights via the evidence paths.
- AC-2: PII scrubbing precedes AI dispatch.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
