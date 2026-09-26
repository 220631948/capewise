<!--
 * ============================================================
 * FILE: docs/product/features/CW-PAR-004-dossier-pdf-export.md
 * PURPOSE: Spec for client-ready dossier PDF export (PARTIAL).
 * CHANGE NOTES: 2026-09-21 created from audit.
 * AI AGENT NOTES: Mobile WebGL snapshot fallback is the P1 gap; do not
 *   claim COMPLETE until fallback exists.
 * ============================================================
 -->

---
id: CW-PAR-004
title: Property dossier PDF export
status: PARTIAL
delivery: PRODUCTION
priority: P1
recommendation: IMPROVE
owner: UNKNOWN
confidence: MEDIUM
last_verified: 2026-09-21
---

# CW-PAR-004: Property dossier PDF export

## Summary

Client-ready PDF (specs, zoning, valuation) with map snapshot and citations.

## User and problem

- Target user: analyst → investment team / client. Job: communicate evidence.
- Problem: screenshots + spreadsheets lose provenance.
- Workaround: manual assembly.

## Decision-chain alignment

EVIDENCE → DECISION handoff artifact.

## Current implementation

- Entry: drawer export button. `src/utils/pdfGenerator.ts` (506 lines),
  backend `/api/streetview/static`, `ReportGeneratorPanel`,
  `ReportPreflightModal`.

## Evidence

Generator path + preflight modal + streetview static endpoint in `server.ts`.

## Current behavior

Preflight checks, snapshot embed, citation section; desktop path verified by
package walkthroughs.

## Gap assessment

- Missing: server-side static-map fallback when mobile WebGL blanks.
- Impact: MEDIUM — export fails exactly when field users need it.
- Data: needs Azure Blob or static renderer for fallback tiles.

## Scope

- Minimum: fallback thumbnail path + retry UX.
- Future: tax-section export (deferred UDZ feature).
- Non-goals: editable templates (v1).

## Requirements

- FR-1: every figure cites source + date.
- NFR-1: export succeeds on mid-tier mobile viewports.

## Dependencies

MAP snapshot pipeline; Blob/static tiles; report components.

## Risks and edge cases

Large snapshot memory; stale tiles mislabelled as current (date-stamp output).

## Success metrics

Export success rate by device class; support tickets ≈ 0.

## Acceptance criteria

Fallback triggers on WebGL failure; PDF opens with dated snapshot + citations.

## Test strategy

E2E on emulated mobile GPU-blocked context; visual diff of output.

## Delivery plan

IMPROVE (P1). One task: fallback + tests.

## Change log

- 2026-09-21: created.
