<!--
 * ============================================================
 * FILE: docs/product/features/CW-ENT-004-ga4-analytics-consent.md
 * PURPOSE:
 *   Spec for CW-ENT-004 (GA4 analytics consent: POPIA-compliant).
 *   COMPLETE/PRODUCTION/P0 capability via ga4AnalyticsHelper with denied-
 *   by-default consent. Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record consent inputs/outputs and gated event dispatch.
 *   - Acceptance criteria for Privacy tab consent workflow.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: ga4AnalyticsHelper + ga4EventCatalog path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md ENT row; src/services/analytics/ga4AnalyticsHelper.ts
 *   - src/services/analytics/ga4EventCatalog.ts
 *
 * DATA FLOW:
 *   Input: registry capability text + evidence file headers.
 *   Output: audit spec (no runtime code).
 *
 * CHANGE NOTES:
 *   - Audit tone only; no new feature proposals.
 *   - Status mirrors registry exactly; consent denied by default.
 *
 * AI AGENT NOTES:
 *   - Cite only verified repo paths; leave uncommitted per user decision.
 *   - No raw gtag() calls outside the helper; silent no-op without
 *     VITE_GA4_MEASUREMENT_ID.
 * ============================================================
 -->
---
id: CW-ENT-004
title: GA4 analytics consent (POPIA-compliant)
status: COMPLETE
delivery: PRODUCTION
priority: P0
recommendation: KEEP
owner: Platform & Tenancy Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-ENT-004: GA4 Analytics Consent (POPIA-Compliant)

## Summary

COMPLETE/PRODUCTION/P0 capability providing POPIA-compliant GA4 analytics
consent with denied-by-default gating, surfaced in the Tenant Settings Privacy
tab.

## Current Implementation

- **Helper**: `src/services/analytics/ga4AnalyticsHelper.ts` — consent and
  gated dispatch (`initAnalytics`, `setAnalyticsConsent`,
  `getAnalyticsConsent`, `isAnalyticsEnabled`).
- **Catalog**: `src/services/analytics/ga4EventCatalog.ts` — event catalog.
- **UI**: Tenant Settings Privacy & Analytics tab surface.

## Evidence

- `src/services/analytics/ga4AnalyticsHelper.ts` — analytics helper.
- `src/services/analytics/ga4EventCatalog.ts` — event catalog.

## Current Behavior

- Consent is denied by default; `setAnalyticsConsent('granted')` follows
  explicit user grant with gated event dispatch.

## Requirements

- Consent union remains `'granted' | 'denied' | 'unknown'` via the helper
  public API.
- Environment gating produces a silent no-op without
  `VITE_GA4_MEASUREMENT_ID`; no raw `gtag()` calls outside the helper.

## Acceptance Criteria

- AC-1: Consent workflow resolves via the helper evidence path.
- AC-2: Denied-by-default gating is preserved.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
