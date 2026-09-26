<!--
 * ============================================================
 * FILE: docs/product/features/CW-EXP-004-onboarding-flow.md
 * PURPOSE:
 *   Spec for CW-EXP-004 (Onboarding flow). PARTIAL/PRODUCTION/P2 capability
 *   hosting /auth/onboard. Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record onboarding inputs/outputs.
 *   - Acceptance criteria for onboard page surface.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: OnboardPage path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md EXP row; src/pages/auth/OnboardPage.tsx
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
id: CW-EXP-004
title: Onboarding flow
status: PARTIAL
delivery: PRODUCTION
priority: P2
recommendation: KEEP
owner: Product Experience Lead
confidence: MEDIUM
last_verified: 2026-09-21
---

# CW-EXP-004: Onboarding Flow

## Summary

PARTIAL/PRODUCTION/P2 capability hosting the onboarding flow at
`/auth/onboard`. Coverage remains partial per the capability registry audit
pass.

## Current Implementation

- **Page**: `src/pages/auth/OnboardPage.tsx` — onboarding surface.

## Evidence

- `src/pages/auth/OnboardPage.tsx` — onboard page.

## Current Behavior

- `/auth/onboard` surfaces the onboarding workflow with partial coverage.

## Requirements

- Onboarding state transitions preserve auth and tenancy invariants.
- Onboarding surfaces follow accessibility and token conventions.

## Acceptance Criteria

- AC-1: Onboard page renders via the evidence path.
- AC-2: Auth and tenancy invariants hold through onboarding transitions.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
