/**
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
 */
---
id: CW-EXP-004
title: Onboarding flow
status: RETIRED
delivery: RETIRED
priority: P3
recommendation: RETIRE
owner: Product Experience Lead
confidence: HIGH
last_verified: 2026-10-17
---

# CW-EXP-004: Onboarding Flow (RETIRED)

## Summary

RETIRED. Onboarding modals and wizards have been completely removed from the product. New users gain full orientation directly from the comprehensive Landing Page components and app screens showcase, and proceed directly to `/register-tenant` or `/app/map` without modal onboarding interruptions.

## Current Implementation

- **Legacy Route**: `/auth/onboard` — redirects cleanly to `/register-tenant`.
- **Modals**: `OnboardingModal` and `OnboardingFlow` are decommissioned.

## Requirements

- Onboarding state transitions preserve auth and tenancy invariants.
- Onboarding surfaces follow accessibility and token conventions.

## Acceptance Criteria

- AC-1: Onboard page renders via the evidence path.
- AC-2: Auth and tenancy invariants hold through onboarding transitions.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
