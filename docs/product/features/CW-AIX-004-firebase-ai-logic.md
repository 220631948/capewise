<!--
 * ============================================================
 * FILE: docs/product/features/CW-AIX-004-firebase-ai-logic.md
 * PURPOSE:
 *   Spec for CW-AIX-004 (Firebase AI Logic: on-device Gemini Nano + cloud
 *   fallback). PARTIAL/BETA/P2 capability via PATH A firebaseAi path.
 *   Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record on-device and cloud fallback inputs/outputs.
 *   - Acceptance criteria for PATH A initialization mode.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: firebaseAi lib path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md AIX row; src/lib/firebaseAi.ts
 *   - VITE_FIREBASE_AI_INITIALIZATION_MODE=prefer_on_device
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
 * ============================================================
 -->
---
id: CW-AIX-004
title: Firebase AI Logic (on-device Gemini Nano + cloud fallback)
status: PARTIAL
delivery: BETA
priority: P2
recommendation: KEEP
owner: AI & GIS Systems Lead
confidence: MEDIUM
last_verified: 2026-09-21
---

# CW-AIX-004: Firebase AI Logic (On-Device Gemini Nano + Cloud Fallback)

## Summary

PARTIAL/BETA/P2 capability providing Firebase AI Logic with on-device Gemini
Nano preference and cloud fallback via PATH A initialization.

## Current Implementation

- **Lib**: `src/lib/firebaseAi.ts` — PATH A Firebase AI Logic surface.
- **Mode**: `VITE_FIREBASE_AI_INITIALIZATION_MODE=prefer_on_device` —
  on-device preference with cloud fallback.

## Evidence

- `src/lib/firebaseAi.ts` — Firebase AI Logic lib (PATH A).

## Current Behavior

- AI Logic initializes prefer-on-device with cloud fallback per the
  configured initialization mode.

## Requirements

- Initialization mode must remain `prefer_on_device` unless explicitly
  reconfigured with owner acceptance.
- Fallback behavior must preserve AI surface availability.

## Acceptance Criteria

- AC-1: PATH A initializes per the configured mode via the evidence path.
- AC-2: Cloud fallback preserves AI surface availability.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
