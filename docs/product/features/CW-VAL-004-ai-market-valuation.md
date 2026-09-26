<!--
 * ============================================================
 * FILE: docs/product/features/CW-VAL-004-ai-market-valuation.md
 * PURPOSE:
 *   Spec for CW-VAL-004 (AI-assisted market valuation: AVM with confidence).
 *   COMPLETE/PRODUCTION/P1 capability surfacing Gemini-assisted valuations in
 *   the Market tab. Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record AVM inputs/outputs and confidence display.
 *   - Acceptance criteria for AI-assisted valuation surface.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: ValuationTab + geminiService AI valuation path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md VAL row; src/components/map/drawer/ValuationTab.tsx
 *   - src/services/geminiService.ts
 *
 * DATA FLOW:
 *   Input: registry capability text + evidence file headers.
 *   Output: audit spec (no runtime code).
 *
 * CHANGE NOTES:
 *   - Audit tone only; no new feature proposals.
 *   - Status mirrors registry exactly.
 *
 * AI AGENT NOTES:
 *   - Cite only verified repo paths; leave uncommitted per user decision.
 *   - Label AI answers or [general knowledge] per agent-core tiers.
 * ============================================================
 -->
---
id: CW-VAL-004
title: AI-assisted market valuation (AVM with confidence)
status: COMPLETE
delivery: PRODUCTION
priority: P1
recommendation: KEEP
owner: Valuation & Finance Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-VAL-004: AI-Assisted Market Valuation (AVM with Confidence)

## Summary

COMPLETE/PRODUCTION/P1 capability that surfaces AI-assisted automated market
valuations with confidence signaling in the Market tab via the Gemini service
path.

## Current Implementation

- **UI**: `src/components/map/drawer/ValuationTab.tsx` — valuation tab
  hosting AVM display and breakdowns.
- **Service**: `src/services/geminiService.ts` — Gemini-powered insight and
  valuation assistance.
- **Host**: `RightDetailDrawer` Market tab surface.

## Evidence

- `src/components/map/drawer/ValuationTab.tsx` — valuation tab with AVM
  surface.
- `src/services/geminiService.ts` — Gemini service backing AI-assisted
  valuations.

## Current Behavior

- Market tab surfaces AI-assisted valuation outputs with confidence
  signaling alongside statutory valuation breakdowns.

## Requirements

- AI outputs must carry confidence signaling and tier labeling where
  applicable.
- Statutory figures feeding AVM context resolve through `coctFY2025()` only
  (P0 TRUST rule, AGENTS.md S5).

## Acceptance Criteria

- AC-1: Valuation tab renders AVM outputs backed by the Gemini service path.
- AC-2: Confidence signaling is present for AI-assisted figures.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
